-- 007. Cobrança pela InfinitePay sem card (Contas a receber): reembolso, comissão de indicação, serviço avulso ou outro
--
-- O que faz (só acréscimo): cria 1 tabela nova e 1 função nova.
-- Não altera nenhuma tabela, coluna, política ou função que já existe, e não apaga nem altera nenhum registro.
-- Depende do SQL 006 (usa a mesma tabela de taxas e as funções avisar() e avisar_pessoa(), que já existem).
--
-- Tabela nova:
--   cobrancas_avulsas   cada link gerado em Contas a receber, fora de um card (order_nsu único: avulsa-<id>)
--     entra_resultado: o que entrou soma no DRE como "Outras receitas" (reembolso não entra)
--
-- Função nova:
--   cobranca_avulsa_confirmar   dá a baixa do pagamento (só a Edge Function infinitepay chama, com a chave de serviço)
--
-- Quem lê: a administração e quem tem acesso ao Financeiro. Quem grava: só a Edge Function.
-- Para voltar atrás: rode o sql/007-desfazer.sql.

begin;

create table if not exists public.cobrancas_avulsas (
  id               uuid primary key default gen_random_uuid(),
  order_nsu        text generated always as ('avulsa-' || id::text) stored unique,
  tipo             text not null check (tipo in ('reembolso', 'indicacao', 'servico', 'outro')),
  descricao        text not null,
  -- o link vai com o valor que a Maktub recebe e com repasse de taxas, como no card
  valor            numeric(12,2) not null check (valor >= 1),
  pessoa_id        uuid,            -- ficha do cliente ou parceiro (opcional)
  entra_resultado  boolean not null default false,
  status           text not null default 'aberta' check (status in ('aberta', 'paga', 'cancelada')),
  link_url         text,
  link_resposta    jsonb,
  criado_em        timestamptz not null default now(),
  criado_por       uuid,
  cancelado_em     timestamptz,
  cancelado_por    uuid,
  pago_em          timestamptz,
  transaction_nsu  text unique,
  invoice_slug     text,
  valor_pago       numeric(12,2),
  entrou           numeric(12,2),
  parcelas         integer,
  forma_paga       text,
  recibo_url       text,
  taxa_com_maktub  boolean
);
create index if not exists cobrancas_avulsas_status on public.cobrancas_avulsas (status, criado_em);

alter table public.cobrancas_avulsas enable row level security;
create policy "cobrancas avulsas ler" on public.cobrancas_avulsas for select to authenticated
  using (public.is_equipe() or public.tem_acesso('financeiro'));
-- sem políticas de gravação: só a Edge Function grava, com a chave de serviço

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
  cfg_taxas jsonb; nome text; forma_txt text; tipo_txt text; detalhe text; titulo text;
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

  perform public.avisar_pessoa(c.criado_por, 'pagamento', titulo, detalhe, '/admin/app/#receber', 'ca-pago:' || c.id);
  perform public.avisar('pagamento',
    case when c.status = 'cancelada' then 'Conferir: cobrança cancelada foi paga: ' when absorveu then 'Conferir: a taxa ficou com a Maktub: ' else '' end || titulo,
    detalhe, '/admin/app/#receber', 'ca-pago-adm:' || c.id);

  return jsonb_build_object('resultado', 'confirmado', 'entrou', entra, 'taxa_com_maktub', absorveu, 'estava_cancelada', c.status = 'cancelada');
end $function$;

revoke all on function public.cobranca_avulsa_confirmar(uuid, text, text, numeric, integer, text, text) from public, anon, authenticated;
grant execute on function public.cobranca_avulsa_confirmar(uuid, text, text, numeric, integer, text, text) to service_role;

commit;
