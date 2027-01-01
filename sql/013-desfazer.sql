-- Desfaz o 013. Só rode se nenhuma nota tiver sido emitida juntando emissões (a lista seria perdida).
drop index if exists public.notas_fiscais_extras;
alter table public.notas_fiscais drop column if exists emissoes_extra;
