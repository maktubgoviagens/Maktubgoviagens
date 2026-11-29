-- 004-desfazer. Volta as 9 funções trocadas pelo 004 exatamente como estavam antes dele.
--
-- O texto de cada função foi guardado pelo próprio 004, na tabela sql_004_antes, antes de trocar.
-- Este arquivo só recria essas funções a partir de lá. Não apaga nem altera nenhum registro.
--
-- O que fica como está: as 3 colunas novas de clientes, a tabela gestao_encerramentos e as funções
-- gestao_encerrar e gestao_reativar (apagar coluna ou tabela apagaria o histórico).
-- Atenção: depois do desfazer, os avisos do banco voltam a incluir os clientes encerrados.
-- Antes de rodar: faça o backup do banco.

do $$
declare r record;
begin
  if to_regclass('public.sql_004_antes') is null then
    raise exception 'A tabela sql_004_antes não existe: o 004 não foi rodado, não há o que desfazer.';
  end if;
  for r in select funcao, definicao from public.sql_004_antes order by funcao loop
    execute r.definicao;
    raise notice 'Função de volta como antes do 004: %', r.funcao;
  end loop;
end $$;

-- Conferência: deve mostrar 0 (nenhuma das 9 funções com o filtro do 004).
select count(*) as funcoes_ainda_com_filtro
  from pg_proc
 where pronamespace = 'public'::regnamespace
   and proname in ('avisos_conferencia', 'avisos_onboarding_gestao', 'avisos_tarefas_gestao', 'avisos_renovacoes', 'avisos_periodicos',
                   'gestao_congelamentos_rotina', 'lembretes_fatura_hoje', 'calendario_renovacoes', 'cliente_gestao_da_pessoa')
   and pg_get_functiondef(oid) like '%gestao_encerrada%';
