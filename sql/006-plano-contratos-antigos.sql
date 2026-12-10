-- 006. Marca o plano de dois contratos antigos da Gestão (decisão de 10/12/2026)
--
-- Rode só depois do 005 (é ele que cria a coluna contratos.plano).
--
-- O que faz: preenche a coluna nova "plano" em dois contratos assinados, para a comissão de indicação.
--   * Amilton Machado Filho: Gestão 12 (contrato de R$ 8.000 em 12x, com desconto sobre o plano).
--   * Ricardo Alexandre dos Santos: Gestão 7 (contrato de R$ 6.000 em 12x, com desconto sobre o plano).
--
-- O que NÃO muda: o valor assinado, a forma de pagamento, as parcelas, o status, o documento do Autentique,
-- o recebimento e a venda na planilha. Só a coluna nova, que hoje está vazia.
-- Não gera comissão: ela é gerada no app, por um administrador, no botão de aprovação de cada contrato.
--
-- Antes de rodar: faça o backup do banco.
--
-- Conferência antes (só leitura). Os dois devem aparecer com plano vazio:
-- select id, valor_total, forma_pagamento, parcelas, status, plano from public.contratos
--  where id in ('8820bbe7-0c21-4530-8e0e-3d84b803155e', 'e8126047-9030-488c-aa8a-4e1d95a1f6c2');

begin;

-- Amilton Machado Filho: Gestão 12
update public.contratos set plano = 'gestao_12'
 where id = '8820bbe7-0c21-4530-8e0e-3d84b803155e' and status = 'assinado' and plano is null;

-- Ricardo Alexandre dos Santos: Gestão 7
update public.contratos set plano = 'gestao_7'
 where id = 'e8126047-9030-488c-aa8a-4e1d95a1f6c2' and status = 'assinado' and plano is null;

commit;

-- Conferência depois (só leitura). Os dois com o plano, e o resto igual ao de antes:
-- select id, valor_total, forma_pagamento, parcelas, status, plano from public.contratos
--  where id in ('8820bbe7-0c21-4530-8e0e-3d84b803155e', 'e8126047-9030-488c-aa8a-4e1d95a1f6c2');
--
-- Para desfazer:
-- update public.contratos set plano = null
--  where id in ('8820bbe7-0c21-4530-8e0e-3d84b803155e', 'e8126047-9030-488c-aa8a-4e1d95a1f6c2');
