-- 004. Pagamento da Gestão pela InfinitePay, com baixa e boas-vindas automáticas
--
-- O que faz (só acréscimo): cria 5 tabelas novas, 2 funções novas e 3 textos novos em gestao_textos.
-- Não altera nenhuma tabela, coluna, política ou função que já existe, e não apaga nem altera nenhum registro.
-- A única escrita em tabelas antigas acontece depois, quando um pagamento é confirmado
-- (pela função gestao_pagamento_confirmar, chamada só pela Edge Function gestao-pagamento):
--   - atendimentos: preenche pagamento_ok_em, se estiver vazio, e acrescenta no fech a forma, as parcelas,
--     o total pago e a taxa (os mesmos campos que o fechamento das viagens usa no bloco "Custo da maquininha");
--   - fila_planilha: manda "Pago" para a linha da venda, se ela já estiver na planilha (igual ao botão do Matheus);
--   - tarefas_dia: cria a tarefa "Criar acesso do cliente no app" para o responsável;
--   - atendimento_anotacoes: anota no card que o pagamento foi confirmado pela InfinitePay;
--   - avisos / avisos_pessoais: pelas funções avisar() e avisar_pessoa(), que já existem.
--
-- Tabelas novas:
--   1. gestao_planos                planos da Gestão (começa com o Basic: R$ 6.000 no Pix ou 12x de R$ 600)
--   2. gestao_pagamento_config      1 linha: quem recebe a tarefa de acesso e se o WhatsApp das boas-vindas está ligado
--   3. gestao_cobrancas             cada link de pagamento gerado (order_nsu único: gestao-<id>)
--   4. gestao_cobranca_pagamentos   cada pagamento confirmado (transaction_nsu único: aviso repetido não conta duas vezes)
--   5. infinitepay_avisos           registro de todo aviso recebido da InfinitePay, com o resultado
--
-- Quem lê: só a equipe com acesso à Gestão. O cliente não vê nada disso no painel.
-- Quem grava cobranças e pagamentos: só a Edge Function (chave de serviço). Planos e configuração: os sócios.
--
-- Para voltar atrás: rode o sql/004-desfazer.sql.
-- Antes de rodar: faça o backup do banco.

begin;

-- 1. Planos ---------------------------------------------------------------------------------------------
create table if not exists public.gestao_planos (
  id            bigserial primary key,
  nome          text not null unique check (length(trim(nome)) > 0),
  valor_pix     numeric(12,2) not null check (valor_pix >= 1),
  parcelas      integer not null default 12 check (parcelas between 1 and 12),
  valor_parcela numeric(12,2) not null check (valor_parcela >= 1),
  ativo         boolean not null default true,
  atualizado_em timestamptz not null default now(),
  atualizado_por uuid
);
insert into public.gestao_planos (nome, valor_pix, parcelas, valor_parcela)
values ('Basic', 6000, 12, 600)
on conflict (nome) do nothing;

-- 2. Configuração ---------------------------------------------------------------------------------------
create table if not exists public.gestao_pagamento_config (
  id                 integer primary key default 1 check (id = 1),
  responsavel_acesso uuid,                         -- quem recebe a tarefa "Criar acesso do cliente no app"
  whatsapp_ativo     boolean not null default false, -- só liga depois de conferir o número da sessão do WAHA
  whatsapp_conferido jsonb,                        -- {numero, nome, em, por} da última conferência
  atualizado_em      timestamptz not null default now(),
  atualizado_por     uuid
);
insert into public.gestao_pagamento_config (id, responsavel_acesso)
select 1, (select e.user_id from public.equipe e where e.ativo and e.nome ilike 'matheus%' order by e.created_at limit 1)
on conflict (id) do nothing;

-- 3. Cobranças ------------------------------------------------------------------------------------------
create table if not exists public.gestao_cobrancas (
  id              uuid primary key default gen_random_uuid(),
  order_nsu       text generated always as ('gestao-' || id::text) stored unique,
  atendimento_id  uuid not null references public.atendimentos(id),
  pessoa_id       uuid,
  contrato_id     uuid,
  plano           text,
  -- pix_ou_cartao: um link só, com as taxas do parcelamento repassadas ao cliente (precisa da API Key)
  -- pix / cartao:  links separados enquanto não houver API Key
  -- recorrente_1:  1º mês do Pix recorrente (os meses seguintes ficam na Recorrência da InfinitePay)
  forma           text not null check (forma in ('pix_ou_cartao', 'pix', 'cartao', 'recorrente_1')),
  valor           numeric(12,2) not null check (valor >= 1),
  origem_valor    text check (origem_valor in ('contrato', 'card', 'plano')),
  com_repasse     boolean not null default false,
  link_url        text,
  link_resposta   jsonb,
  status          text not null default 'aberta' check (status in ('aberta', 'paga', 'cancelada')),
  criado_em       timestamptz not null default now(),
  criado_por      uuid,
  pago_em         timestamptz,
  cancelado_em    timestamptz,
  cancelado_por   uuid,
  -- {whatsapp: {status: enviado|falhou|desligado|sem_telefone, em, erro}, email: {...}}
  boas_vindas     jsonb not null default '{}'::jsonb
);
create index if not exists gestao_cobrancas_atendimento on public.gestao_cobrancas (atendimento_id);
-- no máximo um link aberto por card
create unique index if not exists gestao_cobrancas_uma_aberta on public.gestao_cobrancas (atendimento_id) where status = 'aberta';

-- 4. Pagamentos -----------------------------------------------------------------------------------------
create table if not exists public.gestao_cobranca_pagamentos (
  id               bigserial primary key,
  cobranca_id      uuid not null references public.gestao_cobrancas(id),
  transaction_nsu  text not null unique,
  invoice_slug     text,
  valor_cobrado    numeric(12,2),
  valor_pago       numeric(12,2),
  parcelas         integer,
  forma            text,          -- capture_method: pix ou credit_card
  comprovante_url  text,          -- receipt_url
  taxa_pct         numeric(6,2),  -- taxa da maquininha usada no cálculo (configuração do app ou padrão)
  juros_cliente    numeric(12,2), -- quanto o cliente pagou a mais pelo parcelamento (paid_amount - amount)
  perda_maquininha numeric(12,2), -- quanto a Maktub deixou na maquininha (estimado pela taxa)
  primeiro         boolean not null default false, -- este pagamento deu a baixa da cobrança
  recebido_em      timestamptz not null default now()
);
create index if not exists gestao_cobranca_pagamentos_cobranca on public.gestao_cobranca_pagamentos (cobranca_id);

-- 5. Avisos recebidos -----------------------------------------------------------------------------------
create table if not exists public.infinitepay_avisos (
  id              bigserial primary key,
  recebido_em     timestamptz not null default now(),
  payload         jsonb,
  order_nsu       text,
  transaction_nsu text,
  resultado       text not null default 'recebido', -- recebido, confirmado, duplicado, recusado, erro
  motivo          text,
  processado_em   timestamptz
);
create index if not exists infinitepay_avisos_tnsu on public.infinitepay_avisos (transaction_nsu);

-- RLS ---------------------------------------------------------------------------------------------------
alter table public.gestao_planos              enable row level security;
alter table public.gestao_pagamento_config    enable row level security;
alter table public.gestao_cobrancas           enable row level security;
alter table public.gestao_cobranca_pagamentos enable row level security;
alter table public.infinitepay_avisos         enable row level security;

create policy "gestao planos ler"    on public.gestao_planos for select to authenticated using (public.tem_acesso('gestao'));
create policy "gestao planos criar"  on public.gestao_planos for insert to authenticated with check (public.is_equipe());
create policy "gestao planos editar" on public.gestao_planos for update to authenticated using (public.is_equipe()) with check (public.is_equipe());

create policy "gestao pagamento config ler"    on public.gestao_pagamento_config for select to authenticated using (public.tem_acesso('gestao'));
create policy "gestao pagamento config editar" on public.gestao_pagamento_config for update to authenticated using (public.is_equipe()) with check (public.is_equipe());

create policy "gestao cobrancas ler"            on public.gestao_cobrancas           for select to authenticated using (public.tem_acesso('gestao'));
create policy "gestao cobranca pagamentos ler"  on public.gestao_cobranca_pagamentos for select to authenticated using (public.tem_acesso('gestao'));
create policy "infinitepay avisos ler"          on public.infinitepay_avisos         for select to authenticated using (public.is_equipe());
-- sem políticas de gravação nas três últimas: só a Edge Function grava, com a chave de serviço

-- Textos das boas-vindas (editáveis na Gestão > Ferramentas) ------------------------------------------
insert into public.gestao_textos (chave, texto) values
('boas_vindas_whatsapp', '{primeiro_nome}, que alegria ter você com a gente! Seu pagamento foi confirmado e a partir de agora a sua Gestão de Milhas está nas mãos da Maktub Go.

Os próximos passos são simples:

1. Você vai receber por e-mail o link para preencher os dados do contrato.
2. Antes do nosso onboard, faça o cadastro na Esfera, na Livelo, na Azul, na Smiles e na LATAM, e nos envie todos os seus cartões de banco com o limite de cada um. É com isso que montamos o seu estudo de cartões.
3. Em seguida a equipe entra em contato para marcar o onboard.

Qualquer dúvida, é só responder aqui. Seja muito bem-vindo(a)!'),
('boas_vindas_email_assunto', 'Bem-vindo(a) à Gestão de Milhas da Maktub Go'),
('boas_vindas_email', 'Olá, {primeiro_nome}!

Seu pagamento foi confirmado e ficamos muito felizes com a sua confiança. A partir de agora, cuidar dos seus pontos, cartões e viagens é com a gente.

Para começarmos bem:

1. Faça o cadastro na Esfera, na Livelo, na Azul, na Smiles e na LATAM.
2. Nos envie todos os seus cartões de banco com o limite de cada um, para o seu estudo de cartões.

Com isso em mãos, a equipe entra em contato para marcar o onboard.

Um abraço,
Equipe Maktub Go
contato@maktubgo.com.br')
on conflict (chave) do nothing;

-- Confirmação do pagamento (chamada só pela Edge Function, com a chave de serviço) ----------------------
create or replace function public.gestao_pagamento_confirmar(
  p_cobranca uuid, p_transaction_nsu text, p_invoice_slug text,
  p_valor_cobrado numeric, p_valor_pago numeric, p_parcelas integer, p_forma text, p_comprovante text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  c public.gestao_cobrancas; a public.atendimentos;
  cfg public.configuracoes; gcfg public.gestao_pagamento_config;
  taxas numeric[] := array[4.2, 6.09, 7.01, 7.91, 8.8, 9.67, 12.59, 13.42, 14.25, 15.06, 15.87, 16.66]; -- TAXAS_PADRAO do cotador.js
  cartao boolean := lower(coalesce(p_forma, '')) in ('credit_card', 'cartao');
  n int := greatest(coalesce(p_parcelas, 1), 1);
  taxa numeric := 0; liquido numeric; juros numeric; perda numeric;
  forma_txt text; nome text; cadastrado boolean; f jsonb; k int;
begin
  select * into c from public.gestao_cobrancas where id = p_cobranca for update;
  if not found then return jsonb_build_object('resultado', 'recusado', 'motivo', 'cobrança não encontrada'); end if;

  -- taxa da maquininha: a da configuração do app, se as 12 estiverem preenchidas; senão a padrão do app
  select * into cfg from public.configuracoes where id = 1;
  if cfg.taxas_cartao is not null and jsonb_typeof(cfg.taxas_cartao) = 'array' and jsonb_array_length(cfg.taxas_cartao) = 12 then
    begin
      taxas := array(select (x)::numeric from jsonb_array_elements_text(cfg.taxas_cartao) x);
    exception when others then null;
    end;
  end if;
  if cartao then taxa := taxas[least(n, 12)]; end if;
  liquido := round(coalesce(p_valor_pago, 0) * (1 - taxa / 100), 2);
  juros   := greatest(round(coalesce(p_valor_pago, 0) - coalesce(p_valor_cobrado, c.valor), 2), 0);
  perda   := greatest(round(coalesce(p_valor_cobrado, c.valor) - liquido, 2), 0);

  insert into public.gestao_cobranca_pagamentos
    (cobranca_id, transaction_nsu, invoice_slug, valor_cobrado, valor_pago, parcelas, forma, comprovante_url,
     taxa_pct, juros_cliente, perda_maquininha, primeiro)
  values (c.id, p_transaction_nsu, p_invoice_slug, coalesce(p_valor_cobrado, c.valor), p_valor_pago, n, p_forma, p_comprovante,
          taxa, juros, perda, c.status = 'aberta')
  on conflict (transaction_nsu) do nothing;
  get diagnostics k = row_count;
  if k = 0 then return jsonb_build_object('resultado', 'duplicado'); end if;

  -- link já pago ou cancelado: o pagamento fica registrado, mas não dá baixa nem manda mensagem
  if c.status <> 'aberta' then
    return jsonb_build_object('resultado', 'extra', 'status', c.status);
  end if;

  update public.gestao_cobrancas set status = 'paga', pago_em = now() where id = c.id;

  select * into a from public.atendimentos where id = c.atendimento_id for update;
  nome := coalesce(nullif(trim(a.cliente), ''), 'cliente');
  forma_txt := case when cartao then 'cartão em ' || n || 'x' else 'Pix' end;

  f := coalesce(a.fech, '{}'::jsonb) || jsonb_build_object(
         'forma', case when cartao then 'cartao' else 'pix' end,
         'parcelas', case when cartao then n else null end,
         'bruto', p_valor_pago, 'taxa_pct', taxa, 'pagamento_infinitepay', c.id);
  update public.atendimentos
     set pagamento_ok_em = coalesce(pagamento_ok_em, now()), fech = f
   where id = a.id;

  -- planilha: se a venda já foi lançada, marca como paga (mesma regra do botão do Matheus)
  if (a.fech ->> 'planilha_id') is not null and coalesce((a.fech -> 'plan_dados' ->> 'Pago')::boolean, false) is distinct from true then
    insert into public.fila_planilha (id, atendimento_id, item, dados)
    values (gen_random_uuid(), null, 0, jsonb_build_object('_acao', 'atualizar', '_alvo', a.fech ->> 'planilha_id', 'Pago', true));
    update public.atendimentos
       set fech = fech || jsonb_build_object('plan_dados', coalesce(fech -> 'plan_dados', '{}'::jsonb) || jsonb_build_object('Pago', true))
     where id = a.id;
  end if;

  -- tarefa de criar o acesso, só se o cliente ainda não está cadastrado na Gestão
  select * into gcfg from public.gestao_pagamento_config where id = 1;
  cadastrado := exists (select 1 from public.pessoas p where p.id = a.pessoa_id and p.cliente_id is not null);
  if not cadastrado and gcfg.responsavel_acesso is not null then
    insert into public.tarefas_dia (dono, titulo) values (gcfg.responsavel_acesso, 'Criar acesso do cliente no app: ' || nome);
    perform public.avisar_pessoa(gcfg.responsavel_acesso, 'milhas', 'Criar acesso do cliente no app: ' || nome,
      'A Gestão foi paga. Cadastre o cliente na Gestão pelo card.', '/admin/app/#gestao/funil/' || a.id, 'gp-acesso:' || c.id);
  end if;

  perform public.avisar('pagamento', 'Gestão paga: ' || nome || ', ' || public.brl(p_valor_pago) || ', ' || forma_txt,
    'Confirmado pela InfinitePay.', '/admin/app/#gestao/funil/' || a.id, 'gp-pago:' || c.id);

  insert into public.atendimento_anotacoes (atendimento_id, texto, autor_rotulo, origem)
  values (a.id, 'Pagamento confirmado pela InfinitePay: ' || public.brl(p_valor_pago) || ' no ' || forma_txt || '.', 'InfinitePay (automático)', 'card');

  return jsonb_build_object('resultado', 'confirmado', 'atendimento_id', a.id, 'pessoa_id', a.pessoa_id, 'cadastrado', cadastrado);
end $function$;

-- Alerta aos sócios quando um aviso não passa na conferência ou uma mensagem falha ------------------------
create or replace function public.gestao_pagamento_alerta(p_titulo text, p_texto text, p_atendimento uuid default null, p_chave text default null)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  perform public.avisar('pagamento', p_titulo, p_texto,
    case when p_atendimento is not null then '/admin/app/#gestao/funil/' || p_atendimento else '/admin/app/#gestao' end,
    coalesce(p_chave, 'gp-alerta:' || md5(coalesce(p_titulo, '') || coalesce(p_texto, '') || now()::text)));
end $function$;

revoke all on function public.gestao_pagamento_confirmar(uuid, text, text, numeric, numeric, integer, text, text) from public, anon, authenticated;
revoke all on function public.gestao_pagamento_alerta(text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.gestao_pagamento_confirmar(uuid, text, text, numeric, numeric, integer, text, text) to service_role;
grant execute on function public.gestao_pagamento_alerta(text, text, uuid, text) to service_role;

commit;
