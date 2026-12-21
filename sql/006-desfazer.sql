-- Desfaz o 006 (link da InfinitePay nas vendas de viagem).
-- Tira a rotina agendada, as funções e a tabela vendas_cobrancas.
-- Não mexe no que a baixa já gravou nos cards (fech e anotações) nem na tabela infinitepay_avisos (é do SQL 004).
-- Atenção: apagar a tabela apaga o histórico dos links gerados. Rode só se o 006 acabou de entrar e nada foi usado.

select cron.unschedule('venda-link-lembretes') where exists (select 1 from cron.job where jobname = 'venda-link-lembretes');

begin;
drop function if exists public.venda_pagamento_confirmar(uuid, text, text, numeric, integer, text, text);
drop function if exists public.venda_link_lembretes();
drop function if exists public.venda_cobranca_alerta(text, text, uuid, text);
drop table if exists public.vendas_cobrancas;
commit;
