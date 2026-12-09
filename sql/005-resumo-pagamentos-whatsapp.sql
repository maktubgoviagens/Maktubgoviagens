-- 005. Resumo diário de pagamentos no WhatsApp (WAHA)
--
-- O que faz:
-- 1. comissao_parcelas(pessoa): a mesma regra da função parcelas() do app (admin/app/compromissos.js):
--    1ª metade no mês da venda, 2ª metade no mês do embarque, B2B inteira no mês da venda,
--    linhas de ajuste (cancelamento ou estorno) inteiras no mês do ajuste. Só leitura.
-- 2. resumo_pagamentos_texto(dia): monta o texto do resumo com o que está atrasado, o que vence hoje
--    e o que vence nos próximos 7 dias, com as mesmas regras da tela Contas:
--    fechamento da equipe (salário fixo + comissões), despesas fixas, despesas do mês,
--    parcelas dos empréstimos do caixa e fornecedores. No fim, fornecedores sem data e o total a receber de clientes.
--    Só leitura.
-- 3. avisos_resumo_pagamentos(): grava o aviso do dia (tipo resumo_pagamentos), no máximo um por dia.
-- 4. avisos_config ganha duas listas:
--    whatsapp_tipos: os únicos tipos de aviso que vão para o WhatsApp (resumo de pagamentos e o aviso de teste).
--    tipos_sem_telegram_push: tipos que deixam de ir para o Telegram e para a notificação do celular
--    (o resumo e os avisos de pagamento e de cliente a receber). Eles continuam no histórico do app.
-- 5. Agenda o resumo para as 9h (12h UTC) e desliga, sem apagar, o lembrete antigo das 8h (maktub-lembretes-pagamento).
--
-- Não apaga nem altera nenhum registro de vendas, contas, pagamentos ou avisos.
-- Precisa da função "avisos" atualizada (supabase/functions/avisos/index.ts) para respeitar as duas listas.
-- Antes de rodar: faça o backup do banco.
--
-- Conferência depois (só leitura): mostra o texto que sairia hoje, sem enviar nada.
-- select public.resumo_pagamentos_texto();

begin;

-- 1. Parcelas de comissão de uma pessoa (igual a parcelas() do app)
create or replace function public.comissao_parcelas(p_uid uuid)
returns table (emissao_id uuid, nome text, comp date, valor numeric, tipo text)
language sql stable security definer set search_path = public as $$
  with t as (
    select e.id, e.vendedor_id, e.comissao, e.data_negociacao, e.data_ida, e.data_volta,
           coalesce(nullif(e.comprador, ''), nullif(e.produto, ''), nullif(e.servico, ''), 'Venda') as nome,
           coalesce(e.observacoes, '') as obs,
           (coalesce(e.observacoes, '') ~ '^B2B\y' or upper(trim(coalesce(e.cidade, ''))) = 'B2B') as b2b,
           substring(coalesce(e.observacoes, '') from '(?i)ref ([0-9a-f-]{8,})') as ref
    from public.emissoes e
  ),
  -- mês do ajuste de cancelamento de cada venda original
  aj as (
    select ref, min(date_trunc('month', data_negociacao))::date as mes
    from t where obs ~ 'CANCELAMENTO' and not b2b and ref is not null
    group by ref
  ),
  -- vendas canceladas cuja 2ª metade ainda não tinha entrado num fechamento anterior ao cancelamento
  canc as (
    select o.id from t o join aj on aj.ref = o.id::text
    where coalesce(o.data_ida, o.data_volta) is null
       or greatest(date_trunc('month', o.data_negociacao), date_trunc('month', coalesce(o.data_ida, o.data_volta))) >= aj.mes
  ),
  v as (
    select t.*, date_trunc('month', t.data_negociacao)::date as mv, coalesce(t.comissao, 0) as c,
           (t.obs ~ 'CANCELAMENTO|AJUSTE ESTORNO') as ajuste,
           exists (select 1 from canc where canc.id = t.id) as cancelada
    from t where t.vendedor_id = p_uid and t.data_negociacao is not null
  ),
  ajustes as (
    select v.id, v.nome, v.mv,
           round(case when v.obs ~ 'CANCELAMENTO' and not v.b2b and o.id is not null
                      then v.c + coalesce(o.comissao, 0) - round(coalesce(o.comissao, 0) / 2, 2)
                      else v.c end, 2) as valor,
           case when v.obs ~ 'CANCELAMENTO' then 'ajuste de cancelamento' else 'ajuste de estorno' end as tipo
    from v left join t o on o.id::text = v.ref
    where v.ajuste
  )
  select id, nome, mv, valor, tipo from ajustes where valor <> 0
  union all
  select id, nome, mv, round(c, 2), 'B2B, inteira no mês da venda'
  from v where not ajuste and c <> 0 and b2b
  union all
  select id, nome, mv, round(c / 2, 2), '1ª metade, venda (cancelada depois: 2ª metade não é paga)'
  from v where not ajuste and c <> 0 and not b2b and cancelada
  union all
  select id, nome, mv, round(c / 2, 2), '1ª metade, venda'
  from v where not ajuste and c <> 0 and not b2b and not cancelada
  union all
  select id, nome,
         case when coalesce(data_ida, data_volta) is null then null
              else greatest(mv, date_trunc('month', coalesce(data_ida, data_volta))::date) end,
         c - round(c / 2, 2),
         case when coalesce(data_ida, data_volta) is null then '2ª metade aguardando a data de ida'
              else '2ª metade, embarque ' || to_char(coalesce(data_ida, data_volta), 'MM/YYYY') end
  from v where not ajuste and c <> 0 and not b2b and not cancelada;
$$;

-- 2. Texto do resumo de pagamentos (mesmas regras da tela Contas)
create or replace function public.resumo_pagamentos_texto(p_hoje date default null)
returns text
language sql stable security definer set search_path = public as $$
  with
  par as (select coalesce(p_hoje, (now() at time zone 'America/Sao_Paulo')::date) as hoje),
  base as (
    select hoje, date_trunc('month', hoje)::date as atual, hoje + 7 as ate,
           make_date(extract(year from hoje)::int - 1, 1, 1) as desde,
           array['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'] as meses
    from par
  ),
  -- fechamento de cada pessoa da equipe, de setembro/2026 até o mês atual, ainda não pago
  pessoas as (select e.user_id, e.nome, coalesce(e.dia_pagamento, 5) as dia from public.equipe e where e.ativo),
  comps as (select g::date as k from base, generate_series(date '2026-09-01', base.atual, interval '1 month') g),
  com as (
    select p.user_id, x.comp, sum(x.valor) as v
    from pessoas p cross join lateral public.comissao_parcelas(p.user_id) x, base
    where x.comp between date '2026-09-01' and base.atual
    group by 1, 2
  ),
  equipe_it as (
    select z.nome || ' · fechamento de ' || b.meses[extract(month from z.k)::int] as titulo,
           (z.k + interval '1 month')::date + (least(z.dia, extract(day from (z.k + interval '2 month - 1 day'))::int) - 1) as venc,
           round(z.fixo + z.com, 2) as valor, z.k = b.atual as parcial
    from (
      select p.nome, p.dia, c.k, coalesce(public.salario_do_mes(p.user_id, c.k), 0) as fixo, coalesce(com.v, 0) as com
      from pessoas p cross join comps c
      left join com on com.user_id = p.user_id and com.comp = c.k
      where not exists (select 1 from public.pagamentos_feitos f
                        where f.tipo = 'time' and f.ref = p.user_id and date_trunc('month', f.competencia) = c.k)
    ) z, base b
    where z.fixo <> 0 or z.com <> 0
  ),
  -- despesas fixas com dia de vencimento, de outubro/2026 até o mês que vem
  fixas_it as (
    select d.descricao as titulo,
           g::date + (least(d.dia_vencimento, extract(day from (g + interval '1 month - 1 day'))::int) - 1) as venc,
           coalesce(d.valor, 0) as valor, false as parcial
    from public.despesas_fixas d, base b, generate_series(date '2026-10-01', b.atual + interval '1 month', interval '1 month') g
    where d.dia_vencimento is not null
      and (d.desde is null or date_trunc('month', d.desde) <= g)
      and (d.ate is null or date_trunc('month', d.ate) >= g)
      and not exists (select 1 from public.pagamentos_feitos f
                      where f.tipo = 'fixa' and f.ref = d.id and date_trunc('month', f.competencia) = g)
  ),
  -- despesas do mês lançadas no DRE, a partir de outubro/2026
  avulsas_it as (
    select d.descricao as titulo,
           coalesce(d.vencimento, (date_trunc('month', d.mes) + interval '1 month - 1 day')::date) as venc,
           coalesce(d.valor, 0) as valor, false as parcial
    from public.despesas d
    where d.mes >= date '2026-10-01'
      and not exists (select 1 from public.pagamentos_feitos f
                      where f.tipo = 'avulsa' and f.ref = d.id and date_trunc('month', f.competencia) = date_trunc('month', d.mes))
  ),
  -- parcelas dos empréstimos para o caixa
  emprestimos_it as (
    select m.descricao || ' · parcela ' || i || ' de ' || m.parcelas as titulo,
           (date_trunc('month', m.primeira_parcela) + (i - 1) * interval '1 month')::date
             + (least(coalesce(nullif(m.dia_vencimento, 0), 10),
                      extract(day from (date_trunc('month', m.primeira_parcela) + i * interval '1 month' - interval '1 day'))::int) - 1) as venc,
           coalesce(m.valor_parcela, 0) as valor, false as parcial
    from public.emprestimos m cross join lateral generate_series(1, coalesce(m.parcelas, 0)) i
    where m.primeira_parcela is not null
      and not exists (select 1 from public.emprestimos_pagamentos p where p.emprestimo_id = m.id and p.parcela = i)
  ),
  -- fornecedores das vendas ainda não pagos, por fornecedor (vale a data de vencimento mais próxima)
  forn as (
    select coalesce(max(nullif(trim(x.fornecedor), '')), 'Fornecedor não informado') as nome,
           min(x.fornecedor_vence_em) as venc, sum(x.custo) as valor, count(*) as n
    from public.emissoes x, base b
    where coalesce(x.custo, 0) > 0 and not coalesce(x.pago_fornecedor, false) and x.data_negociacao >= b.desde
    group by lower(trim(coalesce(x.fornecedor, '')))
  ),
  forn_it as (
    select 'Fornecedor ' || nome || ' · ' || n || case when n = 1 then ' venda' else ' vendas' end as titulo,
           venc, valor, false as parcial
    from forn where venc is not null
  ),
  itens as (
    select * from equipe_it union all select * from fixas_it union all select * from avulsas_it
    union all select * from emprestimos_it union all select * from forn_it
  ),
  sel as (
    select i.*, case when i.venc < b.hoje then 1 when i.venc = b.hoje then 2 else 3 end as grupo
    from itens i, base b
    where i.venc <= b.ate and round(i.valor, 2) <> 0
  ),
  linhas as (
    select grupo,
           string_agg('• ' || titulo || ': ' || public.brl(valor)
                      || case grupo when 1 then ' · venceu ' || to_char(venc, 'DD/MM')
                                    when 3 then ' · ' || to_char(venc, 'DD/MM') else '' end
                      || case when parcial then ' · parcial, o mês ainda não fechou' else '' end,
                      E'\n' order by venc, titulo) as txt,
           sum(valor) filter (where not parcial) as total
    from sel group by grupo
  ),
  sem_data as (select coalesce(sum(n), 0) as n, coalesce(sum(valor), 0) as v from forn where venc is null),
  receber as (
    select count(*) as n, coalesce(sum(x.valor_receber), 0) as v
    from public.emissoes x, base b
    where not coalesce(x.pago, false) and coalesce(x.valor_receber, 0) > 0.009
      and coalesce(x.observacoes, '') !~ 'CANCELAMENTO|AJUSTE ESTORNO' and x.data_negociacao >= b.desde
  )
  select concat_ws(E'\n',
    (select '*Atrasado*' || E'\n' || txt from linhas where grupo = 1),
    (select '*Vence hoje*' || E'\n' || txt from linhas where grupo = 2),
    (select '*Próximos 7 dias*' || E'\n' || txt from linhas where grupo = 3),
    case when exists (select 1 from linhas)
         then E'\nTotal a pagar até ' || to_char((select ate from base), 'DD/MM') || ': ' || public.brl((select coalesce(sum(total), 0) from linhas))
         else 'Nada atrasado e nada vencendo até ' || to_char((select ate from base), 'DD/MM') || '.' end,
    (select 'Fornecedores sem data de vencimento: ' || n || case when n = 1 then ' venda, ' else ' vendas, ' end || public.brl(v)
       from sem_data where n > 0),
    (select 'A receber de clientes: ' || n || case when n = 1 then ' venda, ' else ' vendas, ' end || public.brl(v)
       from receber where n > 0)
  );
$$;

-- 3. Grava o resumo do dia como aviso (no máximo um por dia)
create or replace function public.avisos_resumo_pagamentos()
returns void
language plpgsql security definer set search_path = public, extensions as $$
declare hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  perform public.avisar('resumo_pagamentos',
    'Resumo de pagamentos · ' || to_char(hoje, 'DD/MM'),
    public.resumo_pagamentos_texto(hoje),
    '/admin/app/#pagar',
    'respag:' || hoje);
end $$;

-- As três funções só rodam pelo banco (agenda): ninguém chama pelo app.
revoke all on function public.comissao_parcelas(uuid) from public, anon, authenticated;
revoke all on function public.resumo_pagamentos_texto(date) from public, anon, authenticated;
revoke all on function public.avisos_resumo_pagamentos() from public, anon, authenticated;

-- 4. Para onde vai cada tipo de aviso
alter table public.avisos_config
  add column if not exists whatsapp_tipos text[] not null default array['resumo_pagamentos', 'teste'],
  add column if not exists tipos_sem_telegram_push text[] not null default array['resumo_pagamentos', 'pagamento', 'receber'];

-- 5. Agenda: resumo às 9h de Brasília (12h UTC) e o lembrete antigo das 8h desligado (fica guardado, pode religar)
select cron.schedule('avisos-resumo-pagamentos', '0 12 * * *', 'select public.avisos_resumo_pagamentos()');
select cron.alter_job(jobid, active := false) from cron.job where jobname = 'maktub-lembretes-pagamento';

commit;

-- Para desfazer:
-- begin;
-- select cron.unschedule('avisos-resumo-pagamentos');
-- select cron.alter_job(jobid, active := true) from cron.job where jobname = 'maktub-lembretes-pagamento';
-- alter table public.avisos_config drop column if exists whatsapp_tipos, drop column if exists tipos_sem_telegram_push;
-- drop function if exists public.avisos_resumo_pagamentos();
-- drop function if exists public.resumo_pagamentos_texto(date);
-- drop function if exists public.comissao_parcelas(uuid);
-- commit;
