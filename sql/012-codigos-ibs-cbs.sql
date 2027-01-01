-- 012: códigos de IBS/CBS da nota fiscal (obrigatórios nas notas com data a partir de 01/01/2027)
--
-- ANTES DE RODAR:
--   1. Faça o backup do Supabase.
--   2. Troque os três COLE_AQUI pelos códigos que o contador passar:
--        cst           = CST do IBS/CBS
--        classificacao = Classificação Tributária do IBS/CBS (cClassTrib)
--        indicador     = Indicador da Operação (se o contador disser que não precisa, deixe '' vazio)
--      Os códigos são para o serviço que a Maktub já usa na nota: 09.02.02 (agenciamento de viagens), NBS 1.1805.40.00.
--
-- O que faz: preenche só esses três campos da configuração da nota (a única linha, id 1),
-- e só se eles ainda estiverem vazios. Nenhum outro dado muda, nenhuma nota já emitida muda.
-- Se algum COLE_AQUI ficar sem trocar, o SQL para com um aviso e não grava nada.

do $$
declare
  cst           text := 'COLE_AQUI';
  classificacao text := 'COLE_AQUI';
  indicador     text := 'COLE_AQUI';
begin
  if cst like 'COLE%' or classificacao like 'COLE%' or indicador like 'COLE%' then
    raise exception 'Troque os COLE_AQUI pelos códigos do contador antes de rodar. Nada foi gravado.';
  end if;
  update public.nota_config
     set ibscbs_cst = trim(cst),
         ibscbs_classificacao = trim(classificacao),
         ibscbs_indicador = nullif(trim(indicador), '')
   where id = 1 and ibscbs_cst is null and ibscbs_classificacao is null;
  if not found then
    raise exception 'Os códigos já estavam preenchidos. Nada foi gravado.';
  end if;
end $$;

-- Conferir depois de rodar:
select ibscbs_cst, ibscbs_classificacao, ibscbs_indicador from public.nota_config where id = 1;
