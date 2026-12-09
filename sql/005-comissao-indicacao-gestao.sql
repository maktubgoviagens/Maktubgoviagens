-- 005. Comissão de indicação da Gestão de Milhas (Etapa 1: comissão e provisionamento)
--
-- O que faz, em resumo:
--   * Cria 4 tabelas novas: valores da comissão, associados, comissões e o histórico de cada comissão.
--   * Acrescenta 2 colunas novas e vazias: o plano do contrato (contratos.plano) e o dia do fechamento
--     mensal das comissões (configuracoes.comissao_fechamento_dia).
--   * Cria as funções que geram, liberam e cancelam comissões, e a que leva a comissão para o lucro da
--     venda da Gestão (campo repasse_manual, que já existe).
--
-- O que NÃO faz:
--   * Não apaga nada e não altera nenhum registro que já existe. As colunas novas nascem vazias.
--   * Não gera comissão para nenhum contrato antigo: eles não têm plano, e sem plano nada é gerado.
--   * Não mexe no cálculo das vendas de viagens, no imposto, na comissão do vendedor nem no repasse de parceiros.
--
-- Antes de rodar: faça o backup do banco.
--
-- Conferência antes (só leitura). Anote os números; depois de rodar, devem ser os mesmos:
-- select count(*) from public.contratos;
-- select count(*), sum(lucro_liquido) from public.emissoes;
-- select count(*) from public.pessoas;

begin;

-- =====================================================================================
-- 1. Colunas novas em tabelas que já existem (nascem vazias, nada muda nos registros)
-- =====================================================================================

-- 1.1 O plano do contrato: 'gestao_7' (R$ 7.000 no Pix ou 12x de R$ 700) ou 'gestao_12'
--     (R$ 12.000 no Pix ou 12x de R$ 1.200). Contrato sem plano não gera comissão automática.
alter table public.contratos add column if not exists plano text
  check (plano is null or plano in ('gestao_7', 'gestao_12'));

-- 1.2 O dia do mês em que as comissões são fechadas e pagas. Fica vazio até você definir no app.
alter table public.configuracoes add column if not exists comissao_fechamento_dia smallint
  check (comissao_fechamento_dia is null or comissao_fechamento_dia between 1 and 28);

-- =====================================================================================
-- 2. Valores da comissão (editáveis pela administração, sem precisar mexer no código)
-- =====================================================================================

-- Cada linha é um valor que vale a partir de uma data. Para mudar um valor, a administração
-- acrescenta uma linha nova com a data de início. Comissão já gerada guarda o valor da época.
create table if not exists public.comissao_valores (
  id bigserial primary key,
  produto text not null check (produto in ('gestao_7', 'gestao_12', 'renovacao_7', 'renovacao_12')),
  nivel text not null default 'ouro' check (nivel in ('ouro', 'prata', 'bronze')),
  direta numeric(10,2) not null check (direta >= 0),
  indireta numeric(10,2) not null default 0 check (indireta >= 0),
  vigente_desde date not null,
  criado_em timestamptz not null default now(),
  criado_por uuid default auth.uid(),
  unique (produto, nivel, vigente_desde)
);

-- Valores aprovados pela Isadora em 09/12/2026 (nível Ouro).
insert into public.comissao_valores (produto, nivel, direta, indireta, vigente_desde) values
  ('gestao_12',    'ouro', 500, 250, date '2026-12-09'),
  ('gestao_7',     'ouro', 300, 150, date '2026-12-09'),
  ('renovacao_12', 'ouro', 250,   0, date '2026-12-09'),
  ('renovacao_7',  'ouro', 150,   0, date '2026-12-09')
on conflict (produto, nivel, vigente_desde) do nothing;

-- =====================================================================================
-- 3. Associados (quem indica)
-- =====================================================================================

-- Um associado é sempre uma ficha do CRM (pessoas). O login (user_id) entra quando a equipe
-- fizer o cadastro. O código é o que vai no link de indicação (?ref=CODIGO).
create table if not exists public.associados (
  id uuid primary key default gen_random_uuid(),
  pessoa_id uuid not null unique references public.pessoas(id),
  user_id uuid unique,
  codigo text not null unique default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
  nivel text not null default 'ouro' check (nivel in ('ouro', 'prata', 'bronze')),
  cnpj text,
  razao_social text,
  pix_chave text,
  ativo boolean not null default true,
  observacoes text,
  criado_em timestamptz not null default now(),
  criado_por uuid default auth.uid(),
  atualizado_em timestamptz not null default now()
);

-- =====================================================================================
-- 4. Comissões (uma linha por contrato e por tipo: direta ou indireta)
-- =====================================================================================

create table if not exists public.comissoes_indicacao (
  id uuid primary key default gen_random_uuid(),
  contrato_id uuid not null references public.contratos(id),
  atendimento_id uuid,                       -- o card da venda da Gestão
  emissao_id uuid,                           -- a venda na planilha (para levar a comissão ao lucro)
  cliente_pessoa_id uuid not null references public.pessoas(id),
  indicador_pessoa_id uuid not null references public.pessoas(id),
  tipo text not null check (tipo in ('direta', 'indireta')),
  produto text not null check (produto in ('gestao_7', 'gestao_12', 'renovacao_7', 'renovacao_12', 'manual')),
  nivel text not null default 'ouro',
  valor numeric(10,2) not null check (valor > 0),
  status text not null default 'provisionada'
    check (status in ('provisionada', 'liberada', 'aguardando_nota', 'paga', 'cancelada')),
  libera_em date not null,                   -- 30 dias depois da assinatura do contrato
  liberada_em timestamptz,
  nota_arquivo text,
  nota_numero text,
  nota_enviada_em timestamptz,
  pago_em date,
  pago_valor numeric(10,2),
  comprovante_arquivo text,
  pago_registrado_por uuid,
  motivo text,                               -- motivo do cancelamento ou do lançamento manual
  cancelada_em timestamptz,
  cancelada_por uuid,
  ajuste_pendente boolean not null default false, -- o lucro da venda ainda não foi ajustado (mês fechado, por exemplo)
  criado_em timestamptz not null default now(),
  criado_por uuid default auth.uid(),
  unique (contrato_id, tipo),                -- nunca duplica
  check (indicador_pessoa_id <> cliente_pessoa_id) -- ninguém recebe comissão de si mesmo
);
create index if not exists comissoes_indicacao_indicador on public.comissoes_indicacao (indicador_pessoa_id);
create index if not exists comissoes_indicacao_atendimento on public.comissoes_indicacao (atendimento_id);
create index if not exists comissoes_indicacao_emissao on public.comissoes_indicacao (emissao_id);

-- 4.1 Histórico: cada mudança de status fica registrada, com quem fez, quando e o motivo.
create table if not exists public.comissoes_indicacao_eventos (
  id bigserial primary key,
  comissao_id uuid not null references public.comissoes_indicacao(id),
  status_antes text,
  status_depois text not null,
  motivo text,
  feito_por uuid default auth.uid(),
  feito_em timestamptz not null default now()
);
create index if not exists comissoes_indicacao_eventos_comissao on public.comissoes_indicacao_eventos (comissao_id);

create or replace function public.comissoes_indicacao_historico()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.comissoes_indicacao_eventos (comissao_id, status_antes, status_depois, motivo)
    values (new.id, case when tg_op = 'UPDATE' then old.status end, new.status,
            case when tg_op = 'INSERT' or new.motivo is distinct from old.motivo then new.motivo end);
  end if;
  return new;
end $$;

drop trigger if exists comissoes_indicacao_historico on public.comissoes_indicacao;
create trigger comissoes_indicacao_historico after insert or update of status on public.comissoes_indicacao
  for each row execute function public.comissoes_indicacao_historico();

-- =====================================================================================
-- 5. Quem pode ver e mexer (RLS)
-- =====================================================================================
-- Ver valores: só administração e quem tem a permissão "financeiro". Quem não vê valores continua sem ver.
-- Gravar: só pelas funções abaixo. Ninguém apaga comissão (não existe permissão de apagar).

alter table public.comissao_valores enable row level security;
alter table public.associados enable row level security;
alter table public.comissoes_indicacao enable row level security;
alter table public.comissoes_indicacao_eventos enable row level security;

create policy "valores comissao ler" on public.comissao_valores for select to authenticated
  using (public.is_equipe() or public.tem_acesso('financeiro'));
create policy "valores comissao admin acrescenta" on public.comissao_valores for insert to authenticated
  with check (public.is_equipe());

create policy "associados ler" on public.associados for select to authenticated
  using (public.is_equipe() or public.tem_acesso('financeiro'));
create policy "associados admin altera" on public.associados for update to authenticated
  using (public.is_equipe() or public.tem_acesso('financeiro'))
  with check (public.is_equipe() or public.tem_acesso('financeiro'));

create policy "comissoes ler" on public.comissoes_indicacao for select to authenticated
  using (public.is_equipe() or public.tem_acesso('financeiro'));

create policy "comissoes historico ler" on public.comissoes_indicacao_eventos for select to authenticated
  using (public.is_equipe() or public.tem_acesso('financeiro'));

-- =====================================================================================
-- 6. Funções
-- =====================================================================================

-- 6.1 Valor vigente de um produto e nível numa data. Se a data for anterior à primeira linha
--     (contrato antigo aprovado à mão), usa a primeira linha cadastrada.
create or replace function public.comissao_valor_vigente(p_produto text, p_nivel text, p_data date)
returns public.comissao_valores language sql stable security definer set search_path = public as $$
  select v.* from public.comissao_valores v
  where v.produto = p_produto and v.nivel = p_nivel
  order by (v.vigente_desde <= p_data) desc,
           case when v.vigente_desde <= p_data then v.vigente_desde end desc nulls last,
           v.vigente_desde asc
  limit 1;
$$;

-- 6.2 Leva a comissão para o lucro da venda da Gestão: soma as comissões não canceladas do contrato
--     e grava em repasse_manual da venda (o cálculo que já existe desconta do lucro, uma vez só).
--     Se não der (mês fechado, ou quem chamou não é administrador), marca "ajuste pendente" e segue.
create or replace function public.comissao_gestao_aplicar_no_lucro(p_emissao uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_total numeric; v_atual numeric; v_serv text;
begin
  if p_emissao is null or not public.is_time() then return false; end if;
  select servico, repasse_manual into v_serv, v_atual from public.emissoes where id = p_emissao;
  if not found or v_serv is distinct from 'Gestão de Milhas' then return false; end if;
  select coalesce(sum(valor), 0) into v_total from public.comissoes_indicacao
   where emissao_id = p_emissao and status <> 'cancelada';
  if v_atual is not distinct from v_total or (v_atual is null and v_total = 0) then
    update public.comissoes_indicacao set ajuste_pendente = false where emissao_id = p_emissao and ajuste_pendente;
    return true;
  end if;
  begin
    update public.emissoes set repasse_manual = v_total where id = p_emissao;
    update public.comissoes_indicacao set ajuste_pendente = false where emissao_id = p_emissao and ajuste_pendente;
    return true;
  exception when others then
    update public.comissoes_indicacao set ajuste_pendente = true where emissao_id = p_emissao;
    return false;
  end;
end $$;

-- 6.3 Gera a comissão de um contrato de Gestão (direta e, se houver, indireta).
--     Só gera com: contrato assinado, com plano, sem cortesia, card em Fechou e alguém em "quem indicou".
--     Pode ser chamada várias vezes: nunca duplica.
--     p_atendimento: o card. Sem card, só administração (contratos antigos aprovados um por um).
--     p_emissao: a venda na planilha, quando já existe e não tem o mesmo id do card.
create or replace function public.comissao_gestao_provisionar(p_contrato uuid, p_atendimento uuid default null, p_emissao uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  k public.contratos;
  v_resultado text;
  ind1 uuid; ind2 uuid;
  v_renov boolean; v_prod text; v_nivel text; v_val public.comissao_valores;
  v_libera date; v_emissao uuid; n int := 0;
begin
  if not (public.is_equipe() or public.tem_acesso('gestao') or public.tem_acesso('comercial')) then
    raise exception 'Sem permissão para gerar comissão.';
  end if;

  select * into k from public.contratos where id = p_contrato;
  if not found then raise exception 'Contrato não encontrado.'; end if;
  if k.status <> 'assinado' or k.assinado_em is null then return jsonb_build_object('ok', false, 'motivo', 'contrato_nao_assinado'); end if;
  if lower(coalesce(k.dados ->> 'cortesia', 'false')) = 'true' then return jsonb_build_object('ok', false, 'motivo', 'cortesia'); end if;
  if k.plano is null then return jsonb_build_object('ok', false, 'motivo', 'sem_plano'); end if;

  if p_atendimento is not null then
    select resultado into v_resultado from public.atendimentos where id = p_atendimento and pessoa_id = k.pessoa_id;
    if v_resultado is distinct from 'Fechou' then return jsonb_build_object('ok', false, 'motivo', 'card_nao_fechou'); end if;
  elsif not public.is_equipe() then
    raise exception 'Sem o card, só a administração gera a comissão.';
  end if;

  -- quem indicou (direta) e quem indicou quem indicou (indireta). Do terceiro nível para cima, nada.
  select origem_indicado_por into ind1 from public.pessoas where id = k.pessoa_id;
  if ind1 is null or ind1 = k.pessoa_id then return jsonb_build_object('ok', false, 'motivo', 'sem_indicacao'); end if;
  select origem_indicado_por into ind2 from public.pessoas where id = ind1;
  if ind2 = k.pessoa_id or ind2 = ind1 then ind2 := null; end if;

  -- renovação: o cliente já tem outro contrato assinado antes deste, ou já tem ciclo anterior registrado
  v_renov := exists (select 1 from public.contratos c2 where c2.cliente_id = k.cliente_id and c2.id <> k.id
                       and c2.status = 'assinado' and c2.assinado_em < k.assinado_em)
          or exists (select 1 from public.gestao_ciclos g where g.cliente_id = k.cliente_id);
  v_prod := case when v_renov then 'renovacao_' else 'gestao_' end || split_part(k.plano, '_', 2);
  v_libera := (k.assinado_em at time zone 'America/Sao_Paulo')::date + 30;

  -- a venda na planilha: a informada, ou a que tem o mesmo id do card
  v_emissao := coalesce(p_emissao, (select e.id from public.emissoes e where e.id = p_atendimento));

  -- direta
  v_nivel := coalesce((select a.nivel from public.associados a where a.pessoa_id = ind1), 'ouro');
  v_val := public.comissao_valor_vigente(v_prod, v_nivel, (k.assinado_em at time zone 'America/Sao_Paulo')::date);
  if v_val.id is not null and v_val.direta > 0 then
    insert into public.comissoes_indicacao (contrato_id, atendimento_id, emissao_id, cliente_pessoa_id, indicador_pessoa_id, tipo, produto, nivel, valor, libera_em)
    values (k.id, p_atendimento, v_emissao, k.pessoa_id, ind1, 'direta', v_prod, v_nivel, v_val.direta, v_libera)
    on conflict (contrato_id, tipo) do nothing;
    if found then n := n + 1; end if;
  end if;

  -- indireta (o valor é o do nível de quem recebe)
  if ind2 is not null then
    v_nivel := coalesce((select a.nivel from public.associados a where a.pessoa_id = ind2), 'ouro');
    v_val := public.comissao_valor_vigente(v_prod, v_nivel, (k.assinado_em at time zone 'America/Sao_Paulo')::date);
    if v_val.id is not null and v_val.indireta > 0 then
      insert into public.comissoes_indicacao (contrato_id, atendimento_id, emissao_id, cliente_pessoa_id, indicador_pessoa_id, tipo, produto, nivel, valor, libera_em)
      values (k.id, p_atendimento, v_emissao, k.pessoa_id, ind2, 'indireta', v_prod, v_nivel, v_val.indireta, v_libera)
      on conflict (contrato_id, tipo) do nothing;
      if found then n := n + 1; end if;
    end if;
  end if;

  if n > 0 and v_emissao is not null then perform public.comissao_gestao_aplicar_no_lucro(v_emissao); end if;
  return jsonb_build_object('ok', true, 'criadas', n, 'produto', v_prod);
end $$;

-- 6.4 Lançamento manual (só administração): contrato fora dos planos, ou ajuste combinado.
create or replace function public.comissao_lancar_manual(p_contrato uuid, p_tipo text, p_indicador uuid, p_valor numeric,
  p_motivo text, p_atendimento uuid default null, p_emissao uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare k public.contratos; v_id uuid;
begin
  if not public.is_equipe() then raise exception 'Só a administração lança comissão manual.'; end if;
  if nullif(trim(coalesce(p_motivo, '')), '') is null then raise exception 'Informe o motivo.'; end if;
  select * into k from public.contratos where id = p_contrato;
  if not found or k.status <> 'assinado' then raise exception 'Contrato não encontrado ou não assinado.'; end if;
  if lower(coalesce(k.dados ->> 'cortesia', 'false')) = 'true' then raise exception 'Contrato Cortesia não gera comissão.'; end if;
  insert into public.comissoes_indicacao (contrato_id, atendimento_id, emissao_id, cliente_pessoa_id, indicador_pessoa_id, tipo, produto, valor, libera_em, motivo)
  values (k.id, p_atendimento, coalesce(p_emissao, (select e.id from public.emissoes e where e.id = p_atendimento)),
          k.pessoa_id, p_indicador, p_tipo, 'manual', p_valor,
          (k.assinado_em at time zone 'America/Sao_Paulo')::date + 30, p_motivo)
  returning id, emissao_id into v_id, p_emissao;
  if p_emissao is not null then perform public.comissao_gestao_aplicar_no_lucro(p_emissao); end if;
  return v_id;
end $$;

-- 6.5 Libera as comissões que já passaram dos 30 dias. Sem nota fiscal, ficam "aguardando nota".
--     O app chama ao abrir Contas e o painel de indicações. Pode ser chamada várias vezes.
create or replace function public.comissoes_liberar_vencidas()
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_time() then return 0; end if;
  update public.comissoes_indicacao
     set status = case when nota_arquivo is not null then 'liberada' else 'aguardando_nota' end,
         liberada_em = now()
   where status = 'provisionada' and libera_em <= (now() at time zone 'America/Sao_Paulo')::date;
  get diagnostics n = row_count;
  return n;
end $$;

-- 6.6 Cancela uma comissão (parcela não paga, cancelamento em até 7 dias, ou outro motivo). Nunca apaga.
create or replace function public.comissao_cancelar(p_id uuid, p_motivo text)
returns boolean language plpgsql security definer set search_path = public as $$
declare c public.comissoes_indicacao;
begin
  if not (public.is_equipe() or public.tem_acesso('financeiro')) then raise exception 'Sem permissão para cancelar comissão.'; end if;
  if nullif(trim(coalesce(p_motivo, '')), '') is null then raise exception 'Informe o motivo do cancelamento.'; end if;
  select * into c from public.comissoes_indicacao where id = p_id;
  if not found then raise exception 'Comissão não encontrada.'; end if;
  if c.status in ('paga', 'cancelada') then raise exception 'Comissão já está %.', c.status; end if;
  update public.comissoes_indicacao set status = 'cancelada', motivo = p_motivo, cancelada_em = now(), cancelada_por = auth.uid()
   where id = p_id;
  if c.emissao_id is not null then perform public.comissao_gestao_aplicar_no_lucro(c.emissao_id); end if;
  return true;
end $$;

-- 6.7 A venda da Gestão chega da planilha depois que a comissão nasceu: já entra com a comissão no lucro.
--     O nome começa com "emissoes_a" para rodar antes do cálculo que já existe (emissoes_calcular).
--     Só age em vendas de "Gestão de Milhas" que tenham comissão; as outras vendas passam sem mudança.
create or replace function public.emissoes_a_comissao_gestao()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_total numeric;
begin
  if coalesce(nullif(trim(new.servico_app), ''), new.servico) is distinct from 'Gestão de Milhas' then return new; end if;
  update public.comissoes_indicacao set emissao_id = new.id where atendimento_id = new.id and emissao_id is null;
  select sum(valor) into v_total from public.comissoes_indicacao where emissao_id = new.id and status <> 'cancelada';
  if v_total is not null and new.repasse_manual is null then new.repasse_manual := v_total; end if;
  return new;
end $$;

drop trigger if exists emissoes_a_comissao_gestao on public.emissoes;
create trigger emissoes_a_comissao_gestao before insert on public.emissoes
  for each row execute function public.emissoes_a_comissao_gestao();

-- Quem pode chamar as funções: só usuários logados.
revoke all on function public.comissao_valor_vigente(text, text, date) from public, anon;
revoke all on function public.comissao_gestao_aplicar_no_lucro(uuid) from public, anon;
revoke all on function public.comissao_gestao_provisionar(uuid, uuid, uuid) from public, anon;
revoke all on function public.comissao_lancar_manual(uuid, text, uuid, numeric, text, uuid, uuid) from public, anon;
revoke all on function public.comissoes_liberar_vencidas() from public, anon;
revoke all on function public.comissao_cancelar(uuid, text) from public, anon;
grant execute on function public.comissao_gestao_aplicar_no_lucro(uuid) to authenticated;
grant execute on function public.comissao_gestao_provisionar(uuid, uuid, uuid) to authenticated;
grant execute on function public.comissao_lancar_manual(uuid, text, uuid, numeric, text, uuid, uuid) to authenticated;
grant execute on function public.comissoes_liberar_vencidas() to authenticated;
grant execute on function public.comissao_cancelar(uuid, text) to authenticated;

-- Tudo acima vale junto: se algum passo falhar, nada fica gravado.
commit;

-- Conferência depois (só leitura):
-- select count(*) from public.contratos;                       -- igual ao de antes
-- select count(*), sum(lucro_liquido) from public.emissoes;     -- igual ao de antes
-- select count(*) from public.pessoas;                          -- igual ao de antes
-- select count(*) from public.contratos where plano is not null; -- 0
-- select count(*) from public.comissoes_indicacao;              -- 0
-- select produto, direta, indireta from public.comissao_valores order by 1; -- os 4 valores aprovados
