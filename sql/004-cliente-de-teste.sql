-- 004-cliente-de-teste. Cria um cliente de teste para conferir o encerramento da Gestão. Rodar depois do 004.
--
-- O que faz: só insere registros novos. Não apaga nem altera nada que já existe.
-- 1. Um cliente "Cliente Teste Encerramento" na Carteira da Gestão, sem login (ninguém entra no painel com ele).
-- 2. Uma tarefa da Gestão com prazo hoje, para ele aparecer em "Tarefas da Gestão para hoje" e no sino
--    de quem é da equipe e não é da administração (o sino da administração mostra os avisos do banco).
--
-- O teste, no app publicado, pela administração:
--   a. Carteira da Gestão: o cliente aparece (também em "Em onboarding"); a tarefa aparece em Tarefas da Gestão para hoje.
--   b. Ficha > Resumo > fim do Contrato da Gestão > "Encerrar Gestão deste cliente", motivo "Desistiu".
--   c. Conferir: saiu da carteira, dos contadores, das tarefas e do sino; aparece no filtro "Encerrados".
--   d. "Reativar Gestão": voltou para a carteira com a tarefa, e a Trajetória mostra o encerramento e a reativação.
--   e. Encerrar de novo com "Cadastrado por engano": ele fica fora de tudo daqui em diante.
-- Faça o teste no mesmo dia (ou no dia seguinte) em que rodar este arquivo: a partir do 3º dia de atraso, a
-- tarefa geraria um aviso no Telegram e no celular da equipe enquanto o cliente não estiver encerrado.
-- Rodar uma vez só: cada vez que roda, cria outro cliente de teste.

with novo as (
  insert into public.clientes (id, nome_completo, status, observacoes)
  values (gen_random_uuid(), 'Cliente Teste Encerramento', 'ativo',
          'Cliente de teste do encerramento da Gestão (SQL 004). Fica encerrado com "Cadastrado por engano" depois do teste.')
  returning id
)
insert into public.gestao_tarefas (cliente_id, grupo, titulo, prazo, etapa)
select id, 'equipe', 'Tarefa de teste do encerramento', (now() at time zone 'America/Sao_Paulo')::date, 'onboarding'
  from novo;

-- Conferência: deve mostrar o cliente de teste com 1 tarefa.
select c.id, c.nome_completo, (select count(*) from public.gestao_tarefas t where t.cliente_id = c.id) as tarefas
  from public.clientes c
 where c.nome_completo = 'Cliente Teste Encerramento';
