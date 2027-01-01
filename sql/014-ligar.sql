-- 014, parte 2: LIGA o alerta de lead parado. Rode só quando quiser que ele comece a avisar.
-- Precisa do 014-alerta-lead-parado.sql já rodado.
-- O que faz: pede ao banco para olhar os leads parados a cada 5 minutos. Nenhum dado existente muda.
-- Para desligar sem apagar nada: select cron.unschedule('alerta-lead-parado');

select cron.schedule('alerta-lead-parado', '*/5 * * * *', 'select public.alertar_lead_parado()');

-- Conferir (deve mostrar uma linha):
select jobname, schedule, active from cron.job where jobname = 'alerta-lead-parado';
