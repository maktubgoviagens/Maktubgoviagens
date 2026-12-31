-- Desfaz o 010 sem apagar nada: a coluna pessoas_extra fica onde está, para não perder
-- nenhuma pessoa já ligada a um card. O app antigo simplesmente não usa a coluna.
-- Se um dia for preciso tirar de vez, isso só se faz depois de exportar a coluna e com o ok dos sócios.

select 'Nada a desfazer: a coluna pessoas_extra fica guardada e o app antigo não a usa.' as aviso;
