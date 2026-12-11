-- 005. Card novo ligado ao card antigo (item 6: "Não fechou" com retorno futuro)
--
-- O que faz: cria uma coluna nova, vazia, na tabela de cards (atendimentos).
-- Quando a equipe tocar em "Retomar" num card que não fechou, o card novo guarda aqui o card antigo.
-- Assim dá para ver o histórico do cliente: o card antigo continua como "Não fechou" e o novo aponta para ele.
--
-- Não apaga nem altera nenhum registro. Os cards que já existem ficam com a coluna vazia.
-- Antes de rodar: faça o backup do banco.
--
-- Conferência antes e depois (só leitura). O número de cards tem que ser o mesmo:
-- select count(*) from public.atendimentos;

-- 1. Coluna nova: o card de onde este card veio. Se o card antigo um dia for apagado, a ligação só fica vazia.
alter table public.atendimentos
  add column if not exists card_anterior_id uuid references public.atendimentos(id) on delete set null;

-- 2. Índice para achar rápido os cards que vieram de um card antigo.
create index if not exists atendimentos_card_anterior_idx on public.atendimentos (card_anterior_id);

-- Para desfazer (a coluna é nova; desfazer só tira a ligação entre cards, nenhum outro dado):
-- drop index if exists public.atendimentos_card_anterior_idx;
-- alter table public.atendimentos drop column if exists card_anterior_id;
