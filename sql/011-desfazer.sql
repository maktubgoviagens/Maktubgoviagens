-- Desfaz o 011: tira só o papel "socio" das duas fichas e devolve o card #167 como estava
-- (ficha "Isa e Matheus", sem segunda pessoa, nome "Isa e Matheus").

begin;

update public.pessoas set papeis = array_remove(papeis, 'socio')
 where id in ('5f4fde85-c0df-431f-8f6c-ab763f8497ce', '6768f870-cb47-4a0c-95a5-09bf5b65e1a5');

update public.atendimentos
   set pessoa_id = 'ccb6c8dc-fb47-4a77-ac76-5e2e5191961a', pessoas_extra = null, cliente = 'Isa e Matheus'
 where numero = 167;

commit;
