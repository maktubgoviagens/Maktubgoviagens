-- 008. Cobrança de Contas a receber ligada a um card (opcional)
--
-- O que faz (só acréscimo):
--   - cobrancas_avulsas ganha a coluna atendimento_id (o card ligado, pode ficar vazia). Nenhum registro muda.
--   - a função cobranca_avulsa_confirmar é refeita com a mesma regra do 007 e mais isto: com card ligado,
--     o pagamento vira uma anotação no card e os avisos levam até o card. O valor da venda não muda.
-- Depende do SQL 007.
-- Para voltar atrás: rode o sql/008-desfazer.sql.

begin;

alter table public.cobrancas_avulsas add column if not exists atendimento_id uuid references public.atendimentos(id);
create index if not exists cobrancas_avulsas_atendimento on public.cobrancas_avulsas (atendimento_id) where atendimento_id is not null;

create or replace function public.cobranca_avulsa_confirmar(
  p_cobranca uuid, p_transaction_nsu text, p_invoice_slug text,
  p_valor_pago numeric, p_parcelas integer, p_forma text, p_recibo text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  c public.cobrancas_avulsas;
  n int := greatest(coalesce(p_parcelas, 1), 1);
  pix boolean := lower(coalesce(p_forma, '')) = 'pix';
  absorveu boolean := false; taxa numeric := 0; entra numeric;
  taxas numeric[] := array[4.2, 6.09, 7.01, 7.91, 8.8, 9.67, 12.59, 13.42, 14.25, 15.06, 15.87, 16.66]; -- TAXAS_PADRAO do cotador.js
  cfg_taxas jsonb; nome text; forma_txt text; tipo_txt text; detalhe text; titulo text; link text;
begin
  select * into c from public.cobrancas_avulsas where id = p_cobranca for update;
  if not found then return jsonb_build_object('resultado', 'recusado', 'motivo', 'cobrança não encontrada'); end if;
  if c.status = 'paga' then
    return jsonb_build_object('resultado', case when c.transaction_nsu = p_transaction_nsu then 'duplicado' else 'extra' end);
  end if;

  -- o que entrou na conta, pelo próprio pagamento (a mesma regra do card, no SQL 006)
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

  update public.cobrancas_avulsas
     set status = 'paga', pago_em = now(), transaction_nsu = p_transaction_nsu, invoice_slug = p_invoice_slug,
         valor_pago = p_valor_pago, entrou = entra, parcelas = n, forma_paga = p_forma,
         recibo_url = nullif(trim(p_recibo), ''), taxa_com_maktub = absorveu
   where id = c.id;

  select nullif(trim(p.nome), '') into nome from public.pessoas p where p.id = c.pessoa_id;
  forma_txt := case when pix then 'Pix' else 'cartão em ' || n || 'x' end;
  tipo_txt := case c.tipo when 'reembolso' then 'Reembolso' when 'indicacao' then 'Comissão de indicação'
                          when 'servico' then 'Serviço avulso' else 'Cobrança avulsa' end;
  titulo := 'Pagamento recebido: ' || tipo_txt || coalesce(', ' || nome, '') || ', ' || public.brl(entra) || ', ' || forma_txt;
  detalhe := c.descricao || '. Pago pela InfinitePay: ' || public.brl(p_valor_pago) || ' no ' || forma_txt || ', entrou ' || public.brl(entra) || '.'
    || case when c.entra_resultado then ' Entra no DRE como outras receitas.' else ' Fica fora do resultado.' end;
  if absorveu then
    detalhe := 'A taxa do cartão ficou com a Maktub (confira a configuração do Checkout na InfinitePay). ' || detalhe;
  end if;
  if c.status = 'cancelada' then
    detalhe := 'Esta cobrança estava cancelada no app, mas o link foi pago. ' || detalhe;
  end if;

  -- card ligado: o pagamento aparece no card (anotação) e os avisos levam até ele. O valor da venda não muda.
  link := case when c.atendimento_id is not null then '/admin/app/#reunioes/' || c.atendimento_id else '/admin/app/#receber' end;
  if c.atendimento_id is not null then
    insert into public.atendimento_anotacoes (atendimento_id, texto, autor_rotulo, origem)
    values (c.atendimento_id, 'Cobrança paga pela InfinitePay (' || tipo_txt || '): ' || c.descricao || '. O cliente pagou '
            || public.brl(p_valor_pago) || ' no ' || forma_txt || ' e entrou ' || public.brl(entra) || '. Não muda o valor da venda.',
            'InfinitePay (automático)', 'card');
  end if;

  perform public.avisar_pessoa(c.criado_por, 'pagamento', titulo, detalhe, link, 'ca-pago:' || c.id);
  perform public.avisar('pagamento',
    case when c.status = 'cancelada' then 'Conferir: cobrança cancelada foi paga: ' when absorveu then 'Conferir: a taxa ficou com a Maktub: ' else '' end || titulo,
    detalhe, link, 'ca-pago-adm:' || c.id);

  return jsonb_build_object('resultado', 'confirmado', 'entrou', entra, 'taxa_com_maktub', absorveu, 'estava_cancelada', c.status = 'cancelada');
end $function$;

revoke all on function public.cobranca_avulsa_confirmar(uuid, text, text, numeric, integer, text, text) from public, anon, authenticated;
grant execute on function public.cobranca_avulsa_confirmar(uuid, text, text, numeric, integer, text, text) to service_role;

commit;
