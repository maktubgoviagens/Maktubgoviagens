-- Desfaz o 012: volta os três códigos de IBS/CBS para vazio (as notas com data de 2027 voltam a parar).
update public.nota_config set ibscbs_cst = null, ibscbs_classificacao = null, ibscbs_indicador = null where id = 1;
