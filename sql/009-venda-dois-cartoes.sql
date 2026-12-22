-- 009. Venda dividida em vários cartões, de 2 a 5 (links da InfinitePay do mesmo card que somam)
--
-- O que faz (só acréscimo):
--   - vendas_cobrancas ganha a coluna grupo (vazia nos links de sempre). Nenhum registro muda.
--   - a função venda_pagamento_confirmar é refeita com a mesma regra do 006 e mais isto:
--       * os links do mesmo grupo somam: total pago e taxa do card são do grupo inteiro;
--       * enquanto faltar cartão, o aviso diz quantos faltam (e não "pagou a menos");
--       * todos os pagamentos ficam guardados no card (pagos_infinitepay), não só o último.
-- Depende do SQL 006.
-- Para voltar atrás: rode o sql/009-desfazer.sql.

begin;

alter table public.vendas_cobrancas add column if not exists grupo uuid;
create index if not exists vendas_cobrancas_grupo on public.vendas_cobrancas (grupo) where grupo is not null;

create or replace function public.venda_pagamento_confirmar(
  p_cobranca uuid, p_transaction_nsu text, p_invoice_slug text,
  p_valor_pago numeric, p_parcelas integer, p_forma text, p_recibo text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  c public.vendas_cobrancas; a public.atendimentos; e record;
  f jsonb; recibo text; mais jsonb; pend jsonb; tudo boolean; quem uuid;
  n int := greatest(coalesce(p_parcelas, 1), 1);
  forma_txt text; nome text; link_card text; forma_rec text;
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  entra numeric; resto numeric; falta numeric; v numeric;
  falta_total numeric := 0; lancado numeric := 0; n_emis int := 0;
  situacao text; detalhe text;
  pix boolean := lower(coalesce(p_forma, '')) = 'pix';
  absorveu boolean := false; taxa numeric := 0;
  taxas numeric[] := array[4.2, 6.09, 7.01, 7.91, 8.8, 9.67, 12.59, 13.42, 14.25, 15.06, 15.87, 16.66]; -- TAXAS_PADRAO do cotador.js
  cfg_taxas jsonb;
  g_pago numeric; g_valor numeric; g_abertos int := 0; pagos jsonb;
begin
  select * into c from public.vendas_cobrancas where id = p_cobranca for update;
  if not found then return jsonb_build_object('resultado', 'recusado', 'motivo', 'link não encontrado'); end if;
  if c.status = 'paga' then
    return jsonb_build_object('resultado', case when c.transaction_nsu = p_transaction_nsu then 'duplicado' else 'extra' end);
  end if;

  update public.vendas_cobrancas
     set status = 'paga', pago_em = now(), transaction_nsu = p_transaction_nsu, invoice_slug = p_invoice_slug,
         valor_pago = p_valor_pago, parcelas_pagas = n, forma_paga = p_forma, recibo_url = p_recibo
   where id = c.id;

  -- vários cartões (sql/009): os links do mesmo grupo somam. O total pago e a taxa do card são do grupo inteiro
  -- e, enquanto faltar link do grupo, o aviso diz quantos cartões faltam (não é "pagou a menos").
  if c.grupo is not null then
    select coalesce(sum(valor_pago), 0), coalesce(sum(valor), 0) into g_pago, g_valor
      from public.vendas_cobrancas where grupo = c.grupo and status = 'paga';
    select count(*) into g_abertos from public.vendas_cobrancas where grupo = c.grupo and status = 'aberta' and id <> c.id;
  else
    g_pago := coalesce(p_valor_pago, 0); g_valor := c.valor;
  end if;

  select * into a from public.atendimentos where id = c.atendimento_id for update;
  nome := coalesce(nullif(trim(a.cliente), ''), 'cliente');
  quem := coalesce(a.assumido_por, a.responsavel_id);
  link_card := '/admin/app/#reunioes/' || a.id;
  forma_txt := case when lower(coalesce(p_forma, '')) = 'pix' then 'Pix' else 'cartão em ' || n || 'x' end;
  forma_rec := case when lower(coalesce(p_forma, '')) = 'pix' then 'Pix' else 'Cartão de crédito' end;
  recibo := coalesce(nullif(trim(p_recibo), ''), 'infinitepay:' || c.id::text);
  -- o que entrou na conta, pelo próprio pagamento:
  --   Pix, ou cartão com o cliente pagando mais que o link (taxa repassada): entra o valor do link, exato;
  --   cartão pago pelo valor do link: a taxa ficou com a Maktub (a configuração do Checkout não repassou),
  --   e entra o link menos a taxa da tabela do app (estimado). Isso cai na conferência como "a menos".
  if pix or coalesce(p_valor_pago, 0) > c.valor + 0.01 then
    entra := least(c.valor, coalesce(p_valor_pago, c.valor));
  else
    begin
      select taxas_cartao into cfg_taxas from public.configuracoes where id = 1;
      if jsonb_typeof(cfg_taxas) = 'array' and jsonb_array_length(cfg_taxas) = 12 then
        taxas := array(select (x)::numeric from jsonb_array_elements_text(cfg_taxas) x);
      end if;
    exception when others then null;
    end;
    taxa := taxas[least(n, 12)];
    absorveu := true;
    entra := round(coalesce(p_valor_pago, c.valor) * (1 - taxa / 100), 2);
  end if;
  resto := entra;

  -- Contas a receber: o mesmo que o botão "Recebido", nas vendas deste card que já estão na planilha
  -- e ainda não foram pagas, na ordem do card, até o que falta em cada uma
  for e in
    select em.id, em.valor_receber
      from jsonb_array_elements(case when jsonb_typeof(a.itens) = 'array' then a.itens else '[]'::jsonb end) with ordinality x(it, ord)
      join public.emissoes em on em.id::text = x.it ->> 'planilha_id'
     where coalesce(x.it ->> 'cancelado_em', '') = ''
       and coalesce(jsonb_typeof(x.it -> 'fech_compra'), 'null') = 'null'
       and coalesce(em.valor_receber, 0) > 0 and not coalesce(em.pago, false)
     order by x.ord
  loop
    n_emis := n_emis + 1;
    select greatest(round(e.valor_receber - coalesce(sum(r.valor), 0), 2), 0) into falta
      from public.recebimentos_cliente r where r.emissao_id = e.id and r.arquivado_em is null;
    falta_total := falta_total + falta;
    if falta > 0 and resto > 0 then
      v := least(falta, resto);
      insert into public.recebimentos_cliente (emissao_id, valor, recebido_em, forma, observacao)
      values (e.id, v, hoje, forma_rec, 'Link da InfinitePay pago (' || forma_txt || '). Lançado sozinho.');
      resto := round(resto - v, 2); lancado := round(lancado + v, 2);
      if v >= falta - 0.009 then update public.emissoes set pago = true where id = e.id; end if;
    end if;
  end loop;

  -- o valor está certo? compara o que entrou com o que faltava receber nas vendas do card
  if n_emis = 0 then situacao := 'sem_planilha';
  elsif abs(entra - falta_total) <= 0.01 then situacao := 'confere';
  elsif entra < falta_total then situacao := 'menor';
  else situacao := 'maior';
  end if;
  detalhe := case situacao
    when 'confere' then 'Valor confere: a venda foi quitada em Contas a receber.'
    when 'menor' then 'Lançado em Contas a receber. Ainda faltam ' || public.brl(falta_total - entra) || ' nesta venda.'
                      || case when g_abertos = 1 then ' O outro cartão ainda não foi pago.'
                              when g_abertos > 1 then ' Faltam ' || g_abertos || ' cartões.' else '' end
    when 'maior' then 'Entrou ' || public.brl(entra - falta_total) || ' a mais do que faltava receber. A venda foi quitada e a sobra não foi lançada: confira.'
    else 'A venda ainda não está na planilha. Ao fechar a venda no card, ela vai como paga.' end;
  if absorveu then
    detalhe := 'A taxa do cartão ficou com a Maktub: o link não repassou a taxa ao cliente (confira a configuração do Checkout na InfinitePay). Entrou ' || public.brl(entra) || ', pela taxa de ' || replace(taxa::text, '.', ',') || '% da tabela. ' || detalhe;
  end if;

  f := case when jsonb_typeof(a.fech) = 'object' then a.fech else '{}'::jsonb end;
  -- o recibo vira o comprovante; se já havia comprovante, entra como mais um pagamento
  if coalesce(f ->> 'comprovante', '') = '' then
    f := f || jsonb_build_object('comprovante', recibo);
  elsif f ->> 'comprovante' <> recibo then
    mais := case when jsonb_typeof(f -> 'comprovantes_mais') = 'array' then f -> 'comprovantes_mais' else '[]'::jsonb end;
    if not mais ? recibo then f := f || jsonb_build_object('comprovantes_mais', mais || to_jsonb(recibo)); end if;
  end if;
  -- todos os pagamentos pela InfinitePay ficam na lista; pago_infinitepay continua sendo o último
  pagos := case when jsonb_typeof(f -> 'pagos_infinitepay') = 'array' then f -> 'pagos_infinitepay' else '[]'::jsonb end;
  f := f || jsonb_build_object('pagos_infinitepay', pagos || jsonb_build_object(
         'cobranca', c.id, 'grupo', c.grupo, 'valor', c.valor, 'valor_pago', p_valor_pago, 'entrou', entra, 'parcelas', n,
         'forma', p_forma, 'recibo', recibo, 'em', now()));
  f := f || jsonb_build_object('pago_infinitepay', jsonb_build_object(
         'cobranca', c.id, 'valor_pago', p_valor_pago, 'entrou', entra, 'parcelas', n, 'forma', p_forma, 'recibo', recibo,
         'em', now(), 'situacao', situacao, 'lancado_receber', lancado, 'taxa_com_maktub', absorveu, 'grupo', c.grupo, 'falta_cartoes', g_abertos));

  -- Cartão com o valor certo: conferido sozinho. No Pix + Cartão o Pix continua com a equipe;
  -- com valor a menos ou a mais, a equipe confere.
  tudo := c.forma = 'cartao' and not absorveu and g_abertos = 0 and g_pago >= g_valor - 0.01 and situacao in ('confere', 'sem_planilha');
  if tudo then
    f := f || jsonb_build_object('conferido', true, 'conferido_por', null, 'conferido_em', now(), 'conferido_auto', 'infinitepay');
  end if;
  -- no cartão, o que o cliente escolheu no pagamento: parcelas, total pago e a taxa que ficou com ele
  -- (com o repasse, o total pago menos a taxa dá o valor do link, que é o que entra na conta)
  if c.forma = 'cartao' and not pix and coalesce(p_valor_pago, 0) > 0 then
    f := f || jsonb_build_object('parcelas', n, 'bruto', case when c.grupo is not null then g_pago else p_valor_pago end, 'bruto_manual', true,
           'taxa_pct', case when absorveu then taxa when c.grupo is not null and g_pago > 0 then round((1 - g_valor / g_pago) * 100, 4)
                            else round((1 - c.valor / p_valor_pago) * 100, 4) end);
  end if;
  -- card com "O cliente ainda não pagou tudo": com todas as vendas dele pagas, fica quitado (como em Contas a receber)
  if n_emis > 0 and coalesce((f ->> 'falta_on')::boolean, false) and coalesce(f ->> 'falta_quitado_em', '') = ''
     and not exists (
       select 1 from jsonb_array_elements(case when jsonb_typeof(a.itens) = 'array' then a.itens else '[]'::jsonb end) x(it)
         join public.emissoes em on em.id::text = x.it ->> 'planilha_id'
        where coalesce(x.it ->> 'cancelado_em', '') = '' and not coalesce(em.pago, false)) then
    f := f || jsonb_build_object('falta_quitado_em', now());
  end if;
  update public.atendimentos set fech = f where id = a.id;

  -- venda já lançada esperando a conferência: o comprovante sai da lista do que falta
  if tudo and a.conferencia_status = 'a_conferir' and jsonb_typeof(a.conferencia_pend) = 'array' then
    select coalesce(jsonb_agg(x), '[]'::jsonb) into pend
      from jsonb_array_elements(a.conferencia_pend) x
     where not (jsonb_typeof(x) = 'string' and (x #>> '{}') ilike '%comprovante%');
    if jsonb_array_length(pend) = 0 then
      update public.atendimentos set conferencia_pend = pend, conferencia_status = 'conferida', conferida_por = null, conferida_em = now() where id = a.id;
    else
      update public.atendimentos set conferencia_pend = pend where id = a.id;
    end if;
  end if;

  insert into public.atendimento_anotacoes (atendimento_id, texto, autor_rotulo, origem)
  values (a.id, 'Pagamento confirmado pela InfinitePay: o cliente pagou ' || public.brl(p_valor_pago) || ' no ' || forma_txt
          || ' e entrou ' || public.brl(entra) || '. ' || detalhe || case when tudo then ' Conferido sozinho.' else '' end,
          'InfinitePay (automático)', 'card');

  perform public.avisar_pessoa(quem, 'pagamento', case when g_abertos = 1 then 'Venda paga, falta o outro cartão: '
                                                    when g_abertos > 1 then 'Venda paga, faltam ' || g_abertos || ' cartões: ' else 'Venda paga: ' end || nome || ', ' || public.brl(entra) || ', ' || forma_txt,
    detalhe || case when c.forma = 'pix_cartao' then ' O Pix continua para conferir.' else '' end,
    link_card, 'vl-pago:' || c.id);
  perform public.avisar('pagamento',
    case when absorveu then 'Conferir: a taxa ficou com a Maktub: ' when situacao = 'maior' then 'Conferir: pagou a mais: '
         when g_abertos = 1 then 'Venda paga, falta o outro cartão: '
         when g_abertos > 1 then 'Venda paga, faltam ' || g_abertos || ' cartões: '
         when situacao = 'menor' and c.forma = 'cartao' then 'Conferir: pagou a menos: ' else 'Venda paga: ' end
      || nome || ', ' || public.brl(entra) || ', ' || forma_txt,
    'Confirmado pela InfinitePay. ' || detalhe, link_card, 'vl-pago-adm:' || c.id);

  return jsonb_build_object('resultado', 'confirmado', 'atendimento_id', a.id, 'conferido', tudo,
    'situacao', situacao, 'lancado_receber', lancado, 'faltava', falta_total);
end $function$;

revoke all on function public.venda_pagamento_confirmar(uuid, text, text, numeric, integer, text, text) from public, anon, authenticated;
grant execute on function public.venda_pagamento_confirmar(uuid, text, text, numeric, integer, text, text) to service_role;

commit;
