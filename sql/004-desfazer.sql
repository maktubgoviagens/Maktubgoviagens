-- 004-desfazer. Volta o sql/004-gestao-pagamento-infinitepay.sql
--
-- Use só logo depois de rodar o 004, antes de gerar qualquer link de verdade:
-- apaga as tabelas novas (com as cobranças e os pagamentos registrados nelas), as 2 funções novas
-- e os 3 textos de boas-vindas que o 004 criou. Não mexe em nada que já existia antes do 004.
-- O que um pagamento confirmado já gravou em tabelas antigas (pagamento_ok_em e fech do card, tarefa,
-- anotação, avisos, fila da planilha) continua lá: isso não se desfaz por aqui.

begin;

drop function if exists public.gestao_pagamento_confirmar(uuid, text, text, numeric, numeric, integer, text, text);
drop function if exists public.gestao_pagamento_alerta(text, text, uuid, text);

drop table if exists public.gestao_cobranca_pagamentos;
drop table if exists public.gestao_cobrancas;
drop table if exists public.infinitepay_avisos;
drop table if exists public.gestao_pagamento_config;
drop table if exists public.gestao_planos;

delete from public.gestao_textos where chave in ('boas_vindas_whatsapp', 'boas_vindas_email_assunto', 'boas_vindas_email');

commit;
