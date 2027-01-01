-- 014: alerta de lead parado (PRONTO E DESLIGADO)
--
-- ANTES DE RODAR: faça o backup do Supabase.
--
-- O que este arquivo faz: só ACRESCENTA duas funções novas. Não cria coluna, não muda e não apaga nenhum dado que já existe.
-- Rodar este arquivo NÃO liga o alerta: nada é enviado a ninguém. Para ligar, depois, rode o 014-ligar.sql.
-- Para voltar atrás: 014-desfazer.sql.
--
-- Como o alerta funciona quando estiver ligado, das 8h às 20h (horário de São Paulo):
--   1. Pedido do site, do Instagram ou do anúncio que está em "Novo lead" há 30 minutos, sem primeiro contato:
--      avisa no celular de quem está com o card.
--   2. Continua sem contato depois de 1 hora e meia: avisa você e o Matheus, com o nome de quem está com o card.
--   Cada aviso sai uma vez só por card. De noite o relógio para: pedido das 23h começa a contar às 8h.
--   Não avisa quando a assistente (Safira) está conversando com a pessoa nem quando a reunião já foi marcada.

-- 1) a função que procura os leads parados e manda os avisos
create or replace function public.alertar_lead_parado()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  c record;
  agora_sp timestamp := now() at time zone 'America/Sao_Paulo';              -- a hora de São Paulo
  abre timestamptz := (date_trunc('day', now() at time zone 'America/Sao_Paulo') + interval '8 hours') at time zone 'America/Sao_Paulo'; -- hoje às 8h
  n integer := 0;
begin
  if extract(hour from agora_sp) < 8 or extract(hour from agora_sp) >= 20 then return 0; end if; -- de noite não avisa ninguém

  for c in
    select a.id, a.cliente, a.produto,
           coalesce(a.assumido_por, a.responsavel_id) as dono,
           floor(extract(epoch from now() - greatest(coalesce(a.entrou_em, a.created_at), abre)) / 60)::int as minutos
      from public.atendimentos a
     where a.resultado = 'Em andamento'                                       -- card aberto
       and a.etapa = 'Novo lead'                                              -- que ninguém começou
       and a.arquivado_em is null                                             -- e que não foi arquivado
       and a.primeiro_contato_em is null                                      -- sem primeiro contato
       and (a.lead_id is not null or a.solicitacao_id is not null)            -- veio do site, do Instagram ou do anúncio
       and coalesce(a.entrou_em, a.created_at) > now() - interval '3 days'    -- só pedido recente, para não avisar coisa antiga
       and not exists (                                                       -- a assistente já está cuidando ou já marcou
         select 1 from public.lead_trafego_conversas v
          where (v.card_id = a.id or v.card_viagem_id = a.id)
            and (v.situacao = 'marcou'
                 or (v.situacao not in ('equipe', 'equipe_demorou', 'pronto', 'silencio', 'parou')
                     and v.atualizado_em > now() - interval '2 hours')))      -- conversa travada há 2 horas volta a avisar
  loop
    begin
      -- 30 minutos: avisa quem está com o card
      if c.minutos >= 30 and c.dono is not null then
        perform public.avisar_pessoa(c.dono, 'lead',
          'Lead esperando você há ' || case when c.minutos < 120 then c.minutos || ' min' else (c.minutos / 60) || ' h' end || ': ' || coalesce(c.cliente, 'cliente'),
          coalesce(c.produto, '') || '. Abra o card e toque no WhatsApp.',
          '/admin/app/#reunioes/' || c.id, 'lead-parado30:' || c.id);
        n := n + 1;
      end if;
      -- 1 hora e meia: avisa os sócios
      if c.minutos >= 90 then
        perform public.avisar('lead',
          'Lead parado há mais de 1h30: ' || coalesce(c.cliente, 'cliente'),
          coalesce(c.produto, '') || '. Com ' ||
            coalesce((select e.nome from public.equipe e where e.user_id = c.dono), 'ninguém') || ', sem primeiro contato.',
          '/admin/app/#reunioes/' || c.id, 'lead-parado90:' || c.id);
        n := n + 1;
      end if;
    exception when others then raise warning 'alertar_lead_parado: %', sqlerrm; -- um card com problema não trava os outros
    end;
  end loop;
  return n; -- quantos leads parados foram vistos agora (o aviso repetido não sai de novo)
end $$;

-- ninguém chama esta função pelo app: só o relógio do banco, quando for ligado
revoke all on function public.alertar_lead_parado() from public, anon, authenticated;

-- 2) quem é da equipe e ainda não ligou os avisos em nenhum celular.
--    Só os sócios enxergam. Aparece em Equipe, Pedidos do site, ao lado do rodízio.
create or replace function public.rodizio_sem_aviso()
returns uuid[]
language sql
stable
security definer
set search_path to 'public'
as $$
  select case when exists (select 1 from public.equipe a where a.user_id = auth.uid() and a.papel = 'admin' and a.ativo)
    then coalesce((select array_agg(e.user_id) from public.equipe e
                    where e.ativo and e.papel <> 'admin'
                      and not exists (select 1 from public.push_pessoal p where p.user_id = e.user_id)), '{}'::uuid[])
    else null end
$$;
revoke all on function public.rodizio_sem_aviso() from public, anon;
grant execute on function public.rodizio_sem_aviso() to authenticated;

-- Conferir depois de rodar (deve mostrar as duas funções novas e "alerta ligado: 0"):
select proname as funcao from pg_proc where proname in ('alertar_lead_parado', 'rodizio_sem_aviso')
union all
select 'alerta ligado: ' || count(*) from cron.job where jobname = 'alerta-lead-parado';
