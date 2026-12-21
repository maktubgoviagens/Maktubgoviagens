// Maktub Go: função infinitepay (Supabase Edge Function).
// Link de pagamento da InfinitePay (Checkout Integrado) gerado no card da venda, com a baixa sozinha. Precisa do sql/006-link-infinitepay-vendas.sql.
// Ação do app (POST, com o login da equipe: administração ou quem tem o Comercial):
//   criar { atendimento_id, forma: 'cartao' | 'pix_cartao', valor, parcelas?, descricao? } -> { url, cobranca }
//     O link vai com o valor que entra na conta (o do Pix) e com repasse de taxas: o cliente escolhe as parcelas ao pagar.
//     Um link novo no mesmo card marca o anterior como substituído (o link antigo não é cancelado na InfinitePay).
// Aviso da InfinitePay (POST sem login, mandado para a webhook_url de cada link):
//   grava em infinitepay_avisos, confirma o pagamento no /payment_check (o aviso não tem assinatura)
//   e, com paid: true, dá a baixa pela função do banco venda_pagamento_confirmar. Responde 200; 400 quando não confere.
//   order_nsu que não começa com "venda-" (a Gestão, por exemplo) é só registrado.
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
  const ok = p.papel === 'admin' || String((p.permissoes || {}).comercial) === 'true';
  return ok ? { id: u.data.user.id } : null;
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

/* ---------- criar o link ---------- */
async function criar(eu: { id: string }, b: Obj) {
  const forma = String(b.forma || '');
  if (!['cartao', 'pix_cartao'].includes(forma)) throw new Error('O link é para Cartão ou Pix + Cartão.');
  const valor = Math.round(Number(b.valor) * 100) / 100;
  if (!(valor >= 1)) throw new Error('O valor do link precisa ser de pelo menos R$ 1,00.');
  if (valor > 500000) throw new Error('Valor acima do limite do link. Confira.');
  const parcelas = Number.isInteger(+b.parcelas) && +b.parcelas >= 1 && +b.parcelas <= 12 ? +b.parcelas : null;
  const { data: a } = await db.from('atendimentos').select('id, cliente').eq('id', b.atendimento_id).maybeSingle();
  if (!a) throw new Error('Card não encontrado. Salve o card e tente de novo.');
  const descricao = String(b.descricao || '').trim().replace(/\s+/g, ' ').slice(0, 120) || 'Viagem Maktub Go';

  const { data: c, error } = await db.from('vendas_cobrancas').insert({ atendimento_id: a.id, forma, valor, parcelas, descricao, criado_por: eu.id }).select().single();
  if (error) throw new Error('Não gravou o link: ' + error.message);

  const corpo: Obj = { handle: HANDLE, items: [{ quantity: 1, price: Math.round(valor * 100), description: descricao }], order_nsu: c.order_nsu, webhook_url: WEBHOOK };
  if (CHAVE) corpo.options = { assured_installments: 0, payment_methods_enabled: ['credit_card'], single_payment: true, require_delivery_address: false };
  let r;
  try { r = await ip('/links', corpo, true); } catch (x) { r = { ok: false, status: 0, j: { message: msg(x) } }; }
  const url = r.j?.url || r.j?.link || '';
  if (!r.ok || !/^https:\/\//.test(url)) {
    // nada é apagado: o registro fica como substituído, com a resposta para conferir
    await db.from('vendas_cobrancas').update({ status: 'substituida', link_resposta: r.j }).eq('id', c.id);
    throw new Error('Não gerou o link. ' + erroIP(r.j, r.status) + (r.status === 403 && CHAVE ? ' A chave salva no Supabase precisa ser da mesma conta da InfiniteTag ' + HANDLE + '.' : ''));
  }
  await db.from('vendas_cobrancas').update({ link_url: url, link_resposta: r.j }).eq('id', c.id);
  // o link anterior do mesmo card deixa de valer para os lembretes
  await db.from('vendas_cobrancas').update({ status: 'substituida' }).eq('atendimento_id', a.id).eq('status', 'aberta').neq('id', c.id);
  return { url, cobranca: c.id, com_chave: !!CHAVE };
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
  if (!order.startsWith('venda-')) return fim('ignorado', 'order_nsu fora das vendas', 200);
  const id = order.slice(6);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return fim('recusado', 'order_nsu inválido', 200);
  const { data: c } = await db.from('vendas_cobrancas').select('id, atendimento_id, status, transaction_nsu').eq('id', id).maybeSingle();
  if (!c) return fim('recusado', 'link não encontrado', 200);
  if (!tnsu || !slug) return fim('recusado', 'aviso sem transaction_nsu ou invoice_slug', 400);
  if (c.status === 'paga' && c.transaction_nsu === tnsu) return fim('duplicado', null, 200);

  // o aviso não tem assinatura: só vale o que a InfinitePay confirma
  let chk;
  try { chk = await ip('/payment_check', { handle: HANDLE, order_nsu: order, transaction_nsu: tnsu, slug }, false); } catch (x) { return fim('erro', 'payment_check: ' + msg(x), 400); }
  const k = chk.j || {};
  if (!chk.ok || !k.success || !k.paid) {
    await db.rpc('venda_cobranca_alerta', { p_titulo: 'Conferir: aviso de pagamento não confirmado', p_texto: 'A InfinitePay mandou um aviso de pagamento deste card, mas a confirmação não bateu. Confira em Suas vendas, no app da InfinitePay.', p_atendimento: c.atendimento_id, p_chave: 'vl-nconf:' + c.id + ':' + tnsu });
    return fim('nao_confirmado', JSON.stringify(k).slice(0, 300), 400);
  }
  const centavos = (v: unknown) => (Number(v) || 0) / 100;
  const valorPago = centavos(k.paid_amount ?? k.amount ?? corpo.paid_amount);
  const { data: r, error } = await db.rpc('venda_pagamento_confirmar', {
    p_cobranca: c.id, p_transaction_nsu: tnsu, p_invoice_slug: slug, p_valor_pago: valorPago,
    p_parcelas: Number(k.installments ?? corpo.installments) || 1, p_forma: String(k.capture_method || corpo.capture_method || 'credit_card'),
    p_recibo: /^https:\/\//.test(String(corpo.receipt_url || '')) ? corpo.receipt_url : null,
  });
  if (error) return fim('erro', 'baixa: ' + error.message, 400);
  const res = String((r as Obj)?.resultado || '');
  if (res === 'extra') {
    await db.rpc('venda_cobranca_alerta', { p_titulo: 'Conferir: link pago duas vezes', p_texto: 'O mesmo link da InfinitePay recebeu outro pagamento, de ' + valorPago.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) + '. Nada foi lançado. Confira e, se for o caso, estorne pela InfinitePay.', p_atendimento: c.atendimento_id, p_chave: 'vl-extra:' + c.id + ':' + tnsu });
  }
  return fim(res || 'confirmado', res === 'confirmado' ? String((r as Obj).situacao || '') : null, 200);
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
    if (b.acao === 'criar') return json(req, await criar(eu, b));
    return json(req, { erro: 'Ação desconhecida.' }, 400);
  } catch (x) {
    return json(req, { erro: msg(x) }, 400);
  }
});
