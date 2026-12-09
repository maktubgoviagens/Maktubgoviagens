-- 005 (desfazer). Tira tudo o que o 005 criou e deixa o banco como estava antes dele.
-- Só rode se precisar voltar atrás.
--
-- Atenção: apaga as tabelas NOVAS do 005 (valores, associados, comissões e histórico) com o que estiver nelas,
-- e as duas colunas novas (contratos.plano e configuracoes.comissao_fechamento_dia).
-- Nenhuma tabela, coluna ou registro que existia antes do 005 é tocado.
-- Se alguma venda da Gestão já recebeu comissão no lucro (repasse_manual), ela continua com esse valor:
-- confira antes com a consulta abaixo e ajuste à mão, se precisar.
--
-- select id, servico, repasse_manual, lucro_liquido from public.emissoes
--  where id in (select emissao_id from public.comissoes_indicacao where emissao_id is not null);
--
-- Antes de rodar: faça o backup do banco.

begin;

drop trigger if exists emissoes_a_comissao_gestao on public.emissoes;
drop function if exists public.emissoes_a_comissao_gestao();
drop function if exists public.comissao_cancelar(uuid, text);
drop function if exists public.comissoes_liberar_vencidas();
drop function if exists public.comissao_lancar_manual(uuid, text, uuid, numeric, text, uuid, uuid);
drop function if exists public.comissao_gestao_provisionar(uuid, uuid, uuid);
drop function if exists public.comissao_gestao_aplicar_no_lucro(uuid);
drop function if exists public.comissao_valor_vigente(text, text, date);

drop table if exists public.comissoes_indicacao_eventos;
drop table if exists public.comissoes_indicacao;
drop function if exists public.comissoes_indicacao_historico();
drop table if exists public.associados;
drop table if exists public.comissao_valores;

alter table public.configuracoes drop column if exists comissao_fechamento_dia;
alter table public.contratos drop column if exists plano;

commit;
