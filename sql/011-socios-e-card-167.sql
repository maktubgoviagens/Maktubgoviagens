-- 011. Marca a Isadora e o Matheus como sócios e acerta o card #167 (viagem dos dois sócios)
--
-- O que faz:
--   1. acrescenta o papel "socio" nas fichas da Isadora e do Matheus. Nenhum papel que já existe sai.
--   2. card #167: passa a ter a Isadora como pessoa principal e o Matheus como segunda pessoa.
--      A ficha "Isa e Matheus" continua existindo; só deixa de ser a ficha deste card.
-- Para voltar atrás: rode o sql/011-desfazer.sql.

begin;

update public.pessoas set papeis = array_append(coalesce(papeis, '{}'), 'socio')
 where id in ('5f4fde85-c0df-431f-8f6c-ab763f8497ce', '6768f870-cb47-4a0c-95a5-09bf5b65e1a5')
   and not ('socio' = any(coalesce(papeis, '{}')));

update public.atendimentos
   set pessoa_id = '5f4fde85-c0df-431f-8f6c-ab763f8497ce',
       pessoas_extra = array['6768f870-cb47-4a0c-95a5-09bf5b65e1a5']::uuid[],
       cliente = 'Isadora e Matheus'
 where numero = 167;

commit;
