-- 004. Origem "Outros" na ficha do cliente
--
-- O que faz: hoje o banco só aceita 6 valores na origem da ficha (pessoas.origem_canal).
-- Este SQL troca essa regra por outra igual, com um valor a mais: 'outros'.
-- O texto que a equipe digitar em "Outros" vai para a coluna origem_detalhe, que já existe.
--
-- Não cria tabela, não apaga nem altera nenhum registro. As origens já gravadas continuam iguais.
-- Antes de rodar: faça o backup do banco.
--
-- Conferência antes (só leitura). Mostra quantas fichas há em cada origem; o resultado deve ser o mesmo depois:
-- select origem_canal, count(*) from public.pessoas group by 1 order by 1;

begin;

-- 1. Tira a regra antiga (a que só aceita os 6 valores).
alter table public.pessoas drop constraint pessoas_origem_canal_check;

-- 2. Põe a regra nova: os mesmos 6 valores de antes, mais 'outros'.
alter table public.pessoas add constraint pessoas_origem_canal_check
  check (origem_canal = any (array['internet', 'indicacao_cliente', 'indicacao_parceiro', 'rede_socios', 'prospeccao_ativa', 'registro_teste', 'outros']));

-- Os dois passos acima valem juntos: se o segundo falhar, o primeiro é desfeito sozinho.
commit;

-- Para desfazer (só funciona enquanto nenhuma ficha estiver com 'outros'; se houver, o banco recusa e nada muda):
-- begin;
-- alter table public.pessoas drop constraint pessoas_origem_canal_check;
-- alter table public.pessoas add constraint pessoas_origem_canal_check
--   check (origem_canal = any (array['internet', 'indicacao_cliente', 'indicacao_parceiro', 'rede_socios', 'prospeccao_ativa', 'registro_teste']));
-- commit;
