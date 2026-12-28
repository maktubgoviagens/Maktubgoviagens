// Maktub Go: função infinitepay (Supabase Edge Function).
// Link de pagamento da InfinitePay (Checkout Integrado) gerado no card da venda, com a baixa sozinha. Precisa do sql/006-link-infinitepay-vendas.sql.
// Ação do app (POST, com o login da equipe: administração ou quem tem o Comercial):
//   criar { atendimento_id, forma: 'cartao' | 'pix_cartao', valor, parcelas?, descricao? } -> { url, cobranca }
//     O link vai com o valor que entra na conta (o do Pix) e com repasse de taxas: o cliente escolhe as parcelas ao pagar.
//     Um link novo no mesmo card marca o anterior como substituído (o link antigo não é cancelado na InfinitePay).
//     Venda em vários cartões (sql/009): valores: [v1, ..., v5] gera um link por cartão, do mesmo grupo -> { url, cobranca, links: [{ url, cobranca, valor }] }.
//     Também pode ser chamada de Contas a receber (cobrança tipo Venda), por quem tem o Comercial ou o Financeiro.
// Ações de Contas a receber. Precisa do sql/007-cobrancas-avulsas.sql. Criar: administração, Comercial ou Financeiro
// (também no botão "Gerar link de pagamento" do Hoje). Cancelar: administração ou Financeiro.
//   avulsa_criar { tipo: 'servico' | 'outro' (reembolso e indicacao ficaram só para o que já existe), valores?: [v1..v5] (um link e uma cobrança por cartão), descricao, valor, pessoa_id?, atendimento_id?, entra_resultado } -> { url, cobranca }
//     Com atendimento_id (sql/008): a cobrança fica ligada ao card, que recebe a anotação do link e do pagamento.
//   avulsa_cancelar { id } -> marca como cancelada no app (o link não é cancelado na InfinitePay)
// Aviso da InfinitePay (POST sem login, mandado para a webhook_url de cada link):
//   grava em infinitepay_avisos, confirma o pagamento no /payment_check (o aviso não tem assinatura)
//   e, com paid: true, dá a baixa pela função do banco venda_pagamento_confirmar. Responde 200; 400 quando não confere.
//   venda-<id>: card da venda (venda_pagamento_confirmar); avulsa-<id>: Contas a receber (cobranca_avulsa_confirmar).
//   Outro order_nsu (a Gestão, por exemplo) é só registrado.
// Segredos: INFINITEPAY_API_KEY (opcional; com ela o link sai só com cartão, para um pagamento e com repasse em todas as parcelas)
//           INFINITEPAY_HANDLE (opcional; padrão maktub-go-viagens, a InfiniteTag sem o $).
// "Verify JWT" DESLIGADO: a InfinitePay não manda login. O próprio código confere o login da equipe ao criar.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

const API = 'https://api.checkout.infinitepay.io';
const URL_SB = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const CHAVE = (Deno.env.get('INFINITEPAY_API_KEY') || '').trim();
const HANDLE = (Deno.env.get('INFINITEPAY_HANDLE') || 'maktub-go-viagens').trim().replace(/^\$/, '');
const WEBHOOK = URL_SB.replace(/\/$/, '') + '/functions/v1/infinitepay';
const ORIGENS = ['https://www.maktubgo.com.br', 'https://maktubgo.com.br'];

// deno-lint-ignore no-explicit-any
type Obj = Record<string, any>;
const cors = (req: Request) => {
  const o = req.headers.get('origin') || '';
  return { 'Access-Control-Allow-Origin': ORIGENS.includes(o) ? o : ORIGENS[0], 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Vary': 'Origin' };
};
const json = (req: Request, body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } });
const db = createClient(URL_SB, SERVICE, { auth: { persistSession: false } });
const msg = (x: unknown) => String((x as Error)?.message || x);

// administração ou quem tem acesso ao Comercial
async function quem(req: Request) {
  const auth = req.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const sb = createClient(URL_SB, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const [u, q] = await Promise.all([sb.auth.getUser(auth.slice(7)), sb.rpc('meu_perfil')]);
  const p = Array.isArray(q.data) ? q.data[0] : q.data;
  if (!u.data?.user || !p) return null;
  const tem = (k: string) => p.papel === 'admin' || String((p.permissoes || {})[k]) === 'true';
  return tem('comercial') || tem('financeiro') ? { id: u.data.user.id, comercial: tem('comercial'), financeiro: tem('financeiro') } : null;
}

async function ip(caminho: string, corpo: Obj, comChave: boolean) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (comChave && CHAVE) headers['X-Api-Key'] = CHAVE;
  const r = await fetch(API + caminho, { method: 'POST', headers, body: JSON.stringify(corpo), signal: AbortSignal.timeout(20000) });
  const t = await r.text();
  let j: Obj = {}; try { j = JSON.parse(t); } catch (_) { j = { texto: t.slice(0, 500) }; }
  return { ok: r.ok, status: r.status, j };
}
const erroIP = (j: Obj, status: number) => {
  const m = j?.message || j?.error || j?.errors || j?.texto || '';
  return 'InfinitePay: ' + (typeof m === 'string' ? m : JSON.stringify(m)).slice(0, 300) + (status ? ` (${status})` : '');
};

// pede o link à InfinitePay: valor em reais, com repasse de taxas
async function gerarLink(valor: number, descricao: string, order_nsu: string) {
  const corpo: Obj = { handle: HANDLE, items: [{ quantity: 1, price: Math.round(valor * 100), description: descricao }], order_nsu, webhook_url: WEBHOOK };
  if (CHAVE) corpo.options = { assured_installments: 0, payment_methods_enabled: ['credit_card'], single_payment: true, require_delivery_address: false };
  let r;
  try { r = await ip('/links', corpo, true); } catch (x) { r = { ok: false, status: 0, j: { message: msg(x) } }; }
  const url = r.j?.url || r.j?.link || '';
  const erro = !r.ok || !/^https:\/\//.test(url) ? 'Não gerou o link. ' + erroIP(r.j, r.status) + (r.status === 403 && CHAVE ? ' A chave salva no Supabase precisa ser da mesma conta da InfiniteTag ' + HANDLE + '.' : '') : '';
  return { url, erro, resposta: r.j };
}

/* ---------- criar o link do card ---------- */
async function criar(eu: { id: string }, b: Obj) {
  // (o acesso ao Comercial ou ao Financeiro é conferido antes)
  const forma = String(b.forma || '');
  if (!['cartao', 'pix_cartao'].includes(forma)) throw new Error('O link é para Cartão ou Pix + Cartão.');
  const r2 = (v: unknown) => Math.round(Number(v) * 100) / 100;
  // um link, ou um link por cartão (2 a 5), do mesmo grupo, quando o cliente divide a venda
  const valores = Array.isArray(b.valores) ? b.valores.map(r2) : [r2(b.valor)];
  if (valores.length < 1 || valores.length > 5) throw new Error('A venda vai em 1 a 5 cartões.');
  if (valores.some(v => !(v >= 1))) throw new Error('O valor de cada link precisa ser de pelo menos R$ 1,00.');
  if (valores.reduce((t, v) => t + v, 0) > 500000) throw new Error('Valor acima do limite do link. Confira.');
  const parcelas = Number.isInteger(+b.parcelas) && +b.parcelas >= 1 && +b.parcelas <= 12 ? +b.parcelas : null;
  const { data: a } = await db.from('atendimentos').select('id, cliente').eq('id', b.atendimento_id).maybeSingle();
  if (!a) throw new Error('Card não encontrado. Salve o card e tente de novo.');
  const descricao = String(b.descricao || '').trim().replace(/\s+/g, ' ').slice(0, 120) || 'Viagem Maktub Go';
  const grupo = valores.length > 1 ? crypto.randomUUID() : null;

  const links: { url: string; cobranca: string; valor: number }[] = [];
  for (let i = 0; i < valores.length; i++) {
    const valor = valores[i], desc = grupo ? descricao + ' (cartão ' + (i + 1) + ' de ' + valores.length + ')' : descricao;
    const { data: c, error } = await db.from('vendas_cobrancas').insert({ atendimento_id: a.id, forma, valor, parcelas, descricao: desc, criado_por: eu.id, ...(grupo ? { grupo } : {}) }).select().single();
    if (error) throw new Error('Não gravou o link: ' + error.message);
    const { url, erro, resposta } = await gerarLink(valor, desc, c.order_nsu);
    if (erro) {
      // nada é apagado: o registro fica como substituído, com a resposta para conferir (e o outro link do grupo também)
      await db.from('vendas_cobrancas').update({ status: 'substituida', link_resposta: resposta }).eq('id', c.id);
      if (links.length) await db.from('vendas_cobrancas').update({ status: 'substituida' }).in('id', links.map(l => l.cobranca));
      throw new Error(erro);
    }
    await db.from('vendas_cobrancas').update({ link_url: url, link_resposta: resposta }).eq('id', c.id);
    links.push({ url, cobranca: c.id, valor });
  }
  // os links anteriores do mesmo card deixam de valer para os lembretes (se forem pagos, o pagamento entra igual)
  await db.from('vendas_cobrancas').update({ status: 'substituida' }).eq('atendimento_id', a.id).eq('status', 'aberta').not('id', 'in', '(' + links.map(l => l.cobranca).join(',') + ')');
  if (b.origem === 'contas') {
    await db.from('atendimento_anotacoes').insert({ atendimento_id: a.id, texto: (grupo ? links.length + ' links da InfinitePay gerados' : 'Link da InfinitePay gerado') + ' em Contas a receber: ' + links.map(l => l.valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })).join(' + ') + '. Quando o cliente pagar, entra aqui sozinho.', autor_id: eu.id, autor_rotulo: 'InfinitePay', origem: 'card' });
  }
  return { url: links[0].url, cobranca: links[0].cobranca, links, com_chave: !!CHAVE };
}

/* ---------- cobrança de Contas a receber (sem card) ---------- */
const TIPOS = ['servico', 'outro']; // venda vai pelo criar (no card); reembolso e indicação saíram da lista
async function avulsaCriar(eu: { id: string }, b: Obj) {
  const tipo = String(b.tipo || '');
  if (!TIPOS.includes(tipo)) throw new Error('Escolha o tipo da cobrança.');
  const descricao = String(b.descricao || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  if (descricao.length < 3) throw new Error('Escreva a descrição da cobrança.');
  // um link, ou um link por cartão (2 a 5): cada cartão vira uma cobrança, que dá baixa sozinha
  const r2 = (v: unknown) => Math.round(Number(v) * 100) / 100;
  const valores = Array.isArray(b.valores) ? b.valores.map(r2) : [r2(b.valor)];
  if (valores.length < 1 || valores.length > 5) throw new Error('A cobrança vai em 1 a 5 cartões.');
  if (valores.some(v => !(v >= 1))) throw new Error('O valor de cada link precisa ser de pelo menos R$ 1,00.');
  const total = r2(valores.reduce((t, v) => t + v, 0));
  if (total > 500000) throw new Error('Valor acima do limite do link. Confira.');
  const pessoa_id = /^[0-9a-f-]{36}$/i.test(String(b.pessoa_id || '')) ? b.pessoa_id : null;
  const entra_resultado = tipo === 'reembolso' ? false : !!b.entra_resultado;
  let atendimento_id: string | null = null;
  if (b.atendimento_id) {
    const { data: a } = await db.from('atendimentos').select('id').eq('id', b.atendimento_id).maybeSingle();
    if (!a) throw new Error('Card não encontrado. Escolha o card da lista ou deixe em branco.');
    atendimento_id = a.id;
  }
  const links: { url: string; cobranca: string; valor: number }[] = [];
  const cancelar = async (ids: string[], resposta?: unknown) => {
    if (ids.length) await db.from('cobrancas_avulsas').update({ status: 'cancelada', cancelado_em: new Date().toISOString(), ...(resposta ? { link_resposta: resposta } : {}) }).in('id', ids);
  };
  for (let i = 0; i < valores.length; i++) {
    const valor = valores[i], desc = valores.length > 1 ? descricao + ' (cartão ' + (i + 1) + ' de ' + valores.length + ')' : descricao;
    const { data: c, error } = await db.from('cobrancas_avulsas').insert({ tipo, descricao: desc, valor, pessoa_id, entra_resultado, criado_por: eu.id, ...(atendimento_id ? { atendimento_id } : {}) }).select().single();
    if (error) {
      await cancelar(links.map(l => l.cobranca));
      throw new Error(/cobrancas_avulsas/.test(error.message) ? 'Rode o sql/007-cobrancas-avulsas.sql no Supabase.' : 'Não gravou a cobrança: ' + error.message);
    }
    const { url, erro, resposta } = await gerarLink(valor, 'Maktub Go: ' + desc, c.order_nsu);
    if (erro) {
      // nada é apagado: esta e as outras cobranças do mesmo pedido ficam canceladas
      await cancelar([c.id], resposta); await cancelar(links.map(l => l.cobranca));
      throw new Error(erro);
    }
    await db.from('cobrancas_avulsas').update({ link_url: url, link_resposta: resposta }).eq('id', c.id);
    links.push({ url, cobranca: c.id, valor });
  }
  if (atendimento_id) {
    const tipoTxt = ({ reembolso: 'Reembolso', indicacao: 'Comissão de indicação', servico: 'Serviço avulso' } as Obj)[tipo] || 'Cobrança avulsa';
    const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    await db.from('atendimento_anotacoes').insert({ atendimento_id, texto: (links.length > 1 ? links.length + ' links de cobrança gerados' : 'Link de cobrança gerado') + ' em Contas a receber (' + tipoTxt + '): ' + descricao + ', ' + (links.length > 1 ? links.map(l => brl(l.valor)).join(' + ') : brl(total)) + '. Não muda o valor da venda.', autor_id: eu.id, autor_rotulo: 'InfinitePay', origem: 'card' });
  }
  return { url: links[0].url, cobranca: links[0].cobranca, links, com_chave: !!CHAVE };
}
async function avulsaCancelar(eu: { id: string }, b: Obj) {
  const { data: c } = await db.from('cobrancas_avulsas').select('id, status').eq('id', b.id).maybeSingle();
  if (!c) throw new Error('Cobrança não encontrada.');
  if (c.status !== 'aberta') throw new Error(c.status === 'paga' ? 'Esta cobrança já foi paga.' : 'Esta cobrança já está cancelada.');
  await db.from('cobrancas_avulsas').update({ status: 'cancelada', cancelado_em: new Date().toISOString(), cancelado_por: eu.id }).eq('id', c.id).eq('status', 'aberta');
  return { ok: true };
}

/* ---------- aviso da InfinitePay ---------- */
async function aviso(req: Request) {
  const corpo: Obj = await req.json().catch(() => ({}));
  const order = String(corpo.order_nsu || ''), tnsu = String(corpo.transaction_nsu || ''), slug = String(corpo.invoice_slug || corpo.slug || '');
  const { data: reg } = await db.from('infinitepay_avisos').insert({ payload: corpo, order_nsu: order || null, transaction_nsu: tnsu || null }).select('id').single();
  const fim = async (resultado: string, motivo: string | null, status: number) => {
    if (reg) await db.from('infinitepay_avisos').update({ resultado, motivo, processado_em: new Date().toISOString() }).eq('id', reg.id);
    return new Response(JSON.stringify({ ok: status < 300, resultado }), { status, headers: { 'Content-Type': 'application/json' } });
  };
  const avulsa = order.startsWith('avulsa-');
  if (!order.startsWith('venda-') && !avulsa) return fim('ignorado', 'order_nsu fora das vendas e de Contas a receber', 200);
  const id = order.slice(avulsa ? 7 : 6);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return fim('recusado', 'order_nsu inválido', 200);
  const { data: c } = avulsa
    ? await db.from('cobrancas_avulsas').select('id, status, transaction_nsu').eq('id', id).maybeSingle()
    : await db.from('vendas_cobrancas').select('id, atendimento_id, status, transaction_nsu').eq('id', id).maybeSingle();
  if (!c) return fim('recusado', 'link não encontrado', 200);
  if (!tnsu || !slug) return fim('recusado', 'aviso sem transaction_nsu ou invoice_slug', 400);
  if (c.status === 'paga' && c.transaction_nsu === tnsu) return fim('duplicado', null, 200);

  // o aviso não tem assinatura: só vale o que a InfinitePay confirma
  let chk;
  try { chk = await ip('/payment_check', { handle: HANDLE, order_nsu: order, transaction_nsu: tnsu, slug }, false); } catch (x) { return fim('erro', 'payment_check: ' + msg(x), 400); }
  const k = chk.j || {};
  if (!chk.ok || !k.success || !k.paid) {
    await db.rpc('venda_cobranca_alerta', { p_titulo: 'Conferir: aviso de pagamento não confirmado', p_texto: 'A InfinitePay mandou um aviso de pagamento deste card, mas a confirmação não bateu. Confira em Suas vendas, no app da InfinitePay.', p_atendimento: c.atendimento_id || null, p_chave: 'vl-nconf:' + c.id + ':' + tnsu });
    return fim('nao_confirmado', JSON.stringify(k).slice(0, 300), 400);
  }
  const centavos = (v: unknown) => (Number(v) || 0) / 100;
  const valorPago = centavos(k.paid_amount ?? k.amount ?? corpo.paid_amount);
  const { data: r, error } = await db.rpc(avulsa ? 'cobranca_avulsa_confirmar' : 'venda_pagamento_confirmar', {
    p_cobranca: c.id, p_transaction_nsu: tnsu, p_invoice_slug: slug, p_valor_pago: valorPago,
    p_parcelas: Number(k.installments ?? corpo.installments) || 1, p_forma: String(k.capture_method || corpo.capture_method || 'credit_card'),
    p_recibo: /^https:\/\//.test(String(corpo.receipt_url || '')) ? corpo.receipt_url : null,
  });
  if (error) return fim('erro', 'baixa: ' + error.message, 400);
  const res = String((r as Obj)?.resultado || '');
  if (res === 'extra') {
    await db.rpc('venda_cobranca_alerta', { p_titulo: 'Conferir: link pago duas vezes', p_texto: 'O mesmo link da InfinitePay recebeu outro pagamento, de ' + valorPago.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) + '. Nada foi lançado. Confira e, se for o caso, estorne pela InfinitePay.', p_atendimento: c.atendimento_id || null, p_chave: 'vl-extra:' + c.id + ':' + tnsu });
  }
  return fim(res || 'confirmado', res === 'confirmado' ? String((r as Obj).situacao || (avulsa ? 'avulsa' : '')) : null, 200);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(req) });
  if (req.method !== 'POST') return new Response('ok', { status: 200 });
  try {
    // o app manda o login; a InfinitePay não manda nada
    if (!req.headers.get('Authorization')) return await aviso(req);
    const eu = await quem(req);
    if (!eu) return json(req, { erro: 'Sem acesso para gerar link de pagamento.' }, 403);
    const b: Obj = await req.json().catch(() => ({}));
    if (b.acao === 'criar') return eu.comercial || eu.financeiro ? json(req, await criar(eu, b)) : json(req, { erro: 'Sem acesso ao Comercial.' }, 403);
    // link avulso (remarcação, serviço, outro): quem tem o Comercial também gera, para cobrar o cliente sem esperar os sócios
    if (b.acao === 'avulsa_criar') return eu.comercial || eu.financeiro ? json(req, await avulsaCriar(eu, b)) : json(req, { erro: 'Sem acesso ao Comercial.' }, 403);
    if (b.acao === 'avulsa_cancelar') {
      if (!eu.financeiro) return json(req, { erro: 'Sem acesso ao Financeiro.' }, 403);
      return json(req, await avulsaCancelar(eu, b));
    }
    return json(req, { erro: 'Ação desconhecida.' }, 400);
  } catch (x) {
    return json(req, { erro: msg(x) }, 400);
  }
});
