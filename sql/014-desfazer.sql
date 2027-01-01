-- Desfaz o 014: desliga o alerta (se estiver ligado) e tira as duas funções novas. Nenhum dado é apagado.
select cron.unschedule(jobname) from cron.job where jobname = 'alerta-lead-parado';
drop function if exists public.alertar_lead_parado();
drop function if exists public.rodizio_sem_aviso();
