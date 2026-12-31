-- 010. Mais de uma pessoa no mesmo card do Comercial (ex.: um casal ou os dois sócios na mesma viagem)
--
-- O que faz (só acréscimo):
--   - atendimentos ganha a coluna pessoas_extra: a lista das outras fichas do card, além da principal.
--     A pessoa principal continua em pessoa_id, como sempre (é o contato e o WhatsApp do card).
--   - A coluna nasce vazia em todos os cards. Nenhum registro muda.
-- Para voltar atrás: rode o sql/010-desfazer.sql.

begin;

alter table public.atendimentos add column if not exists pessoas_extra uuid[];

commit;
