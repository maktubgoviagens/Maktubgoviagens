-- 006: repasse dos parceiros pago (Contas > A pagar)
-- Só acrescenta 3 colunas vazias na tabela de vendas (emissoes). Nenhum registro existente muda.
-- Faça o backup antes de rodar.

-- quando o repasse daquela venda foi pago ao parceiro (vazio = ainda não pago)
alter table public.emissoes add column if not exists repasse_pago_em timestamptz;

-- quanto foi pago de fato (normalmente igual ao repasse calculado da venda)
alter table public.emissoes add column if not exists repasse_pago_valor numeric;

-- quem da equipe marcou o pagamento
alter table public.emissoes add column if not exists repasse_pago_por uuid;
