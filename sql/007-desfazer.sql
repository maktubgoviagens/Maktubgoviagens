-- Desfaz o sql/007-cobrancas-avulsas.sql. Atenção: apaga a tabela cobrancas_avulsas com o que estiver nela.
begin;
drop function if exists public.cobranca_avulsa_confirmar(uuid, text, text, numeric, integer, text, text);
drop table if exists public.cobrancas_avulsas;
commit;
