-- 005. Portal do Afiliado: afiliados, comissões da Gestão de Milhas, metas, notas, pagamentos e avisos
--
-- O que faz, em resumo:
--   * Cria tabelas novas para o papel de afiliado (quem indica), as comissões da Gestão de Milhas
--     (direta e indireta), as liberações e pagamentos, as notas fiscais, as metas, os convites e os avisos.
--   * Acrescenta UMA coluna, vazia, numa tabela existente: solicitacoes_acesso.ref_afiliado
--     (o código do link de indicação que vem do formulário de diagnóstico).
--   * Acrescenta dois gatilhos que só LEEM tabelas existentes e só GRAVAM nas tabelas novas:
--       - em contratos: quando um contrato vira "assinado", nasce a comissão prevista;
--                       quando é cancelado em até 7 dias da assinatura, a comissão é cancelada.
--       - em atendimentos: quando o pagamento do card de Gestão é confirmado, a comissão é liberada.
--     Os dois têm proteção: se der qualquer erro, o erro vai para afiliado_erros e o contrato ou o card
--     seguem normalmente. Nunca travam o trabalho da equipe.
--   * Cria o bucket privado "afiliados" (notas fiscais e comprovantes) e as regras de acesso a ele.
--   * Cria um agendamento novo (avisos-afiliado, a cada 5 minutos) para mandar os avisos ao celular.
--
-- O que NÃO faz:
--   * Não apaga nem altera nenhum registro existente. Não há drop, delete, truncate nem update em tabela existente.
--   * Não muda nenhuma regra de acesso (RLS) de tabela existente. Não mexe em equipe, is_equipe, is_time,
--     tem_acesso, pode_area, ve_clientes nem meu_perfil. Ser afiliado não dá acesso a nada do app.
--   * Não liga as tabelas novas às existentes por chave estrangeira, para não mudar o que acontece hoje
--     quando a equipe apaga ou junta uma ficha ou um contrato.
--   * Não gera comissão para contratos que já estão assinados hoje. Eles só entram se a administração
--     aprovar um por um (função afiliado_gerar_retroativa).
--   * Não mexe em custo, imposto, comissão do vendedor, repasse em viagens, metas da equipe, DRE,
--     planilha B2C nem conferência de pagamentos.
--
-- Antes de rodar: faça o backup do banco.
--
-- Conferência antes (só leitura). Anote os números; eles devem ser os mesmos depois:
-- select count(*) from public.pessoas;              -- fichas
-- select count(*) from public.contratos;            -- contratos
-- select count(*) from public.atendimentos;         -- cards
-- select count(*) from public.solicitacoes_acesso;  -- solicitações do site
-- select count(*) from cron.job;                    -- agendamentos (depois: 1 a mais)

begin;

-- =====================================================================================
-- 1. CONFIGURAÇÃO (uma linha só)
-- =====================================================================================

-- 1.1 Guarda: a partir de que valor o contrato usa a linha "12k" da tabela de comissão,
--     quem são os sócios (que nunca geram comissão de afiliado), a versão do regulamento em vigor,
--     os 7 dias de cancelamento e os 30 dias até o pagamento.
create table if not exists public.afiliados_config (
  id                  integer primary key default 1 check (id = 1),
  faixa_12k_min       numeric not null default 12000,
  socios_pessoas      uuid[]  not null default '{}',
  regulamento_versao  text,             -- vazio até o regulamento ser publicado: ninguém ativa antes disso
  cancelamento_dias   integer not null default 7,
  dias_pagamento      integer not null default 30,
  atualizado_em       timestamptz not null default now(),
  atualizado_por      uuid
);

-- 1.2 A linha única, com as fichas da Isadora e do Matheus como sócios.
insert into public.afiliados_config (id, socios_pessoas)
values (1, array['5f4fde85-c0df-431f-8f6c-ab763f8497ce', '6768f870-cb47-4a0c-95a5-09bf5b65e1a5']::uuid[])
on conflict (id) do nothing;

-- =====================================================================================
-- 2. TABELA DE VALORES DA COMISSÃO (editável pela administração)
-- =====================================================================================

-- 2.1 Cada linha é um valor com data de início. Para mudar um valor, a administração cria uma linha nova
--     com a data de hoje. A comissão guarda o valor do dia em que nasceu: a mudança só vale para contratos novos.
--     O campo nível já aceita prata e bronze, que virão depois.
create table if not exists public.afiliado_regras (
  id             bigint generated always as identity primary key,
  nivel          text    not null default 'ouro' check (nivel in ('ouro', 'prata', 'bronze')),
  faixa          text    not null check (faixa in ('12k', '7k')),
  tipo           text    not null check (tipo in ('novo', 'renovacao')),
  direta         numeric not null check (direta >= 0),
  indireta       numeric not null check (indireta >= 0),
  vigente_desde  date    not null default current_date,
  criado_em      timestamptz not null default now(),
  criado_por     uuid default auth.uid()
);

-- 2.2 Os 4 valores decididos pelos sócios (nível Ouro).
insert into public.afiliado_regras (nivel, faixa, tipo, direta, indireta, vigente_desde)
select * from (values
  ('ouro', '12k', 'novo',      500::numeric, 200::numeric, date '2026-01-01'),
  ('ouro', '7k',  'novo',      300::numeric, 100::numeric, date '2026-01-01'),
  ('ouro', '12k', 'renovacao', 250::numeric,   0::numeric, date '2026-01-01'),
  ('ouro', '7k',  'renovacao', 150::numeric,   0::numeric, date '2026-01-01')
) v(nivel, faixa, tipo, direta, indireta, vigente_desde)
where not exists (select 1 from public.afiliado_regras);

-- =====================================================================================
-- 3. AFILIADOS E DADOS DE PAGAMENTO
-- =====================================================================================

-- 3.1 O papel de afiliado de uma ficha (pessoas). Não muda pessoas.papeis.
--     user_id: o login do portal. codigo: o código do link ?ref=. equipe_user_id: quando a pessoa é da equipe.
create table if not exists public.afiliados (
  pessoa_id              uuid primary key,
  user_id                uuid unique,
  codigo                 text not null unique default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
  nivel                  text not null default 'ouro' check (nivel in ('ouro', 'prata', 'bronze')),
  equipe_user_id         uuid,
  regulamento_versao     text,
  regulamento_aceito_em  timestamptz,
  ativado_em             timestamptz,
  criado_em              timestamptz not null default now(),
  criado_por             uuid default auth.uid()
);

-- 3.2 Dados de pagamento, num bloco separado. Só a administração e o próprio afiliado veem.
create table if not exists public.afiliado_pagamento (
  pessoa_id          uuid primary key references public.afiliados(pessoa_id),
  cpf                text,
  cnpj               text,
  pix_tipo           text check (pix_tipo in ('cpf', 'cnpj', 'email', 'telefone', 'aleatoria')),
  pix_chave          text,
  pix_declarado      boolean not null default false,   -- "a chave está no meu CPF/CNPJ" (para e-mail, telefone ou aleatória)
  pix_conferido_em   timestamptz,
  pix_conferido_por  uuid,
  atualizado_em      timestamptz not null default now()
);

-- 3.3 Histórico das trocas de Pix (nada se perde quando o afiliado muda a chave).
create table if not exists public.afiliado_pix_historico (
  id          bigint generated always as identity primary key,
  pessoa_id   uuid not null references public.afiliados(pessoa_id),
  pix_tipo    text,
  pix_chave   text,
  trocado_em  timestamptz not null default now(),
  trocado_por uuid default auth.uid()
);

-- 3.4 Convites de ativação: a equipe gera o link no app e manda pelo WhatsApp.
create table if not exists public.afiliado_convites (
  token      text primary key default replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
  pessoa_id  uuid not null references public.afiliados(pessoa_id),
  criado_em  timestamptz not null default now(),
  criado_por uuid default auth.uid(),
  expira_em  timestamptz not null default now() + interval '30 days',
  usado_em   timestamptz,
  usado_por  uuid
);

-- =====================================================================================
-- 4. COMISSÕES, NOTAS E LIBERAÇÕES
-- =====================================================================================

-- 4.1 Notas fiscais enviadas pelo afiliado (o PDF fica no bucket "afiliados").
create table if not exists public.afiliado_notas (
  id             uuid primary key default gen_random_uuid(),
  pessoa_id      uuid not null references public.afiliados(pessoa_id),
  arquivo_path   text not null,
  valor          numeric,
  numero         text,
  enviada_em     timestamptz not null default now(),
  conferida_em   timestamptz,
  conferida_por  uuid
);

-- 4.2 Uma comissão por contrato e por tipo (direta ou indireta).
--     status: prevista, liberada, aguardando_nota, paga, cancelada ou zerada. Nunca se apaga: muda o status com motivo.
create table if not exists public.afiliado_comissoes (
  id                  uuid primary key default gen_random_uuid(),
  contrato_id         uuid not null,
  cliente_pessoa_id   uuid,
  afiliado_pessoa_id  uuid not null references public.afiliados(pessoa_id),
  tipo                text not null check (tipo in ('direta', 'indireta')),
  via_pessoa_id       uuid,                 -- na indireta: o afiliado que indicou o cliente
  contrato_tipo       text not null check (contrato_tipo in ('novo', 'renovacao')),
  faixa               text not null check (faixa in ('12k', '7k')),
  nivel               text not null,
  regra_id            bigint references public.afiliado_regras(id),
  valor               numeric not null check (valor >= 0),
  valor_original      numeric,              -- preenchido só se a administração corrigir o valor
  status              text not null default 'prevista'
                      check (status in ('prevista', 'liberada', 'aguardando_nota', 'paga', 'cancelada', 'zerada')),
  motivo              text,
  origem              text not null default 'automatica' check (origem in ('automatica', 'retroativa')),
  criado_em           timestamptz not null default now(),
  criado_por          uuid default auth.uid(),
  atualizado_em       timestamptz not null default now(),
  unique (contrato_id, tipo)
);

-- 4.3 O que é pago de fato. Cartão ou Pix à vista: uma liberação de 100%. Pix parcelado: uma por parcela.
create table if not exists public.afiliado_liberacoes (
  id                uuid primary key default gen_random_uuid(),
  comissao_id       uuid not null references public.afiliado_comissoes(id),
  parcela           integer not null default 1,
  parcelas          integer not null default 1,
  valor             numeric not null check (valor >= 0),
  cliente_pagou_em  date not null,
  status            text not null default 'aguardando_nota'
                    check (status in ('aguardando_nota', 'liberada', 'paga', 'cancelada')),
  nota_id           uuid references public.afiliado_notas(id),
  data_prevista     date,
  pago_em           date,
  pago_valor        numeric,
  comprovante_path  text,
  pago_por          uuid,
  motivo            text,
  criado_em         timestamptz not null default now(),
  unique (comissao_id, parcela)
);

-- =====================================================================================
-- 5. METAS, AVISOS, PUSH E REGISTRO DE ERROS
-- =====================================================================================

-- 5.1 Meta individual por afiliado e período. nivel_alvo prepara a ligação com os níveis (sem regra automática hoje).
create table if not exists public.afiliado_metas (
  id               uuid primary key default gen_random_uuid(),
  pessoa_id        uuid not null references public.afiliados(pessoa_id),
  periodo          text not null check (periodo in ('mes', 'trimestre', 'ano')),
  inicio           date not null,
  meta_indicacoes  integer check (meta_indicacoes >= 0),
  meta_gestao      integer check (meta_gestao >= 0),
  nivel_alvo       text check (nivel_alvo in ('ouro', 'prata', 'bronze')),
  criado_em        timestamptz not null default now(),
  criado_por       uuid default auth.uid(),
  arquivado_em     timestamptz,
  unique (pessoa_id, periodo, inicio)
);

-- 5.2 Avisos do afiliado: aparecem no portal e vão para o celular (push).
create table if not exists public.afiliado_avisos (
  id          bigint generated always as identity primary key,
  pessoa_id   uuid not null references public.afiliados(pessoa_id),
  tipo        text not null,
  titulo      text not null,
  texto       text,
  link        text,
  chave       text unique,
  criado_em   timestamptz not null default now(),
  enviado_em  timestamptz,
  tentativas  integer not null default 0,
  erro        text,
  visto_em    timestamptz
);

-- 5.3 Celulares do afiliado inscritos no push (mesmo formato de cliente_push).
create table if not exists public.afiliado_push (
  endpoint   text primary key,
  pessoa_id  uuid not null references public.afiliados(pessoa_id),
  p256dh     text not null,
  auth       text not null,
  aparelho   text,
  criado_em  timestamptz not null default now()
);

-- 5.4 Se um gatilho falhar, o erro fica aqui (e o contrato ou o card seguem normalmente).
create table if not exists public.afiliado_erros (
  id         bigint generated always as identity primary key,
  criado_em  timestamptz not null default now(),
  origem     text,
  ref        text,
  erro       text
);

-- =====================================================================================
-- 6. ÚNICA COLUNA NOVA EM TABELA EXISTENTE
-- =====================================================================================

-- 6.1 O código do link de indicação (?ref=) que vem do formulário de diagnóstico. Começa vazia em todas as linhas.
alter table public.solicitacoes_acesso add column if not exists ref_afiliado text;

-- =====================================================================================
-- 7. REGRAS DE ACESSO (RLS) DAS TABELAS NOVAS
--    Administração (is_equipe) vê e grava tudo. O afiliado vê só o que é dele. Ninguém apaga (não há regra de delete).
-- =====================================================================================

alter table public.afiliados_config        enable row level security;
alter table public.afiliado_regras         enable row level security;
alter table public.afiliados               enable row level security;
alter table public.afiliado_pagamento      enable row level security;
alter table public.afiliado_pix_historico  enable row level security;
alter table public.afiliado_convites       enable row level security;
alter table public.afiliado_notas          enable row level security;
alter table public.afiliado_comissoes      enable row level security;
alter table public.afiliado_liberacoes     enable row level security;
alter table public.afiliado_metas          enable row level security;
alter table public.afiliado_avisos         enable row level security;
alter table public.afiliado_push           enable row level security;
alter table public.afiliado_erros          enable row level security;

-- 7.1 Quem é o afiliado logado (a ficha dele), ou vazio.
create or replace function public.afiliado_sou()
returns uuid language sql stable security definer set search_path to 'public' as $$
  select a.pessoa_id from public.afiliados a where a.user_id = auth.uid() and auth.uid() is not null limit 1;
$$;

-- 7.2 Configuração e tabela de valores: só a administração.
create policy afiliados_config_admin on public.afiliados_config for all to authenticated using (public.is_equipe()) with check (public.is_equipe());
create policy afiliado_regras_admin_ler on public.afiliado_regras for select to authenticated using (public.is_equipe());
create policy afiliado_regras_admin_criar on public.afiliado_regras for insert to authenticated with check (public.is_equipe());

-- 7.3 Afiliados: a administração lê, cria e edita; o afiliado lê a própria linha.
create policy afiliados_ler on public.afiliados for select to authenticated using (public.is_equipe() or user_id = auth.uid());
create policy afiliados_criar on public.afiliados for insert to authenticated with check (public.is_equipe());
create policy afiliados_editar on public.afiliados for update to authenticated using (public.is_equipe()) with check (public.is_equipe());

-- 7.4 Dados de pagamento: a administração e o próprio afiliado leem. O afiliado grava só pela função afiliado_salvar_dados.
create policy afiliado_pagamento_ler on public.afiliado_pagamento for select to authenticated using (public.is_equipe() or pessoa_id = public.afiliado_sou());
create policy afiliado_pagamento_admin_criar on public.afiliado_pagamento for insert to authenticated with check (public.is_equipe());
create policy afiliado_pagamento_admin_editar on public.afiliado_pagamento for update to authenticated using (public.is_equipe()) with check (public.is_equipe());
create policy afiliado_pix_historico_ler on public.afiliado_pix_historico for select to authenticated using (public.is_equipe() or pessoa_id = public.afiliado_sou());

-- 7.5 Convites: só a administração (o afiliado usa as funções do convite).
create policy afiliado_convites_admin on public.afiliado_convites for select to authenticated using (public.is_equipe());
create policy afiliado_convites_admin_criar on public.afiliado_convites for insert to authenticated with check (public.is_equipe());

-- 7.6 Notas, comissões, liberações, metas e avisos: leitura da administração e do próprio afiliado.
create policy afiliado_notas_ler on public.afiliado_notas for select to authenticated using (public.is_equipe() or pessoa_id = public.afiliado_sou());
create policy afiliado_notas_admin_editar on public.afiliado_notas for update to authenticated using (public.is_equipe()) with check (public.is_equipe());
create policy afiliado_comissoes_ler on public.afiliado_comissoes for select to authenticated using (public.is_equipe() or afiliado_pessoa_id = public.afiliado_sou());
create policy afiliado_liberacoes_ler on public.afiliado_liberacoes for select to authenticated using (
  public.is_equipe() or exists (select 1 from public.afiliado_comissoes c where c.id = comissao_id and c.afiliado_pessoa_id = public.afiliado_sou()));
create policy afiliado_metas_ler on public.afiliado_metas for select to authenticated using (public.is_equipe() or pessoa_id = public.afiliado_sou());
create policy afiliado_metas_admin_criar on public.afiliado_metas for insert to authenticated with check (public.is_equipe());
create policy afiliado_metas_admin_editar on public.afiliado_metas for update to authenticated using (public.is_equipe()) with check (public.is_equipe());
create policy afiliado_avisos_ler on public.afiliado_avisos for select to authenticated using (public.is_equipe() or pessoa_id = public.afiliado_sou());
create policy afiliado_push_admin on public.afiliado_push for select to authenticated using (public.is_equipe());
create policy afiliado_erros_admin on public.afiliado_erros for select to authenticated using (public.is_equipe());

-- =====================================================================================
-- 8. FUNÇÕES DE APOIO
-- =====================================================================================

-- 8.1 Primeiro nome, com a primeira letra maiúscula. É o único dado de outra pessoa que o portal mostra.
create or replace function public.afiliado_primeiro_nome(p_nome text)
returns text language sql immutable as $$
  select initcap(split_part(trim(coalesce(p_nome, '')), ' ', 1));
$$;

-- 8.2 A primeira sexta-feira DEPOIS de uma data (nunca a própria data).
create or replace function public.afiliado_sexta_apos(p_data date)
returns date language sql immutable as $$
  select p_data + (case when ((5 - extract(isodow from p_data)::int + 7) % 7) = 0 then 7
                        else ((5 - extract(isodow from p_data)::int + 7) % 7) end);
$$;

-- 8.3 Data de pagamento: a primeira sexta depois de passados 30 dias do pagamento do cliente.
--     Se a nota chegou depois dessa sexta, vai para a primeira sexta depois da chegada da nota.
--     Exemplo: cliente pagou 01/12/2026; 30 dias = 31/12/2026; data = sexta 01/01/2027.
create or replace function public.afiliado_data_pagamento(p_cliente_pagou date, p_nota_em date)
returns date language sql stable as $$
  select case
    when p_nota_em is null or p_nota_em <= public.afiliado_sexta_apos(p_cliente_pagou + c.dias_pagamento)
      then public.afiliado_sexta_apos(p_cliente_pagou + c.dias_pagamento)
    else public.afiliado_sexta_apos(p_nota_em)
  end
  from public.afiliados_config c where c.id = 1;
$$;

-- 8.4 Confere os dígitos de CPF e de CNPJ.
create or replace function public.afiliado_cpf_ok(p text)
returns boolean language plpgsql immutable as $$
declare d text := regexp_replace(coalesce(p, ''), '\D', '', 'g'); s int; r int; i int;
begin
  if length(d) <> 11 or d ~ '^(\d)\1{10}$' then return false; end if;
  s := 0; for i in 1..9 loop s := s + substr(d, i, 1)::int * (11 - i); end loop;
  r := (s * 10) % 11; if r = 10 then r := 0; end if;
  if r <> substr(d, 10, 1)::int then return false; end if;
  s := 0; for i in 1..10 loop s := s + substr(d, i, 1)::int * (12 - i); end loop;
  r := (s * 10) % 11; if r = 10 then r := 0; end if;
  return r = substr(d, 11, 1)::int;
end $$;

create or replace function public.afiliado_cnpj_ok(p text)
returns boolean language plpgsql immutable as $$
declare d text := regexp_replace(coalesce(p, ''), '\D', '', 'g');
        p1 int[] := array[5,4,3,2,9,8,7,6,5,4,3,2]; p2 int[] := array[6,5,4,3,2,9,8,7,6,5,4,3,2];
        s int; r int; i int;
begin
  if length(d) <> 14 or d ~ '^(\d)\1{13}$' then return false; end if;
  s := 0; for i in 1..12 loop s := s + substr(d, i, 1)::int * p1[i]; end loop;
  r := s % 11; r := case when r < 2 then 0 else 11 - r end;
  if r <> substr(d, 13, 1)::int then return false; end if;
  s := 0; for i in 1..13 loop s := s + substr(d, i, 1)::int * p2[i]; end loop;
  r := s % 11; r := case when r < 2 then 0 else 11 - r end;
  return r = substr(d, 14, 1)::int;
end $$;

-- 8.5 Afiliado ativo: aceitou o regulamento e tem CPF ou CNPJ e chave Pix.
create or replace function public.afiliado_ativo(p_pessoa uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1 from public.afiliados a join public.afiliado_pagamento p on p.pessoa_id = a.pessoa_id
     where a.pessoa_id = p_pessoa and a.regulamento_aceito_em is not null
       and (coalesce(p.cpf, '') <> '' or coalesce(p.cnpj, '') <> '') and coalesce(p.pix_chave, '') <> '');
$$;

-- 8.6 Cria um aviso para o afiliado (uma vez por chave).
create or replace function public.afiliado_avisar(p_pessoa uuid, p_tipo text, p_titulo text, p_texto text, p_link text, p_chave text)
returns void language sql security definer set search_path to 'public' as $$
  insert into public.afiliado_avisos (pessoa_id, tipo, titulo, texto, link, chave)
  values (p_pessoa, p_tipo, p_titulo, p_texto, coalesce(p_link, '/afiliado/'), p_chave)
  on conflict (chave) do nothing;
$$;

-- 8.7 Recalcula o status de uma comissão a partir das liberações (não mexe em zerada nem cancelada).
create or replace function public.afiliado_comissao_status(p_comissao uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare c public.afiliado_comissoes; v_pago numeric; v_novo text;
begin
  select * into c from public.afiliado_comissoes where id = p_comissao;
  if c.id is null or c.status in ('zerada', 'cancelada') then return; end if;
  select coalesce(sum(pago_valor) filter (where status = 'paga'), 0) into v_pago from public.afiliado_liberacoes where comissao_id = c.id;
  if exists (select 1 from public.afiliado_liberacoes where comissao_id = c.id and status = 'aguardando_nota') then v_novo := 'aguardando_nota';
  elsif exists (select 1 from public.afiliado_liberacoes where comissao_id = c.id and status = 'liberada') then v_novo := 'liberada';
  elsif v_pago >= c.valor - 0.009 and c.valor > 0 then v_novo := 'paga';
  elsif exists (select 1 from public.afiliado_liberacoes where comissao_id = c.id and status = 'paga') then v_novo := 'liberada';
  else v_novo := 'prevista';
  end if;
  if v_novo is distinct from c.status then
    update public.afiliado_comissoes set status = v_novo, atualizado_em = now() where id = c.id;
  end if;
end $$;

-- =====================================================================================
-- 9. NASCIMENTO, LIBERAÇÃO E CANCELAMENTO DA COMISSÃO
-- =====================================================================================

-- 9.1 Libera as comissões de um contrato quando o cliente paga.
--     Cartão, Pix com cartão ou Pix à vista: libera 100% de uma vez. Pix parcelado: espera a equipe marcar cada parcela.
create or replace function public.afiliado_liberar_contrato(p_contrato uuid, p_pagou_em date)
returns integer language plpgsql security definer set search_path to 'public' as $$
declare k public.contratos; c record; n int := 0; v_nota uuid; v_nota_em date;
begin
  select * into k from public.contratos where id = p_contrato;
  if k.id is null then return 0; end if;
  if coalesce(k.forma_pagamento, '') = 'pix' and coalesce(k.parcelas, 1) > 1 then return 0; end if;
  for c in select * from public.afiliado_comissoes where contrato_id = p_contrato and status = 'prevista' and valor > 0 loop
    insert into public.afiliado_liberacoes (comissao_id, parcela, parcelas, valor, cliente_pagou_em, status, data_prevista)
    values (c.id, 1, 1, c.valor, p_pagou_em, 'aguardando_nota', public.afiliado_data_pagamento(p_pagou_em, null))
    on conflict (comissao_id, parcela) do nothing;
    if found then
      n := n + 1;
      perform public.afiliado_comissao_status(c.id);
      perform public.afiliado_avisar(c.afiliado_pessoa_id, 'comissao_liberada', 'Comissão liberada',
        'Uma comissão de R$ ' || to_char(c.valor, 'FM999G990D00') || ' foi liberada. Envie a nota fiscal para receber.',
        '/afiliado/#extrato', 'liberada:' || c.id || ':1');
    end if;
  end loop;
  return n;
end $$;

-- 9.2 Gera as comissões de um contrato de Gestão assinado (direta e, se houver, indireta).
create or replace function public.afiliado_gerar_comissao(p_contrato uuid, p_origem text default 'automatica')
returns integer language plpgsql security definer set search_path to 'public' as $$
declare
  k public.contratos; cfg public.afiliados_config; cli public.pessoas; a1p public.pessoas;
  a1 public.afiliados; a2 public.afiliados; r public.afiliado_regras; r2 public.afiliado_regras;
  v_data date; v_tipo text; v_faixa text; v_card record; v_vendedores uuid[]; v_prev timestamptz; n int := 0;
begin
  select * into k from public.contratos where id = p_contrato;
  if k.id is null or k.status <> 'assinado' then return 0; end if;
  -- Contrato Cortesia não gera comissão.
  if lower(coalesce(k.dados ->> 'cortesia', 'false')) in ('true', '1', 'sim') then return 0; end if;
  select * into cfg from public.afiliados_config where id = 1;
  select * into cli from public.pessoas where id = k.pessoa_id;
  -- Só indicação de cliente ou de afiliado (a "Rede dos sócios" fica de fora).
  if cli.id is null or cli.origem_indicado_por is null
     or coalesce(cli.origem_canal, '') not in ('indicacao_cliente', 'indicacao_parceiro') then return 0; end if;
  -- Ninguém recebe de si mesmo; sócios não geram comissão de afiliado.
  if cli.origem_indicado_por = cli.id or cli.origem_indicado_por = any (cfg.socios_pessoas) then return 0; end if;
  select * into a1 from public.afiliados where pessoa_id = cli.origem_indicado_por;
  -- Só afiliado ativo gera comissão.
  if a1.pessoa_id is null or not public.afiliado_ativo(a1.pessoa_id) then return 0; end if;

  v_data := (coalesce(k.assinado_em, now()) at time zone 'America/Sao_Paulo')::date;
  -- Renovação (2º ano em diante): já houve contrato assinado antes para o mesmo cliente, ou há ciclo anterior
  -- registrado, ou a Gestão dele começou há mais de 300 dias (clientes de antes do contrato digital).
  v_tipo := case when exists (
      select 1 from public.contratos o
       where o.id <> k.id and o.status = 'assinado' and o.assinado_em < k.assinado_em
         and ((k.cliente_id is not null and o.cliente_id = k.cliente_id) or (k.pessoa_id is not null and o.pessoa_id = k.pessoa_id)))
    or (k.cliente_id is not null and exists (select 1 from public.gestao_ciclos g where g.cliente_id = k.cliente_id))
    or (k.cliente_id is not null and exists (select 1 from public.clientes cl where cl.id = k.cliente_id
                                               and cl.gestao_inicio is not null and cl.gestao_inicio <= v_data - 300))
    then 'renovacao' else 'novo' end;
  v_faixa := case when coalesce(k.valor_total, 0) >= cfg.faixa_12k_min then '12k' else '7k' end;

  select * into r from public.afiliado_regras
   where nivel = a1.nivel and faixa = v_faixa and tipo = v_tipo and vigente_desde <= v_data
   order by vigente_desde desc, id desc limit 1;
  if r.id is null then return 0; end if;

  -- O card deste contrato: o card de Gestão fechado desse cliente depois do contrato anterior dele (o do mesmo ciclo).
  select max(o.assinado_em) into v_prev from public.contratos o
   where o.id <> k.id and o.status in ('assinado', 'cancelado') and o.assinado_em < k.assinado_em
     and ((k.cliente_id is not null and o.cliente_id = k.cliente_id) or (k.pessoa_id is not null and o.pessoa_id = k.pessoa_id));
  -- Quem vendeu (responsável, SDR e closer desse card).
  select a.responsavel_id, a.sdr_id, a.closer_id, a.pagamento_ok_em into v_card
    from public.atendimentos a
   where a.pessoa_id = k.pessoa_id and a.produto ilike 'Gestão de Milhas%' and a.resultado = 'Fechou' and a.arquivado_em is null
     and coalesce(a.fechado_em, a.created_at) > coalesce(v_prev, '-infinity'::timestamptz)
   order by a.fechado_em desc nulls last limit 1;
  v_vendedores := array_remove(array[v_card.responsavel_id, v_card.sdr_id, v_card.closer_id], null);

  -- Direta.
  if a1.equipe_user_id is not null and a1.equipe_user_id = any (v_vendedores) then
    insert into public.afiliado_comissoes (contrato_id, cliente_pessoa_id, afiliado_pessoa_id, tipo, contrato_tipo, faixa, nivel, regra_id, valor, valor_original, status, motivo, origem)
    values (k.id, cli.id, a1.pessoa_id, 'direta', v_tipo, v_faixa, a1.nivel, r.id, 0, r.direta, 'zerada',
            'Da equipe e vendedora deste contrato: recebe só a comissão de vendedora.', p_origem)
    on conflict (contrato_id, tipo) do nothing;
  else
    insert into public.afiliado_comissoes (contrato_id, cliente_pessoa_id, afiliado_pessoa_id, tipo, contrato_tipo, faixa, nivel, regra_id, valor, origem)
    values (k.id, cli.id, a1.pessoa_id, 'direta', v_tipo, v_faixa, a1.nivel, r.id, r.direta, p_origem)
    on conflict (contrato_id, tipo) do nothing;
    if found then
      n := n + 1;
      perform public.afiliado_avisar(a1.pessoa_id, 'indicacao_fechou',
        case when v_tipo = 'renovacao' then 'Sua indicação renovou' else 'Sua indicação fechou' end,
        public.afiliado_primeiro_nome(cli.nome) || case when v_tipo = 'renovacao' then ' renovou' else ' fechou' end
          || ' a Gestão de Milhas Maktub Go.', '/afiliado/#extrato', 'fechou:' || k.id);
    end if;
  end if;

  -- Indireta: quem indicou o afiliado. Só em contrato novo e só dois níveis.
  if v_tipo = 'novo' then
    select * into a1p from public.pessoas where id = a1.pessoa_id;
    if a1p.origem_indicado_por is not null
       and coalesce(a1p.origem_canal, '') in ('indicacao_cliente', 'indicacao_parceiro')
       and a1p.origem_indicado_por <> all (cfg.socios_pessoas)
       and a1p.origem_indicado_por <> cli.id and a1p.origem_indicado_por <> a1.pessoa_id then
      select * into a2 from public.afiliados where pessoa_id = a1p.origem_indicado_por;
      if a2.pessoa_id is not null and public.afiliado_ativo(a2.pessoa_id) then
        select * into r2 from public.afiliado_regras
         where nivel = a2.nivel and faixa = v_faixa and tipo = 'novo' and vigente_desde <= v_data
         order by vigente_desde desc, id desc limit 1;
        if r2.id is not null and r2.indireta > 0 then
          if a2.equipe_user_id is not null and a2.equipe_user_id = any (v_vendedores) then
            insert into public.afiliado_comissoes (contrato_id, cliente_pessoa_id, afiliado_pessoa_id, tipo, via_pessoa_id, contrato_tipo, faixa, nivel, regra_id, valor, valor_original, status, motivo, origem)
            values (k.id, cli.id, a2.pessoa_id, 'indireta', a1.pessoa_id, v_tipo, v_faixa, a2.nivel, r2.id, 0, r2.indireta, 'zerada',
                    'Da equipe e vendedora deste contrato: recebe só a comissão de vendedora.', p_origem)
            on conflict (contrato_id, tipo) do nothing;
          else
            insert into public.afiliado_comissoes (contrato_id, cliente_pessoa_id, afiliado_pessoa_id, tipo, via_pessoa_id, contrato_tipo, faixa, nivel, regra_id, valor, origem)
            values (k.id, cli.id, a2.pessoa_id, 'indireta', a1.pessoa_id, v_tipo, v_faixa, a2.nivel, r2.id, r2.indireta, p_origem)
            on conflict (contrato_id, tipo) do nothing;
            if found then
              n := n + 1;
              perform public.afiliado_avisar(a2.pessoa_id, 'indicacao_fechou', 'Sua rede fechou',
                public.afiliado_primeiro_nome(cli.nome) || ', via ' || public.afiliado_primeiro_nome(a1p.nome) || ', fechou a Gestão de Milhas Maktub Go.',
                '/afiliado/#extrato', 'fechou:' || k.id || ':indireta');
            end if;
          end if;
        end if;
      end if;
    end if;
  end if;

  -- Se o pagamento do card deste contrato já estava confirmado, libera agora.
  if n > 0 and v_card.pagamento_ok_em is not null then
    perform public.afiliado_liberar_contrato(k.id, (v_card.pagamento_ok_em at time zone 'America/Sao_Paulo')::date);
  end if;
  return n;
end $$;

-- 9.3 Cancela as comissões de um contrato (o que já foi pago continua registrado como pago).
create or replace function public.afiliado_cancelar_contrato(p_contrato uuid, p_motivo text)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  update public.afiliado_liberacoes l set status = 'cancelada', motivo = p_motivo
   where l.status in ('aguardando_nota', 'liberada')
     and l.comissao_id in (select id from public.afiliado_comissoes where contrato_id = p_contrato);
  update public.afiliado_comissoes set status = 'cancelada', motivo = p_motivo, atualizado_em = now()
   where contrato_id = p_contrato and status not in ('paga', 'cancelada', 'zerada');
end $$;

-- 9.4 Gatilho em contratos: assinado gera; cancelado em até 7 dias cancela. Nunca trava o contrato.
create or replace function public.afiliado_contratos_gatilho()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_dias int;
begin
  begin
    if new.status = 'assinado' and old.status is distinct from 'assinado' then
      perform public.afiliado_gerar_comissao(new.id, 'automatica');
    elsif new.status = 'cancelado' and old.status = 'assinado' and new.assinado_em is not null then
      select cancelamento_dias into v_dias from public.afiliados_config where id = 1;
      if now() <= new.assinado_em + make_interval(days => coalesce(v_dias, 7)) then
        perform public.afiliado_cancelar_contrato(new.id, 'Contrato cancelado em até ' || coalesce(v_dias, 7) || ' dias da contratação.');
      end if;
    end if;
  exception when others then
    insert into public.afiliado_erros (origem, ref, erro) values ('contratos', new.id::text, sqlerrm);
  end;
  return new;
end $$;

create trigger afiliado_comissao_contrato
  after update of status on public.contratos
  for each row execute function public.afiliado_contratos_gatilho();

-- 9.5 Gatilho em atendimentos: pagamento confirmado no card de Gestão libera a comissão. Nunca trava o card.
--     O contrato do card é o primeiro contrato assinado desse cliente a partir de 7 dias antes do Fechou do card
--     (assim a renovação não é liberada pelo pagamento do ano anterior, nem o contrário).
create or replace function public.afiliado_atendimentos_gatilho()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_contrato uuid;
begin
  begin
    if new.pagamento_ok_em is not null and old.pagamento_ok_em is null
       and coalesce(new.produto, '') ilike 'Gestão de Milhas%' and new.pessoa_id is not null then
      select id into v_contrato from public.contratos
       where pessoa_id = new.pessoa_id and status = 'assinado'
         and assinado_em >= coalesce(new.fechado_em, new.created_at) - interval '7 days'
       order by assinado_em asc limit 1;
      if v_contrato is not null then
        perform public.afiliado_liberar_contrato(v_contrato, (new.pagamento_ok_em at time zone 'America/Sao_Paulo')::date);
      end if;
    end if;
  exception when others then
    insert into public.afiliado_erros (origem, ref, erro) values ('atendimentos', new.id::text, sqlerrm);
  end;
  return new;
end $$;

create trigger afiliado_comissao_pagamento
  after update of pagamento_ok_em on public.atendimentos
  for each row execute function public.afiliado_atendimentos_gatilho();

-- =====================================================================================
-- 10. FUNÇÕES DA ADMINISTRAÇÃO (app)
-- =====================================================================================

-- 10.1 Garante a linha de afiliado de uma ficha (sugere o selo Equipe quando o e-mail bate com a equipe).
create or replace function public.afiliado_garantir(p_pessoa uuid)
returns public.afiliados language plpgsql security definer set search_path to 'public' as $$
declare a public.afiliados; p public.pessoas;
begin
  if not public.is_equipe() then raise exception 'Só a administração.'; end if;
  if exists (select 1 from public.afiliados_config c where c.id = 1 and p_pessoa = any (c.socios_pessoas)) then
    raise exception 'Indicação dos sócios fica na Rede dos sócios, sem comissão.';
  end if;
  select * into p from public.pessoas where id = p_pessoa and arquivado_em is null;
  if p.id is null then raise exception 'Ficha não encontrada.'; end if;
  insert into public.afiliados (pessoa_id, equipe_user_id)
  values (p_pessoa, (select e.user_id from public.equipe e where e.ativo and lower(e.email) = p.email_norm limit 1))
  on conflict (pessoa_id) do nothing;
  select * into a from public.afiliados where pessoa_id = p_pessoa;
  return a;
end $$;

-- 10.2 Gera o link de convite (válido por 30 dias).
create or replace function public.afiliado_gerar_convite(p_pessoa uuid)
returns text language plpgsql security definer set search_path to 'public' as $$
declare t text;
begin
  perform public.afiliado_garantir(p_pessoa);
  insert into public.afiliado_convites (pessoa_id) values (p_pessoa) returning token into t;
  return t;
end $$;

-- 10.3 Comissão retroativa de um contrato já assinado (só com aprovação, um por um).
create or replace function public.afiliado_gerar_retroativa(p_contrato uuid)
returns integer language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.is_equipe() then raise exception 'Só a administração.'; end if;
  return public.afiliado_gerar_comissao(p_contrato, 'retroativa');
end $$;

-- 10.4 Pix parcelado: parcela paga libera a fração dela (a última parcela leva o arredondamento).
create or replace function public.afiliado_parcela_paga(p_contrato uuid, p_parcela integer, p_pagou_em date)
returns integer language plpgsql security definer set search_path to 'public' as $$
declare k public.contratos; c record; v numeric; n int := 0;
begin
  if not public.is_equipe() then raise exception 'Só a administração.'; end if;
  select * into k from public.contratos where id = p_contrato;
  if k.id is null or coalesce(k.parcelas, 1) < 2 then raise exception 'Contrato sem parcelas.'; end if;
  if p_parcela < 1 or p_parcela > k.parcelas then raise exception 'Parcela fora do contrato.'; end if;
  for c in select * from public.afiliado_comissoes where contrato_id = p_contrato and status not in ('cancelada', 'zerada') and valor > 0 loop
    v := case when p_parcela = k.parcelas then c.valor - round(c.valor / k.parcelas, 2) * (k.parcelas - 1)
              else round(c.valor / k.parcelas, 2) end;
    insert into public.afiliado_liberacoes (comissao_id, parcela, parcelas, valor, cliente_pagou_em, status, data_prevista)
    values (c.id, p_parcela, k.parcelas, v, p_pagou_em, 'aguardando_nota', public.afiliado_data_pagamento(p_pagou_em, null))
    on conflict (comissao_id, parcela) do nothing;
    if found then
      n := n + 1;
      perform public.afiliado_comissao_status(c.id);
      perform public.afiliado_avisar(c.afiliado_pessoa_id, 'comissao_liberada', 'Comissão liberada',
        'Uma parte de R$ ' || to_char(v, 'FM999G990D00') || ' foi liberada. Envie a nota fiscal para receber.',
        '/afiliado/#extrato', 'liberada:' || c.id || ':' || p_parcela);
    end if;
  end loop;
  return n;
end $$;

-- 10.5 Pix parcelado: parcela não paga cancela o restante (o que já foi liberado continua valendo).
create or replace function public.afiliado_parcela_nao_paga(p_contrato uuid, p_parcela integer)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.is_equipe() then raise exception 'Só a administração.'; end if;
  update public.afiliado_comissoes
     set status = 'cancelada', atualizado_em = now(),
         motivo = 'Parcela ' || p_parcela || ' não paga: o restante foi cancelado. As partes já liberadas continuam valendo.'
   where contrato_id = p_contrato and status not in ('paga', 'cancelada', 'zerada');
end $$;

-- 10.6 Marca uma liberação como paga, com o comprovante (precisa ter a nota).
create or replace function public.afiliado_marcar_paga(p_liberacao uuid, p_pago_em date, p_valor numeric, p_comprovante text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare l public.afiliado_liberacoes; c public.afiliado_comissoes;
begin
  if not public.is_equipe() then raise exception 'Só a administração.'; end if;
  select * into l from public.afiliado_liberacoes where id = p_liberacao;
  if l.id is null or l.status <> 'liberada' then raise exception 'Só dá para pagar o que está liberado e com nota.'; end if;
  select * into c from public.afiliado_comissoes where id = l.comissao_id;
  if coalesce(p_comprovante, '') = '' or p_comprovante not like c.afiliado_pessoa_id || '/%' then
    raise exception 'Anexe o comprovante.';
  end if;
  update public.afiliado_liberacoes
     set status = 'paga', pago_em = p_pago_em, pago_valor = p_valor, comprovante_path = p_comprovante, pago_por = auth.uid()
   where id = l.id;
  perform public.afiliado_comissao_status(c.id);
  perform public.afiliado_avisar(c.afiliado_pessoa_id, 'comissao_paga', 'Comissão paga',
    'Pagamos R$ ' || to_char(p_valor, 'FM999G990D00') || '. O comprovante está no seu extrato.', '/afiliado/#extrato', 'paga:' || l.id);
end $$;

-- 10.7 Corrige o valor de uma comissão ainda não paga (guarda o valor original e o motivo).
create or replace function public.afiliado_corrigir_valor(p_comissao uuid, p_valor numeric, p_motivo text)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.is_equipe() then raise exception 'Só a administração.'; end if;
  if coalesce(trim(p_motivo), '') = '' then raise exception 'Escreva o motivo.'; end if;
  update public.afiliado_comissoes
     set valor_original = coalesce(valor_original, valor), valor = p_valor, motivo = p_motivo, atualizado_em = now()
   where id = p_comissao and status = 'prevista';
  if not found then raise exception 'Só dá para corrigir comissão prevista (antes de liberar).'; end if;
end $$;

-- =====================================================================================
-- 11. FUNÇÕES DO PORTAL (o afiliado logado; cada uma só devolve o que é dele)
-- =====================================================================================

-- 11.1 Quem sou eu no portal.
create or replace function public.afiliado_eu()
returns json language sql stable security definer set search_path to 'public' as $$
  select json_build_object(
    'pessoa_id', a.pessoa_id, 'nome', public.afiliado_primeiro_nome(p.nome), 'codigo', a.codigo, 'nivel', a.nivel,
    'ativo', public.afiliado_ativo(a.pessoa_id), 'regulamento_aceito_em', a.regulamento_aceito_em,
    'regulamento_versao', (select regulamento_versao from public.afiliados_config where id = 1),
    'e_cliente', exists (select 1 from public.clientes c where c.id = auth.uid()),
    'pagamento', (select json_build_object('cpf', g.cpf, 'cnpj', g.cnpj, 'pix_tipo', g.pix_tipo, 'pix_chave', g.pix_chave, 'pix_declarado', g.pix_declarado)
                    from public.afiliado_pagamento g where g.pessoa_id = a.pessoa_id))
  from public.afiliados a join public.pessoas p on p.id = a.pessoa_id
  where a.user_id = auth.uid() and auth.uid() is not null;
$$;

-- 11.2 Atalho para o login e o painel: a pessoa logada é afiliada?
create or replace function public.sou_afiliado()
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.afiliados where user_id = auth.uid() and auth.uid() is not null);
$$;

-- 11.3 Minhas indicações: primeiro nome e etapa. Sem valores e sem contato.
create or replace function public.afiliado_indicacoes()
returns table (nome text, etapa text, desde date)
language sql stable security definer set search_path to 'public' as $$
  select public.afiliado_primeiro_nome(p.nome),
         case when p.papeis && array['cliente', 'gestao'] then 'Fechou'
              when (select a.resultado from public.atendimentos a where a.pessoa_id = p.id and a.arquivado_em is null
                     order by a.created_at desc limit 1) = 'Não fechou' then 'Não fechou'
              else 'Em conversa' end,
         coalesce(p.origem_definida_em, p.created_at)::date
    from public.pessoas p
   where p.origem_indicado_por = public.afiliado_sou() and public.afiliado_sou() is not null
     and p.arquivado_em is null and p.origem_canal in ('indicacao_cliente', 'indicacao_parceiro')
   order by 3 desc;
$$;

-- 11.4 Minha rede: quem fechou por indicação de quem eu indiquei ("Ana, via Carlos").
create or replace function public.afiliado_rede()
returns table (nome text, via text, etapa text)
language sql stable security definer set search_path to 'public' as $$
  select public.afiliado_primeiro_nome(n2.nome), public.afiliado_primeiro_nome(n1.nome),
         case when 'gestao' = any (n2.papeis) then 'Fechou a Gestão' else 'Fechou' end
    from public.pessoas n1
    join public.pessoas n2 on n2.origem_indicado_por = n1.id
   where n1.origem_indicado_por = public.afiliado_sou() and public.afiliado_sou() is not null
     and n1.arquivado_em is null and n2.arquivado_em is null
     and n1.origem_canal in ('indicacao_cliente', 'indicacao_parceiro')
     and n2.origem_canal in ('indicacao_cliente', 'indicacao_parceiro')
     and n2.papeis && array['cliente', 'gestao']
   order by 2, 1;
$$;

-- 11.5 Extrato: cada comissão com as liberações (data prevista, nota, pagamento e comprovante).
create or replace function public.afiliado_extrato()
returns json language sql stable security definer set search_path to 'public' as $$
  select coalesce(json_agg(x order by x.criado_em desc), '[]'::json) from (
    select c.id, c.tipo, c.contrato_tipo, c.valor, c.status, c.motivo, c.criado_em,
           public.afiliado_primeiro_nome(cli.nome) as cliente, public.afiliado_primeiro_nome(via.nome) as via,
           (select coalesce(json_agg(json_build_object('id', l.id, 'parcela', l.parcela, 'parcelas', l.parcelas, 'valor', l.valor,
                     'status', l.status, 'data_prevista', l.data_prevista, 'pago_em', l.pago_em, 'pago_valor', l.pago_valor,
                     'comprovante_path', l.comprovante_path, 'tem_nota', l.nota_id is not null) order by l.parcela), '[]'::json)
              from public.afiliado_liberacoes l where l.comissao_id = c.id) as liberacoes
      from public.afiliado_comissoes c
      left join public.pessoas cli on cli.id = c.cliente_pessoa_id
      left join public.pessoas via on via.id = c.via_pessoa_id
     where c.afiliado_pessoa_id = public.afiliado_sou() and public.afiliado_sou() is not null
  ) x;
$$;

-- 11.6 Resumo do Início: a receber, recebido no ano, próximo pagamento e a meta em andamento.
create or replace function public.afiliado_resumo()
returns json language plpgsql stable security definer set search_path to 'public' as $$
declare eu uuid := public.afiliado_sou(); m public.afiliado_metas; v_fim date; v_ind int; v_ges int; v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if eu is null then return null; end if;
  select * into m from public.afiliado_metas
   where pessoa_id = eu and arquivado_em is null and inicio <= v_hoje
     and v_hoje < inicio + case periodo when 'mes' then interval '1 month' when 'trimestre' then interval '3 months' else interval '1 year' end
   order by inicio desc limit 1;
  if m.id is not null then
    v_fim := (m.inicio + case m.periodo when 'mes' then interval '1 month' when 'trimestre' then interval '3 months' else interval '1 year' end)::date;
    select count(*) into v_ind from public.pessoas p
     where p.origem_indicado_por = eu and p.arquivado_em is null and p.origem_canal in ('indicacao_cliente', 'indicacao_parceiro')
       and coalesce(p.origem_definida_em, p.created_at)::date >= m.inicio and coalesce(p.origem_definida_em, p.created_at)::date < v_fim;
    select count(distinct k.id) into v_ges from public.contratos k join public.pessoas p on p.id = k.pessoa_id
     where p.origem_indicado_por = eu and k.status = 'assinado'
       and lower(coalesce(k.dados ->> 'cortesia', 'false')) not in ('true', '1', 'sim')
       and (k.assinado_em at time zone 'America/Sao_Paulo')::date >= m.inicio and (k.assinado_em at time zone 'America/Sao_Paulo')::date < v_fim;
  end if;
  return json_build_object(
    'a_receber', (select coalesce(sum(l.valor), 0) from public.afiliado_liberacoes l join public.afiliado_comissoes c on c.id = l.comissao_id
                   where c.afiliado_pessoa_id = eu and l.status in ('aguardando_nota', 'liberada')),
    -- previsto: o que ainda não foi liberado das comissões em andamento (no Pix parcelado, as parcelas que faltam)
    'previsto', (select coalesce(sum(c.valor - coalesce((select sum(l.valor) from public.afiliado_liberacoes l
                                                          where l.comissao_id = c.id and l.status <> 'cancelada'), 0)), 0)
                   from public.afiliado_comissoes c where c.afiliado_pessoa_id = eu and c.status not in ('cancelada', 'zerada')),
    'recebido_ano', (select coalesce(sum(l.pago_valor), 0) from public.afiliado_liberacoes l join public.afiliado_comissoes c on c.id = l.comissao_id
                   where c.afiliado_pessoa_id = eu and l.status = 'paga' and extract(year from l.pago_em) = extract(year from v_hoje)),
    'proximo_pagamento', (select min(l.data_prevista) from public.afiliado_liberacoes l join public.afiliado_comissoes c on c.id = l.comissao_id
                   where c.afiliado_pessoa_id = eu and l.status = 'liberada'),
    'falta_nota', (select coalesce(sum(l.valor), 0) from public.afiliado_liberacoes l join public.afiliado_comissoes c on c.id = l.comissao_id
                   where c.afiliado_pessoa_id = eu and l.status = 'aguardando_nota'),
    'meta', case when m.id is null then null else json_build_object('periodo', m.periodo, 'inicio', m.inicio, 'fim', v_fim,
                   'meta_indicacoes', m.meta_indicacoes, 'meta_gestao', m.meta_gestao, 'indicacoes', v_ind, 'gestao', v_ges) end);
end $$;

-- 11.7 Meus dados: CPF, CNPJ e Pix. A chave Pix tem que estar no mesmo CPF ou CNPJ do cadastro.
--      Troca de Pix guarda a chave antiga no histórico e avisa a equipe.
create or replace function public.afiliado_salvar_dados(p_cpf text, p_cnpj text, p_pix_tipo text, p_pix_chave text, p_declaro boolean)
returns json language plpgsql security definer set search_path to 'public' as $$
declare eu uuid := public.afiliado_sou(); v_cpf text := nullif(regexp_replace(coalesce(p_cpf, ''), '\D', '', 'g'), '');
        v_cnpj text := nullif(regexp_replace(coalesce(p_cnpj, ''), '\D', '', 'g'), ''); v_chave text := nullif(trim(coalesce(p_pix_chave, '')), '');
        antes public.afiliado_pagamento; v_nome text;
begin
  if eu is null then raise exception 'Entre no portal do afiliado.'; end if;
  if v_cpf is null and v_cnpj is null then raise exception 'Informe o CPF ou o CNPJ.'; end if;
  if v_cpf is not null and not public.afiliado_cpf_ok(v_cpf) then raise exception 'CPF inválido.'; end if;
  if v_cnpj is not null and not public.afiliado_cnpj_ok(v_cnpj) then raise exception 'CNPJ inválido.'; end if;
  if v_chave is null or p_pix_tipo is null then raise exception 'Informe a chave Pix.'; end if;
  if p_pix_tipo = 'cpf' then
    if v_cpf is null or regexp_replace(v_chave, '\D', '', 'g') <> v_cpf then raise exception 'A chave Pix de CPF tem que ser o mesmo CPF do cadastro.'; end if;
    v_chave := v_cpf;
  elsif p_pix_tipo = 'cnpj' then
    if v_cnpj is null or regexp_replace(v_chave, '\D', '', 'g') <> v_cnpj then raise exception 'A chave Pix de CNPJ tem que ser o mesmo CNPJ do cadastro.'; end if;
    v_chave := v_cnpj;
  elsif p_pix_tipo in ('email', 'telefone', 'aleatoria') then
    if not coalesce(p_declaro, false) then raise exception 'Confirme que a chave Pix está no seu CPF ou CNPJ.'; end if;
  else
    raise exception 'Tipo de chave Pix inválido.';
  end if;

  select * into antes from public.afiliado_pagamento where pessoa_id = eu;
  insert into public.afiliado_pagamento (pessoa_id, cpf, cnpj, pix_tipo, pix_chave, pix_declarado, atualizado_em)
  values (eu, v_cpf, v_cnpj, p_pix_tipo, v_chave, p_pix_tipo in ('email', 'telefone', 'aleatoria'), now())
  on conflict (pessoa_id) do update
     set cpf = excluded.cpf, cnpj = excluded.cnpj, pix_tipo = excluded.pix_tipo, pix_chave = excluded.pix_chave,
         pix_declarado = excluded.pix_declarado, atualizado_em = now(),
         pix_conferido_em = case when afiliado_pagamento.pix_chave is distinct from excluded.pix_chave then null else afiliado_pagamento.pix_conferido_em end,
         pix_conferido_por = case when afiliado_pagamento.pix_chave is distinct from excluded.pix_chave then null else afiliado_pagamento.pix_conferido_por end;

  if antes.pessoa_id is not null and antes.pix_chave is distinct from v_chave then
    insert into public.afiliado_pix_historico (pessoa_id, pix_tipo, pix_chave) values (eu, antes.pix_tipo, antes.pix_chave);
    select nome into v_nome from public.pessoas where id = eu;
    insert into public.avisos (tipo, titulo, texto, link, chave)
    values ('afiliado', 'Afiliado trocou a chave Pix', coalesce(v_nome, 'Um afiliado') || ' trocou a chave Pix. Confira antes do próximo pagamento.',
            '/admin/app/#afiliados/' || eu, 'afiliado:pix:' || eu || ':' || extract(epoch from now())::bigint)
    on conflict (chave) do nothing;
  end if;

  update public.afiliados set ativado_em = now() where pessoa_id = eu and ativado_em is null and public.afiliado_ativo(eu);
  return public.afiliado_eu();
end $$;

-- 11.8 Aceite do regulamento (só existe depois que a versão for publicada na configuração).
create or replace function public.afiliado_aceitar_regulamento(p_versao text)
returns json language plpgsql security definer set search_path to 'public' as $$
declare eu uuid := public.afiliado_sou(); v text;
begin
  if eu is null then raise exception 'Entre no portal do afiliado.'; end if;
  select regulamento_versao into v from public.afiliados_config where id = 1;
  if v is null or v <> p_versao then raise exception 'Regulamento indisponível. Fale com a equipe.'; end if;
  update public.afiliados set regulamento_versao = v, regulamento_aceito_em = now() where pessoa_id = eu;
  update public.afiliados set ativado_em = now() where pessoa_id = eu and ativado_em is null and public.afiliado_ativo(eu);
  return public.afiliado_eu();
end $$;

-- 11.9 Envio da nota fiscal: vale para tudo o que está liberado e aguardando nota. Recalcula a data de pagamento.
create or replace function public.afiliado_enviar_nota(p_path text, p_valor numeric, p_numero text)
returns json language plpgsql security definer set search_path to 'public' as $$
declare eu uuid := public.afiliado_sou(); v_nota uuid; v_hoje date := (now() at time zone 'America/Sao_Paulo')::date; c record; v_nome text;
begin
  if eu is null then raise exception 'Entre no portal do afiliado.'; end if;
  if coalesce(p_path, '') not like eu || '/notas/%' then raise exception 'Arquivo da nota inválido.'; end if;
  if not exists (select 1 from public.afiliado_liberacoes l join public.afiliado_comissoes k on k.id = l.comissao_id
                  where k.afiliado_pessoa_id = eu and l.status = 'aguardando_nota') then
    raise exception 'Não há valor liberado esperando nota.';
  end if;
  insert into public.afiliado_notas (pessoa_id, arquivo_path, valor, numero) values (eu, p_path, p_valor, nullif(trim(coalesce(p_numero, '')), ''))
  returning id into v_nota;
  for c in select l.id, l.comissao_id, l.cliente_pagou_em from public.afiliado_liberacoes l join public.afiliado_comissoes k on k.id = l.comissao_id
            where k.afiliado_pessoa_id = eu and l.status = 'aguardando_nota' loop
    update public.afiliado_liberacoes set nota_id = v_nota, status = 'liberada',
           data_prevista = public.afiliado_data_pagamento(c.cliente_pagou_em, v_hoje) where id = c.id;
    perform public.afiliado_comissao_status(c.comissao_id);
  end loop;
  select nome into v_nome from public.pessoas where id = eu;
  insert into public.avisos (tipo, titulo, texto, link, chave)
  values ('afiliado', 'Nota fiscal de afiliado', coalesce(v_nome, 'Um afiliado') || ' enviou a nota fiscal da comissão.',
          '/admin/app/#afiliados/pagamentos', 'afiliado:nota:' || v_nota)
  on conflict (chave) do nothing;
  return json_build_object('nota_id', v_nota);
end $$;

-- 11.10 Convite: ver (sem login, só o primeiro nome) e aceitar (logado).
create or replace function public.afiliado_convite_ver(p_token text)
returns json language sql stable security definer set search_path to 'public' as $$
  select json_build_object('nome', public.afiliado_primeiro_nome(p.nome),
                           'valido', c.usado_em is null and c.expira_em > now())
    from public.afiliado_convites c join public.pessoas p on p.id = c.pessoa_id
   where c.token = p_token;
$$;

create or replace function public.afiliado_aceitar_convite(p_token text)
returns json language plpgsql security definer set search_path to 'public' as $$
declare c public.afiliado_convites; a public.afiliados;
begin
  if auth.uid() is null then raise exception 'Entre com o seu e-mail primeiro.'; end if;
  select * into c from public.afiliado_convites where token = p_token for update;
  if c.token is null or c.expira_em <= now() then raise exception 'Convite inválido ou vencido. Peça um novo à equipe.'; end if;
  select * into a from public.afiliados where pessoa_id = c.pessoa_id;
  if c.usado_em is not null and c.usado_por is distinct from auth.uid() then raise exception 'Este convite já foi usado.'; end if;
  if a.user_id is not null and a.user_id <> auth.uid() then raise exception 'Este cadastro de afiliado já tem outro login.'; end if;
  if exists (select 1 from public.afiliados where user_id = auth.uid() and pessoa_id <> c.pessoa_id) then
    raise exception 'Este login já está ligado a outro cadastro de afiliado.';
  end if;
  update public.afiliados set user_id = auth.uid() where pessoa_id = c.pessoa_id;
  update public.afiliado_convites set usado_em = coalesce(usado_em, now()), usado_por = auth.uid() where token = p_token;
  return public.afiliado_eu();
end $$;

-- 11.11 Primeiro nome do afiliado pelo código do link (?ref=), para o formulário do site. Sem login.
create or replace function public.afiliado_nome_por_codigo(p_codigo text)
returns text language sql stable security definer set search_path to 'public' as $$
  select public.afiliado_primeiro_nome(p.nome) from public.afiliados a join public.pessoas p on p.id = a.pessoa_id
   where a.codigo = upper(trim(coalesce(p_codigo, ''))) limit 1;
$$;

-- 11.12 Push no celular e avisos vistos.
create or replace function public.afiliado_push_inscrever(p_endpoint text, p_p256dh text, p_auth text, p_aparelho text)
returns void language sql security definer set search_path to 'public' as $$
  insert into public.afiliado_push (endpoint, pessoa_id, p256dh, auth, aparelho)
  select p_endpoint, public.afiliado_sou(), p_p256dh, p_auth, left(p_aparelho, 300) where public.afiliado_sou() is not null
  on conflict (endpoint) do update set pessoa_id = excluded.pessoa_id, p256dh = excluded.p256dh, auth = excluded.auth, aparelho = excluded.aparelho;
$$;

create or replace function public.afiliado_push_remover(p_endpoint text)
returns void language sql security definer set search_path to 'public' as $$
  delete from public.afiliado_push where endpoint = p_endpoint and pessoa_id = public.afiliado_sou();
$$;

create or replace function public.afiliado_avisos_vistos()
returns void language sql security definer set search_path to 'public' as $$
  update public.afiliado_avisos set visto_em = now() where pessoa_id = public.afiliado_sou() and visto_em is null;
$$;

-- =====================================================================================
-- 12. ENVIO DOS AVISOS (mesmo caminho dos avisos pessoais da equipe) E META BATIDA
-- =====================================================================================

-- 12.1 Chama a função "avisos-afiliado" no Supabase com a mesma chave interna dos outros avisos.
create or replace function public.afiliado_avisos_disparar()
returns void language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare c public.avisos_config;
begin
  select * into c from public.avisos_config where id = 1;
  if c.id is null then return; end if;
  begin
    perform net.http_post(url := regexp_replace(c.funcao_url, '/avisos/?$', '/avisos-afiliado'), body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-avisos-key', c.chave), timeout_milliseconds := 10000);
  exception when others then null;  -- se falhar, a próxima rodada tenta de novo
  end;
end $$;

-- 12.2 A cada 5 minutos: avisa quem bateu a meta e dispara os avisos pendentes.
create or replace function public.afiliado_avisos_ciclo()
returns void language plpgsql security definer set search_path to 'public' as $$
declare m record; v_fim date; v_ind int; v_ges int; v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  for m in select * from public.afiliado_metas where arquivado_em is null and inicio <= v_hoje loop
    v_fim := (m.inicio + case m.periodo when 'mes' then interval '1 month' when 'trimestre' then interval '3 months' else interval '1 year' end)::date;
    continue when v_hoje >= v_fim;
    select count(*) into v_ind from public.pessoas p
     where p.origem_indicado_por = m.pessoa_id and p.arquivado_em is null and p.origem_canal in ('indicacao_cliente', 'indicacao_parceiro')
       and coalesce(p.origem_definida_em, p.created_at)::date >= m.inicio and coalesce(p.origem_definida_em, p.created_at)::date < v_fim;
    select count(distinct k.id) into v_ges from public.contratos k join public.pessoas p on p.id = k.pessoa_id
     where p.origem_indicado_por = m.pessoa_id and k.status = 'assinado'
       and lower(coalesce(k.dados ->> 'cortesia', 'false')) not in ('true', '1', 'sim')
       and (k.assinado_em at time zone 'America/Sao_Paulo')::date >= m.inicio and (k.assinado_em at time zone 'America/Sao_Paulo')::date < v_fim;
    if (m.meta_indicacoes is not null or m.meta_gestao is not null)
       and v_ind >= coalesce(m.meta_indicacoes, 0) and v_ges >= coalesce(m.meta_gestao, 0) then
      perform public.afiliado_avisar(m.pessoa_id, 'meta_batida', 'Você bateu a sua meta', 'Parabéns! Você chegou à meta do período.', '/afiliado/', 'meta:' || m.id);
    end if;
  end loop;
  if exists (select 1 from public.afiliado_avisos a where a.enviado_em is null and a.tentativas < 5
              and exists (select 1 from public.afiliado_push p where p.pessoa_id = a.pessoa_id)) then
    perform public.afiliado_avisos_disparar();
  end if;
end $$;

-- 12.3 Agendamento novo (os que já existem não mudam).
select cron.schedule('avisos-afiliado', '*/5 * * * *', 'select public.afiliado_avisos_ciclo()');

-- =====================================================================================
-- 13. QUEM PODE CHAMAR CADA FUNÇÃO
--     As funções internas ficam fechadas: só os gatilhos e as outras funções chamam.
-- =====================================================================================

revoke execute on function public.afiliado_gerar_comissao(uuid, text)   from public, anon, authenticated;
revoke execute on function public.afiliado_liberar_contrato(uuid, date) from public, anon, authenticated;
revoke execute on function public.afiliado_cancelar_contrato(uuid, text) from public, anon, authenticated;
revoke execute on function public.afiliado_comissao_status(uuid)         from public, anon, authenticated;
revoke execute on function public.afiliado_avisar(uuid, text, text, text, text, text) from public, anon, authenticated;
revoke execute on function public.afiliado_avisos_disparar()             from public, anon, authenticated;
revoke execute on function public.afiliado_avisos_ciclo()                from public, anon, authenticated;
revoke execute on function public.afiliado_contratos_gatilho()           from public, anon, authenticated;
revoke execute on function public.afiliado_atendimentos_gatilho()        from public, anon, authenticated;

-- As funções do portal e da administração exigem login (cada uma confere quem é).
revoke execute on function public.afiliado_garantir(uuid)                from public, anon;
revoke execute on function public.afiliado_gerar_convite(uuid)           from public, anon;
revoke execute on function public.afiliado_gerar_retroativa(uuid)        from public, anon;
revoke execute on function public.afiliado_parcela_paga(uuid, integer, date) from public, anon;
revoke execute on function public.afiliado_parcela_nao_paga(uuid, integer) from public, anon;
revoke execute on function public.afiliado_marcar_paga(uuid, date, numeric, text) from public, anon;
revoke execute on function public.afiliado_corrigir_valor(uuid, numeric, text) from public, anon;
revoke execute on function public.afiliado_eu()                          from public, anon;
revoke execute on function public.afiliado_indicacoes()                  from public, anon;
revoke execute on function public.afiliado_rede()                        from public, anon;
revoke execute on function public.afiliado_extrato()                     from public, anon;
revoke execute on function public.afiliado_resumo()                      from public, anon;
revoke execute on function public.afiliado_salvar_dados(text, text, text, text, boolean) from public, anon;
revoke execute on function public.afiliado_aceitar_regulamento(text)     from public, anon;
revoke execute on function public.afiliado_enviar_nota(text, numeric, text) from public, anon;
revoke execute on function public.afiliado_aceitar_convite(text)         from public, anon;
revoke execute on function public.afiliado_push_inscrever(text, text, text, text) from public, anon;
revoke execute on function public.afiliado_push_remover(text)            from public, anon;
revoke execute on function public.afiliado_avisos_vistos()               from public, anon;

grant execute on function public.afiliado_garantir(uuid), public.afiliado_gerar_convite(uuid), public.afiliado_gerar_retroativa(uuid),
  public.afiliado_parcela_paga(uuid, integer, date), public.afiliado_parcela_nao_paga(uuid, integer),
  public.afiliado_marcar_paga(uuid, date, numeric, text), public.afiliado_corrigir_valor(uuid, numeric, text),
  public.afiliado_eu(), public.sou_afiliado(), public.afiliado_indicacoes(), public.afiliado_rede(), public.afiliado_extrato(), public.afiliado_resumo(),
  public.afiliado_salvar_dados(text, text, text, text, boolean), public.afiliado_aceitar_regulamento(text),
  public.afiliado_enviar_nota(text, numeric, text), public.afiliado_aceitar_convite(text),
  public.afiliado_push_inscrever(text, text, text, text), public.afiliado_push_remover(text), public.afiliado_avisos_vistos()
  to authenticated;

-- Sem login, só estas duas (devolvem apenas um primeiro nome).
grant execute on function public.afiliado_convite_ver(text)     to anon, authenticated;
grant execute on function public.afiliado_nome_por_codigo(text) to anon, authenticated;

-- =====================================================================================
-- 14. BUCKET PRIVADO "afiliados" (notas e comprovantes)
--     Caminho: <ficha do afiliado>/notas/... (o afiliado envia) e <ficha do afiliado>/comprovantes/... (a administração envia).
-- =====================================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('afiliados', 'afiliados', false, 15728640, array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy afiliados_arq_ler on storage.objects for select to authenticated using (
  bucket_id = 'afiliados' and (public.is_equipe() or (storage.foldername(name))[1] = public.afiliado_sou()::text));
create policy afiliados_arq_nota on storage.objects for insert to authenticated with check (
  bucket_id = 'afiliados' and (storage.foldername(name))[1] = public.afiliado_sou()::text and (storage.foldername(name))[2] = 'notas');
create policy afiliados_arq_admin on storage.objects for insert to authenticated with check (
  bucket_id = 'afiliados' and public.is_equipe());

-- Os passos acima valem juntos: se qualquer um falhar, nada fica gravado.
commit;

-- Conferência depois (só leitura):
-- 1. Os mesmos números de antes (fichas, contratos, cards, solicitações):
--    select count(*) from public.pessoas; select count(*) from public.contratos;
--    select count(*) from public.atendimentos; select count(*) from public.solicitacoes_acesso;
-- 2. A tabela de valores com as 4 linhas:
--    select nivel, faixa, tipo, direta, indireta, vigente_desde from public.afiliado_regras order by faixa, tipo;
-- 3. Nenhuma comissão gerada sozinha (contratos antigos não entram):
--    select count(*) from public.afiliado_comissoes;   -- tem que dar 0
-- 4. O agendamento novo:
--    select jobname, schedule from cron.job where jobname = 'avisos-afiliado';
-- 5. A data de pagamento do exemplo (cliente pagou 01/12/2026, sem nota): tem que dar 2027-01-01:
--    select public.afiliado_data_pagamento(date '2026-12-01', null);

-- Para desfazer (só tira o que este arquivo criou; nada que já existia é tocado):
-- begin;
-- select cron.unschedule('avisos-afiliado');
-- drop trigger if exists afiliado_comissao_contrato on public.contratos;
-- drop trigger if exists afiliado_comissao_pagamento on public.atendimentos;
-- drop policy if exists afiliados_arq_ler on storage.objects;
-- drop policy if exists afiliados_arq_nota on storage.objects;
-- drop policy if exists afiliados_arq_admin on storage.objects;
-- drop table if exists public.afiliado_liberacoes, public.afiliado_comissoes, public.afiliado_notas, public.afiliado_metas,
--   public.afiliado_avisos, public.afiliado_push, public.afiliado_convites, public.afiliado_pix_historico,
--   public.afiliado_pagamento, public.afiliados, public.afiliado_regras, public.afiliados_config, public.afiliado_erros cascade;
-- (as funções afiliado_* podem ficar; sem as tabelas elas não fazem nada)
-- A coluna solicitacoes_acesso.ref_afiliado pode ficar: ela não atrapalha nada.
-- O bucket "afiliados" só pode ser removido vazio, pelo painel do Supabase.
-- commit;
