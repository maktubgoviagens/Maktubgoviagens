-- 004. Encerrar a Gestão de um cliente (sem apagar nada) e reativar depois
--
-- O que faz. Só acréscimo: não apaga nem altera nenhum registro que já existe.
--
-- 1. Guarda, numa tabela nova (sql_004_antes), o texto de hoje das 9 funções que este SQL troca.
--    É dela que o sql/004-desfazer.sql tira as funções para voltar atrás exatamente como estavam.
--
-- 2. Três colunas novas em clientes, vazias para todos os clientes de hoje:
--    gestao_encerrada_em, gestao_encerrada_por e gestao_encerrada_motivo.
--    Cliente com gestao_encerrada_em preenchida está com a Gestão encerrada.
--
-- 3. Tabela nova gestao_encerramentos: o histórico de cada encerramento e reativação (quem, quando, motivo e
--    observação). Alimenta a Trajetória do cliente. Quem vê a Gestão lê; ninguém grava direto, só as funções do item 4.
--
-- 4. Duas funções novas, só para a administração:
--    gestao_encerrar(cliente, motivo, observação): preenche as 3 colunas e grava o histórico.
--    gestao_reativar(cliente): limpa as 3 colunas e grava o histórico.
--    Tarefas, saldos, contrato, ciclos, cartões e documentos não são tocados: reativar devolve tudo como estava.
--    Motivos aceitos: Fechou e não pagou, Desistiu, Cancelou o contrato, Cadastrado por engano, Outro (com texto).
--
-- 5. Troca (create or replace) 9 funções que já existem. Cada uma fica igual à de hoje, só passando a ignorar
--    os clientes com a Gestão encerrada:
--    avisos_conferencia      (aviso dos dias 5 e 10)
--    avisos_onboarding_gestao (onboarding atrasado e "Gestão fechada e parada")
--    avisos_tarefas_gestao   (dia dos saldos e tarefas da Gestão)
--    avisos_renovacoes       (renovação em 90, 60, 30, 7 dias e no dia)
--    avisos_periodicos       (milhas de cliente vencendo; e, no resumo do dia, a conversão do mês deixa de
--                             contar o card da Gestão encerrada com "Fechou e não pagou" ou "Cadastrado por engano")
--    gestao_congelamentos_rotina (aviso do fim do congelamento e volta automática)
--    lembretes_fatura_hoje   (lembrete de fatura no celular do cliente)
--    calendario_renovacoes   (renovações no calendário de quem não tem a carteira da Gestão)
--    cliente_gestao_da_pessoa (o card do Comercial mostra a Gestão do cliente como não ativa)
--
-- Os avisos que já foram gerados continuam gravados no histórico. O app deixa de mostrar os que apontam
-- para um cliente encerrado.
--
-- Para voltar atrás: rode o sql/004-desfazer.sql.
-- Antes de rodar: faça o backup do banco.

-- 1. texto de hoje das funções trocadas (só na primeira vez que este SQL roda)
create table if not exists public.sql_004_antes (
  funcao text primary key,
  definicao text not null,
  guardado_em timestamptz not null default now()
);
alter table public.sql_004_antes enable row level security;
revoke all on table public.sql_004_antes from anon, authenticated;

insert into public.sql_004_antes (funcao, definicao)
select p.oid::regprocedure::text, pg_get_functiondef(p.oid)
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('avisos_conferencia', 'avisos_onboarding_gestao', 'avisos_tarefas_gestao', 'avisos_renovacoes',
                     'avisos_periodicos', 'gestao_congelamentos_rotina', 'lembretes_fatura_hoje',
                     'calendario_renovacoes', 'cliente_gestao_da_pessoa')
on conflict (funcao) do nothing;

-- 2. colunas novas em clientes
alter table public.clientes add column if not exists gestao_encerrada_em timestamptz;
alter table public.clientes add column if not exists gestao_encerrada_por uuid;
alter table public.clientes add column if not exists gestao_encerrada_motivo text;

-- 3. histórico de encerramentos e reativações
create table if not exists public.gestao_encerramentos (
  id bigint generated always as identity primary key,
  cliente_id uuid not null,
  acao text not null check (acao in ('encerrou', 'reativou')),
  motivo text,
  observacao text,
  feito_por uuid,
  feito_em timestamptz not null default now()
);
create index if not exists gestao_encerramentos_cliente on public.gestao_encerramentos (cliente_id);
alter table public.gestao_encerramentos enable row level security;
drop policy if exists "encerramentos gestao" on public.gestao_encerramentos;
create policy "encerramentos gestao" on public.gestao_encerramentos for select using (public.tem_acesso('gestao'));
revoke insert, update, delete on table public.gestao_encerramentos from anon, authenticated;
grant select on table public.gestao_encerramentos to authenticated;

-- 4. encerrar e reativar (só a administração)
create or replace function public.gestao_encerrar(p_cliente uuid, p_motivo text, p_obs text default null)
 returns public.clientes
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare c public.clientes; v_obs text := nullif(trim(coalesce(p_obs, '')), '');
begin
  if auth.uid() is null then raise exception 'Faça login de novo.'; end if;
  if not public.sou_admin() then raise exception 'Só a administração encerra a Gestão de um cliente.'; end if;
  if p_motivo is null or p_motivo not in ('Fechou e não pagou', 'Desistiu', 'Cancelou o contrato', 'Cadastrado por engano', 'Outro') then
    raise exception 'Escolha o motivo do encerramento.';
  end if;
  if p_motivo = 'Outro' and v_obs is null then raise exception 'Conte o motivo do encerramento.'; end if;
  select * into c from public.clientes where id = p_cliente for update;
  if not found then raise exception 'Cliente da Gestão não encontrado.'; end if;
  if c.gestao_encerrada_em is not null then raise exception 'A Gestão deste cliente já está encerrada.'; end if;
  update public.clientes
     set gestao_encerrada_em = now(), gestao_encerrada_por = auth.uid(), gestao_encerrada_motivo = p_motivo
   where id = p_cliente
  returning * into c;
  insert into public.gestao_encerramentos (cliente_id, acao, motivo, observacao, feito_por)
  values (p_cliente, 'encerrou', p_motivo, v_obs, auth.uid());
  return c;
end $function$;

create or replace function public.gestao_reativar(p_cliente uuid)
 returns public.clientes
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare c public.clientes;
begin
  if auth.uid() is null then raise exception 'Faça login de novo.'; end if;
  if not public.sou_admin() then raise exception 'Só a administração reativa a Gestão de um cliente.'; end if;
  select * into c from public.clientes where id = p_cliente for update;
  if not found then raise exception 'Cliente da Gestão não encontrado.'; end if;
  if c.gestao_encerrada_em is null then raise exception 'A Gestão deste cliente não está encerrada.'; end if;
  update public.clientes
     set gestao_encerrada_em = null, gestao_encerrada_por = null, gestao_encerrada_motivo = null
   where id = p_cliente
  returning * into c;
  insert into public.gestao_encerramentos (cliente_id, acao, feito_por)
  values (p_cliente, 'reativou', auth.uid());
  return c;
end $function$;

revoke all on function public.gestao_encerrar(uuid, text, text) from public, anon;
revoke all on function public.gestao_reativar(uuid) from public, anon;
grant execute on function public.gestao_encerrar(uuid, text, text) to authenticated;
grant execute on function public.gestao_reativar(uuid) to authenticated;

-- 5. as 9 funções de hoje, ignorando os clientes com a Gestão encerrada (cada mudança marcada com "004")

CREATE OR REPLACE FUNCTION public.avisos_conferencia()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare dia int := extract(day from (now() at time zone 'America/Sao_Paulo'))::int;
        mes text := to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM');
        n int; nomes text;
begin
  if dia not in (5, 10) then return; end if;
  select count(*), string_agg(split_part(nome_completo, ' ', 1), ', ' order by nome_completo)
    into n, nomes
    from public.clientes
   where (conferencia_em is null or to_char(conferencia_em at time zone 'America/Sao_Paulo', 'YYYY-MM') <> mes)
     and gestao_encerrada_em is null; -- 004
  if n = 0 then return; end if;
  perform public.avisar('milhas',
    case when dia = 5 then 'Dia da conferência: ' || n || case when n = 1 then ' cliente para conferir' else ' clientes para conferir' end
         else 'Conferência atrasada: faltam ' || n || case when n = 1 then ' cliente' else ' clientes' end end,
    left(nomes, 300) || '. Gestão > cliente > Carteira > Conferência do mês.',
    '/admin/app/#gestao/ciclo', 'conferencia:' || mes || ':' || dia);
end $function$;

CREATE OR REPLACE FUNCTION public.avisos_onboarding_gestao()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  t record; a record; falta text;
begin
  for t in
    select g.id, g.titulo, g.prazo, g.dia, g.responsavel, g.cliente_id, cl.nome_completo
    from public.gestao_tarefas g join public.clientes cl on cl.id = g.cliente_id
    where g.etapa = 'onboarding' and not g.feito and g.prazo is not null and g.prazo <= hoje and g.responsavel is not null
      and cl.gestao_encerrada_em is null -- 004
  loop
    perform public.avisar_pessoa(t.responsavel, 'milhas',
      case when t.prazo = hoje then 'Onboarding ' || coalesce(t.dia, '') || ' para hoje: ' else 'Onboarding atrasado: ' end || coalesce(t.nome_completo, 'cliente'),
      t.titulo || case when t.prazo < hoje then ' · prazo era ' || to_char(t.prazo, 'DD/MM') else '' end,
      '/admin/app/#clientes/' || t.cliente_id || '/tarefas',
      'ob:' || t.id || ':' || hoje);
  end loop;

  for a in
    select x.id, x.cliente, x.closer_id, x.fechado_em, x.pagamento_ok_em, p.cliente_id,
           exists (select 1 from public.contratos k where k.cliente_id = p.cliente_id and k.status = 'assinado') as assinado
    from public.atendimentos x left join public.pessoas p on p.id = x.pessoa_id
    where x.produto = 'Gestão de Milhas' and x.resultado = 'Fechou' and x.liberado_em is null
      and x.arquivado_em is null
      and x.fechado_em is not null and hoje - (x.fechado_em at time zone 'America/Sao_Paulo')::date >= 2
      and not exists (select 1 from public.clientes ce where ce.id = p.cliente_id and ce.gestao_encerrada_em is not null) -- 004
  loop
    falta := concat_ws(', ',
      case when a.cliente_id is null then 'cadastro na Gestão' end,
      case when not a.assinado then 'contrato assinado' end,
      case when a.pagamento_ok_em is null then 'pagamento confirmado' end);
    perform public.avisar('milhas', 'Gestão fechada e parada: ' || coalesce(a.cliente, 'cliente'),
      'Fechou há ' || (hoje - (a.fechado_em at time zone 'America/Sao_Paulo')::date) || ' dias e o onboarding não começou. Falta: ' || coalesce(nullif(falta, ''), 'começar o onboarding') || '.',
      '/admin/app/#gestao/funil/' || a.id, 'liberar:' || a.id || ':' || hoje);
    perform public.avisar_pessoa(a.closer_id, 'milhas', 'Gestão fechada e parada: ' || coalesce(a.cliente, 'cliente'),
      'Falta: ' || coalesce(nullif(falta, ''), 'começar o onboarding') || '.',
      '/admin/app/#gestao/funil/' || a.id, 'liberar-p:' || a.id || ':' || hoje);
  end loop;

  -- follow-up da Gestão: no dia e a cada 3 dias de atraso, o closer recebe no celular
  -- (os sócios já recebem o "Retorno hoje" no app e no Telegram)
  for a in
    select x.id, x.cliente, x.closer_id, x.sdr_id, x.proximo_passo, x.proximo_passo_data as dt
    from public.atendimentos x
    where x.produto = 'Gestão de Milhas' and x.resultado = 'Em andamento' and x.etapa = 'Follow-up'
      and x.arquivado_em is null
      and x.proximo_passo_data is not null and x.proximo_passo_data <= hoje
      and (x.proximo_passo_data = hoje or (hoje - x.proximo_passo_data) % 3 = 0)
  loop
    perform public.avisar_pessoa(coalesce(a.closer_id, a.sdr_id), 'retorno',
      case when a.dt = hoje then 'Follow-up hoje: ' else 'Follow-up atrasado: ' end || coalesce(a.cliente, 'cliente'),
      coalesce(nullif(regexp_replace(coalesce(a.proximo_passo, ''), '^Follow-up:?\s*', ''), ''), 'Chamar o cliente da Gestão')
        || case when a.dt < hoje then ' · era ' || to_char(a.dt, 'DD/MM') else '' end,
      '/admin/app/#gestao/funil/' || a.id, 'fup:' || a.id || ':' || hoje);
  end loop;
end $function$;

CREATE OR REPLACE FUNCTION public.avisos_tarefas_gestao()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  ini timestamptz := (date_trunc('month', hoje)::timestamp at time zone 'America/Sao_Paulo');
  mes text := to_char(hoje, 'YYYY-MM');
  d int := extract(day from hoje)::int;
  c record; t record; feitos boolean;
begin
  -- saldos: no dia fixo do cliente e de novo 3 dias depois, se ainda não lançou nada no mês
  for c in select id, nome_completo, dia_saldos, conferencia_em from public.clientes where dia_saldos is not null
             and gestao_encerrada_em is null loop -- 004
    if d = c.dia_saldos or d = c.dia_saldos + 3 then
      feitos := (c.conferencia_em is not null and c.conferencia_em >= ini)
        or exists (select 1 from public.extrato_milhas x where x.cliente_id::text = c.id::text and x.created_at >= ini);
      if not feitos then
        perform public.avisar('milhas',
          case when d = c.dia_saldos then 'Hoje é dia de atualizar os saldos: ' else 'Saldos ainda sem atualizar: ' end || coalesce(c.nome_completo, 'cliente'),
          case when d = c.dia_saldos then 'Dia fixo de atualização deste cliente. Lance na Carteira ou faça a Conferência do mês.'
               else 'O dia fixo era ' || c.dia_saldos || ' e nada foi lançado na carteira este mês.' end,
          '/admin/app/#clientes/' || c.id || '/carteira',
          'saldos:' || mes || ':' || c.id || ':' || d);
      end if;
    end if;
  end loop;

  -- tarefas da Gestão: no dia do prazo e a cada 3 dias de atraso
  for t in
    select g.id, g.titulo, g.prazo, g.grupo, g.cliente_id, cl.nome_completo
    from public.gestao_tarefas g join public.clientes cl on cl.id = g.cliente_id
    where not g.feito and g.prazo is not null and g.prazo <= hoje
      and cl.gestao_encerrada_em is null -- 004
  loop
    if t.prazo = hoje or (hoje - t.prazo) % 3 = 0 then
      perform public.avisar('milhas',
        case when t.prazo = hoje then 'Tarefa da Gestão para hoje: ' else 'Tarefa da Gestão atrasada: ' end || coalesce(t.nome_completo, 'cliente'),
        t.titulo || case when t.grupo = 'cliente' then ' (pendência do cliente, vale cobrar)' else '' end
          || case when t.prazo < hoje then ' · prazo era ' || to_char(t.prazo, 'DD/MM') else '' end,
        '/admin/app/#clientes/' || t.cliente_id || '/implantacao',
        'tarefa:' || t.id || ':' || hoje);
    end if;
  end loop;
end $function$;

CREATE OR REPLACE FUNCTION public.avisos_renovacoes()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r record; hoje date := (now() at time zone 'America/Sao_Paulo')::date; faltam int; faixa int;
begin
  if extract(hour from now() at time zone 'America/Sao_Paulo') < 8 then return; end if;
  for r in select id, nome_completo, gestao_vencimento from public.clientes
           where gestao_vencimento between hoje - 1 and hoje + 90
             and gestao_encerrada_em is null -- 004
  loop
    faltam := r.gestao_vencimento - hoje;
    -- um aviso por faixa (90, 60, 30, 7 e no dia), mesmo que o contrato tenha sido cadastrado já dentro da faixa
    faixa := case when faltam <= 0 then 0 when faltam <= 7 then 7 when faltam <= 30 then 30 when faltam <= 60 then 60 else 90 end;
      perform public.avisar('renovacao',
        case when faltam <= 0 then 'Gestão vence hoje: ' else 'Renovação em ' || faltam || ' dias: ' end || coalesce(r.nome_completo, 'cliente'),
        'Vencimento em ' || to_char(r.gestao_vencimento, 'DD/MM/YYYY') ||
          case when faltam >= 30 then '. Agende a reunião de renovação.' else '. Confirme a renovação com o cliente.' end,
        '/admin/app/#clientes/' || r.id, 'renov' || faixa || ':' || r.id || ':' || r.gestao_vencimento);
  end loop;
end $function$;

CREATE OR REPLACE FUNCTION public.avisos_periodicos(p_disparar boolean DEFAULT true)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  c public.avisos_config;
  agora timestamptz := now();
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  hora int := extract(hour from now() at time zone 'America/Sao_Paulo');
  r record; txt text; rtxt text; n int;
begin
  select * into c from public.avisos_config where id = 1;

  -- check-in: voo hoje, amanhã ou depois de amanhã e check-in ainda não feito
  for r in
    select e.id, e.comprador, e.sobrenome, e.localizador, e.cia, t.trecho, t.data, t.de, t.para
    from public.emissoes e
    cross join lateral (values ('ida', e.data_ida, e.checkin_ida, e.origem, e.destino),
                               ('volta', e.data_volta, e.checkin_volta, e.destino, e.origem)) t(trecho, data, feito, de, para)
    where t.data between hoje and hoje + 2 and not coalesce(t.feito, false)
  loop
    perform public.avisar('checkin',
      'Check-in pendente: ' || coalesce(r.comprador, 'passageiro') || ' voa ' ||
        case r.data - hoje when 0 then 'hoje' when 1 then 'amanhã' else 'em ' || public.dm(r.data) end,
      concat_ws(' · ', 'trecho de ' || r.trecho, coalesce(r.de, '?') || ' → ' || coalesce(r.para, '?'), r.cia, 'localizador ' || r.localizador),
      '/admin/app/#agenda', 'checkin:' || r.id || ':' || r.trecho || ':' || r.data);
  end loop;

  -- milhas de cliente vencendo (30 dias e 7 dias antes)
  if to_regclass('public.programas_milhas') is not null then
    for r in
      execute $q$
        select p.id, p.programa, p.unidade, p.vencimento_quantidade q, p.vencimento_data::date d, c.nome_completo nome
        from public.programas_milhas p left join public.clientes c on c.id = p.cliente_id
        where p.vencimento_data is not null and coalesce(p.vencimento_quantidade, 0) > 0
          and p.vencimento_data::date between $1 and $1 + 30
          and c.gestao_encerrada_em is null $q$ using hoje -- 004
    loop
      perform public.avisar('milhas',
        'Milhas vencendo: ' || coalesce(r.nome, 'cliente') || ' em ' || public.dm(r.d),
        replace(to_char(r.q, 'FM999G999G999'), ',', '.') || ' ' || coalesce(r.unidade, 'milhas') || ' ' || coalesce(r.programa, '') ||
          ' vencem em ' || (r.d - hoje) || ' dia' || case when r.d - hoje = 1 then '' else 's' end,
        '/admin/app/#clientes',
        'venc' || case when r.d - hoje <= 7 then '7' else '30' end || ':' || r.id || ':' || r.d);
    end loop;
  end if;

  -- venda a receber há mais de 3 dias (vendas dos últimos 60 dias, avisa uma vez)
  for r in
    select e.id, e.comprador, e.valor_receber, e.data_negociacao from public.emissoes e
    where not coalesce(e.pago, false) and e.data_negociacao between hoje - 60 and hoje - 3
  loop
    perform public.avisar('receber', 'Pagamento em aberto: ' || coalesce(r.comprador, 'cliente'),
      public.brl(r.valor_receber) || ' · venda de ' || public.dm(r.data_negociacao) || ' · ' || (hoje - r.data_negociacao) || ' dias',
      '/admin/app/#emissoes/' || r.id, 'receber:' || r.id);
  end loop;

  -- resumo do dia
  if hora >= c.resumo_hora then
    select concat_ws(E'\n',
      'Ontem: ' || count(*) filter (where data_negociacao = hoje - 1) || ' venda(s), ' ||
        public.brl(sum(valor_receber) filter (where data_negociacao = hoje - 1)) || ' em vendas, ' ||
        public.brl(sum(lucro_liquido) filter (where data_negociacao = hoje - 1)) || ' de lucro líquido',
      'No mês: ' || count(*) filter (where date_trunc('month', data_negociacao) = date_trunc('month', hoje::timestamp)) || ' venda(s), ' ||
        public.brl(sum(lucro_liquido) filter (where date_trunc('month', data_negociacao) = date_trunc('month', hoje::timestamp))) || ' de lucro líquido',
      'A receber: ' || public.brl(sum(valor_receber) filter (where not coalesce(pago, false))),
      'Voos hoje e amanhã: ' || (count(*) filter (where data_ida between hoje and hoje + 1) + count(*) filter (where data_volta between hoje and hoje + 1)) ||
        ', check-in pendente: ' || (count(*) filter (where data_ida between hoje and hoje + 1 and not coalesce(checkin_ida, false))
                                   + count(*) filter (where data_volta between hoje and hoje + 1 and not coalesce(checkin_volta, false))))
    into txt from public.emissoes;
    if to_regclass('public.leads') is not null then
      execute 'select count(*) from public.leads where created_at >= $1' into n using (hoje - 1)::timestamp at time zone 'America/Sao_Paulo';
      txt := txt || E'\nLeads novos desde ontem: ' || n;
    end if;
    if to_regclass('public.atendimentos') is not null then
      -- 004: na conversão, o card da Gestão encerrada com "Fechou e não pagou" ou "Cadastrado por engano" não conta
      execute $q$ select 'Reuniões ontem: ' || count(*) filter (where (data at time zone 'America/Sao_Paulo')::date = $1 - 1)
                     || ', fecharam ' || count(*) filter (where (data at time zone 'America/Sao_Paulo')::date = $1 - 1 and resultado = 'Fechou' and not fora)
                     || E'\nConversão no mês: ' || coalesce(round(100.0 * count(*) filter (where resultado = 'Fechou' and not fora)
                        / nullif(count(*) filter (where resultado in ('Fechou', 'Não fechou') and not fora), 0))::text || '%', 'sem reuniões decididas')
                  from (select a.data, a.resultado,
                               (a.produto = 'Gestão de Milhas' and exists (
                                  select 1 from public.pessoas pe join public.clientes ce on ce.id = pe.cliente_id
                                   where pe.id = a.pessoa_id and ce.gestao_encerrada_em is not null
                                     and ce.gestao_encerrada_motivo in ('Fechou e não pagou', 'Cadastrado por engano'))) as fora
                          from public.atendimentos a
                         where a.data >= date_trunc('month', ($1 - 1)::timestamp) at time zone 'America/Sao_Paulo') x $q$
        into rtxt using hoje;
      txt := txt || E'\n' || rtxt;
    end if;
    perform public.avisar('resumo', 'Resumo do dia ' || public.dm(hoje), txt, '/admin/app/', 'resumo:' || hoje);
  end if;

  -- reenvia o que ficou pendente (e busca novas conexões do Telegram)
  if not p_disparar then return; end if;
  begin
    perform net.http_post(url := c.funcao_url, body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-avisos-key', c.chave), timeout_milliseconds := 10000);
  exception when others then null;
  end;
end $function$;

CREATE OR REPLACE FUNCTION public.gestao_congelamentos_rotina()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r record;
  hoje date := public._hoje_br();
begin
  for r in
    select g.id, g.cliente_id, g.limite, c.nome_completo
      from public.gestao_congelamentos g
      join public.clientes c on c.id = g.cliente_id
     where g.fim is null and g.aviso_30_em is null and g.limite > hoje and g.limite - hoje <= 30
       and c.gestao_encerrada_em is null -- 004
  loop
    perform public._gestao_aviso(
      'Congelamento termina em ' || (r.limite - hoje) || ' dias: ' || coalesce(r.nome_completo, 'cliente'),
      'A gestão volta sozinha em ' || to_char(r.limite, 'DD/MM/YYYY') || '. O cliente está vendo o aviso no painel.',
      r.cliente_id);
    update public.gestao_congelamentos set aviso_30_em = now() where id = r.id;
  end loop;

  for r in
    select id from public.clientes
     where gestao_congelado_ate is not null and gestao_congelado_ate <= hoje
       and gestao_encerrada_em is null -- 004
  loop
    perform public._gestao_descongelar(r.id, 'automatico');
  end loop;
end $function$;

CREATE OR REPLACE FUNCTION public.lembretes_fatura_hoje()
 RETURNS TABLE(cartao_id uuid, cliente_id uuid, cartao text, endpoint text, p256dh text, auth text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with hoje as (select (now() at time zone 'America/Sao_Paulo')::date as d)
  select k.id, k.cliente_id, trim(coalesce(k.banco, '') || ' ' || coalesce(k.categoria, '')), p.endpoint, p.p256dh, p.auth
    from cartoes k
    join cliente_push p on p.cliente_id = k.cliente_id
    cross join hoje
   where k.dia_vencimento is not null
     and least(k.dia_vencimento, extract(day from (date_trunc('month', hoje.d) + interval '1 month - 1 day'))::int) = extract(day from hoje.d)::int
     and not exists (select 1 from lembretes_fatura_enviados e where e.cartao_id = k.id and e.data = hoje.d)
     and not exists (select 1 from clientes ce where ce.id = k.cliente_id and ce.gestao_encerrada_em is not null); -- 004
$function$;

CREATE OR REPLACE FUNCTION public.calendario_renovacoes()
 RETURNS TABLE(cliente_id text, nome text, vencimento date, congelada boolean, onboard_data timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not (public.pode_area('comercial') or public.pode_area('gestao')) then return; end if;
  return query
    select c.id::text, c.nome_completo::text, c.gestao_vencimento::date, (c.gestao_congelado_em is not null), c.onboard_data::timestamptz
    from public.clientes c
    where (c.gestao_vencimento is not null or c.onboard_data is not null)
      and c.gestao_encerrada_em is null; -- 004
end $function$;

CREATE OR REPLACE FUNCTION public.cliente_gestao_da_pessoa(p_pessoa text)
 RETURNS TABLE(cliente_id text, nome text, ativo boolean, programas jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not (public.is_time() or public.is_equipe()) then return; end if;
  return query
    select c.id::text, c.nome_completo::text,
           (c.gestao_encerrada_em is null -- 004
            and c.gestao_inicio is not null and (c.gestao_congelado_em is not null or (c.gestao_vencimento is not null and c.gestao_vencimento >= current_date))),
           coalesce((select jsonb_agg(jsonb_build_object('programa', p.programa, 'saldo', p.saldo) order by p.saldo desc)
                       from public.programas_milhas p where p.cliente_id = c.id and coalesce(p.saldo, 0) > 0), '[]'::jsonb)
      from public.pessoas pe join public.clientes c on c.id = pe.cliente_id
     where pe.id::text = p_pessoa;
end $function$;

-- Conferência: deve mostrar 9 funções guardadas, 3 colunas, a tabela de histórico, 2 funções novas
-- e as 9 funções trocadas com o filtro do 004.
select
  (select count(*) from public.sql_004_antes) as funcoes_guardadas,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'clientes'
      and column_name in ('gestao_encerrada_em', 'gestao_encerrada_por', 'gestao_encerrada_motivo')) as colunas_novas,
  (to_regclass('public.gestao_encerramentos') is not null) as tabela_historico,
  (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname in ('gestao_encerrar', 'gestao_reativar')) as funcoes_novas,
  (select count(*) from pg_proc where pronamespace = 'public'::regnamespace
      and proname in ('avisos_conferencia', 'avisos_onboarding_gestao', 'avisos_tarefas_gestao', 'avisos_renovacoes', 'avisos_periodicos',
                      'gestao_congelamentos_rotina', 'lembretes_fatura_hoje', 'calendario_renovacoes', 'cliente_gestao_da_pessoa')
      and pg_get_functiondef(oid) like '%gestao_encerrada%') as funcoes_com_filtro,
  (select count(*) from public.clientes where gestao_encerrada_em is not null) as clientes_encerrados;
