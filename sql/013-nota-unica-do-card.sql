-- 013: nota fiscal única por card (várias emissões da mesma venda numa nota só)
--
-- ANTES DE RODAR: faça o backup do Supabase.
--
-- O que faz: acrescenta uma coluna nova, emissoes_extra, na tabela das notas fiscais.
-- Nela fica a lista das outras emissões do mesmo card que entraram na mesma nota.
-- As notas que já existem ficam com a lista vazia: nada do que existe muda.

alter table public.notas_fiscais add column if not exists emissoes_extra uuid[] not null default '{}';

-- índice para achar rápido a nota de uma emissão que entrou como "extra"
create index if not exists notas_fiscais_extras on public.notas_fiscais using gin (emissoes_extra);

-- Conferir depois de rodar (deve mostrar a coluna nova):
select column_name, data_type from information_schema.columns where table_name = 'notas_fiscais' and column_name = 'emissoes_extra';
