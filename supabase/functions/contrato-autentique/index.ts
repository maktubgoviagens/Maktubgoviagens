// Maktub Go: função contrato-autentique (Supabase Edge Function).
// Envia o contrato gerado no app para assinatura no Autentique e traz o PDF assinado de volta.
// Ações:
//   POST { acao: 'enviar', contrato_id }  -> cria o documento no Autentique e devolve o link de assinatura
//   POST { acao: 'status', contrato_id }  -> consulta o Autentique e, se assinado, guarda o PDF assinado
//   POST ?webhook=1 (chamado pelo Autentique) -> confere a assinatura do aviso e sincroniza o contrato
// Segredos (Edge Functions > Secrets):
//   AUTENTIQUE_TOKEN           token da API do Autentique (obrigatório)
//   MAKTUB_ASSINANTE_EMAIL     e-mail de quem assina pela Maktub (obrigatório)
//   AUTENTIQUE_WEBHOOK_SECRET  segredo do webhook do Autentique (opcional, só para o aviso automático)
// Esta função deve ficar com "Verify JWT" desligado, porque o Autentique chama o webhook sem login.
// Por isso ela mesma confere o login da equipe nas ações do app.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

const API = 'https://api.autentique.com.br/v2/graphql';
const URL_SB = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const TOKEN = Deno.env.get('AUTENTIQUE_TOKEN') || '';
const ASSINANTE = (Deno.env.get('MAKTUB_ASSINANTE_EMAIL') || '').trim();
const SEGREDO = Deno.env.get('AUTENTIQUE_WEBHOOK_SECRET') || '';
const ORIGENS = ['https://www.maktubgo.com.br', 'https://maktubgo.com.br'];

const cors = (req: Request) => {
  const o = req.headers.get('origin') || '';
  return { 'Access-Control-Allow-Origin': ORIGENS.includes(o) ? o : ORIGENS[0], 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Vary': 'Origin' };
};
const json = (req: Request, body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } });
const admin = () => createClient(URL_SB, SERVICE, { auth: { persistSession: false } });

async function gql(query: string, variables: Record<string, unknown> = {}) {
  const r = await fetch(API, { method: 'POST', headers: { 'Authorization': `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.errors) throw new Error('Autentique: ' + ((j.errors && j.errors.map((e: { message: string }) => e.message).join('; ')) || r.status));
  return j.data;
}

// quem chama pelo app precisa ser administrador ou ter a permissão da Gestão
async function equipe(req: Request) {
  const auth = req.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return false;
  const sb = createClient(URL_SB, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data, error } = await sb.rpc('meu_perfil');
  if (error || !data) return false;
  const p = Array.isArray(data) ? data[0] : data;
  const perm = (p && p.permissoes) || {};
  return p && (p.papel === 'admin' || perm.gestao === true || perm.gestao === 'true');
}

async function enviar(contratoId: string) {
  const db = admin();
  const { data: k, error } = await db.from('contratos').select('*').eq('id', contratoId).single();
  if (error || !k) throw new Error('Contrato não encontrado.');
  if (k.status !== 'gerado') throw new Error('Este contrato já foi enviado ou não está mais ativo.');
  if (!k.arquivo_original) throw new Error('O PDF do contrato não foi encontrado.');
  if (!ASSINANTE) throw new Error('Falta configurar MAKTUB_ASSINANTE_EMAIL no Supabase.');
  const { data: p } = await db.from('pessoas').select('nome,email,celular').eq('id', k.pessoa_id).single();
  if (!p) throw new Error('Ficha do cliente não encontrada.');
  const arq = await db.storage.from('contratos').download(k.arquivo_original);
  if (arq.error || !arq.data) throw new Error('Não leu o PDF guardado.');

  const seguranca = k.pedir_selfie ? [{ type: 'LIVE' }] : [];
  // cliente: por e-mail quando houver; o link curto também volta para mandar pelo WhatsApp da Maktub
  const cliente: Record<string, unknown> = p.email ? { email: p.email, action: 'SIGN' } : { name: p.nome, action: 'SIGN' };
  if (seguranca.length) cliente.security_verifications = seguranca;
  const maktub: Record<string, unknown> = { email: ASSINANTE, action: 'SIGN' };
  // onde cada um assina: página de assinaturas e rubrica do membro no rodapé (posições gravadas pelo app ao gerar o PDF)
  const lay = k.dados && k.dados._assinaturas;
  if (lay && Array.isArray(lay.membro) && Array.isArray(lay.maktub)) {
    const pos = (L: Array<Record<string, unknown>>) => L.map(q => ({ x: String(q.x), y: String(q.y), z: Number(q.z), element: String(q.element) }));
    cliente.positions = pos(lay.membro);
    maktub.positions = pos(lay.maktub);
  }
  const signers = [cliente, maktub];
  const document = { name: `Contrato Gestão de Milhas - ${p.nome}`, refusable: true, locale: { country: 'BR', language: 'pt-BR', timezone: 'America/Sao_Paulo', date_format: 'DD_MM_YYYY' }, configs: { notification_finished: true } };
  const query = 'mutation($document: DocumentInput!, $signers: [SignerInput!]!, $file: Upload!) { createDocument(document: $document, signers: $signers, file: $file) { id signatures { public_id name email link { short_link } } } }';
  const fd = new FormData();
  fd.append('operations', JSON.stringify({ query, variables: { document, signers, file: null } }));
  fd.append('map', JSON.stringify({ file: ['variables.file'] }));
  fd.append('file', new File([await arq.data.arrayBuffer()], 'contrato.pdf', { type: 'application/pdf' }));
  const r = await fetch(API, { method: 'POST', headers: { 'Authorization': `Bearer ${TOKEN}` }, body: fd });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.errors) throw new Error('Autentique: ' + ((j.errors && j.errors.map((e: { message: string }) => e.message).join('; ')) || r.status));
  const doc = j.data.createDocument;
  const sig = (doc.signatures || []).find((s: { email?: string; name?: string }) => (p.email && s.email === p.email) || (!p.email && s.name === p.nome)) || doc.signatures[0];
  let link = sig && sig.link && sig.link.short_link;
  if (!link && sig) { const d = await gql(`mutation { createLinkToSignature(public_id: ${JSON.stringify(String(sig.public_id))}) { short_link } }`).catch(() => null); link = d && d.createLinkToSignature && d.createLinkToSignature.short_link; }
  const up = { status: 'enviado', enviado_em: new Date().toISOString(), autentique_id: doc.id, autentique_assinatura_id: sig ? sig.public_id : null, link_assinatura: link || null };
  const u = await db.from('contratos').update(up).eq('id', k.id);
  if (u.error) throw new Error('Enviou ao Autentique, mas não atualizou o app: ' + u.error.message);
  return { ok: true, status: 'enviado', link: link || null };
}

async function sincronizar(contratoId: string) {
  const db = admin();
  const { data: k } = await db.from('contratos').select('*').eq('id', contratoId).single();
  if (!k || !k.autentique_id) throw new Error('Contrato sem envio ao Autentique.');
  if (k.status === 'assinado') return { ok: true, status: 'assinado' };
  const d = await gql(`query { document(id: ${JSON.stringify(String(k.autentique_id))}) { id files { signed } signatures { public_id name email action { name } signed { created_at } rejected { created_at } } } }`);
  const doc = d.document; if (!doc) throw new Error('Documento não encontrado no Autentique.');
  // só contam os signatários que de fato precisam assinar: o autor do documento aparece na lista sem ação e não assina
  type Sig = { name?: string; email?: string; action?: { name?: string } | null; signed?: { created_at: string } | null; rejected?: unknown };
  const sigs: Sig[] = (doc.signatures || []).filter((s: Sig) => s.action && /SIGN|ASSIN/i.test(String(s.action.name || '')));
  if (sigs.some((s) => s.rejected)) { await db.from('contratos').update({ status: 'recusado' }).eq('id', k.id); return { ok: true, status: 'recusado' }; }
  const faltam = sigs.filter((s) => !s.signed).map((s) => s.name || s.email || 'signatário');
  if (!sigs.length || faltam.length) return { ok: true, status: 'enviado', faltam };
  if (!doc.files || !doc.files.signed) return { ok: true, status: 'enviado', faltam: [], aviso: 'Todos assinaram; o Autentique ainda está gerando o PDF assinado.' };
  const r = await fetch(doc.files.signed, { headers: { 'Authorization': `Bearer ${TOKEN}` } });
  if (!r.ok) throw new Error('Não baixou o PDF assinado.');
  const pdf = new Uint8Array(await r.arrayBuffer());
  const caminho = `${k.cliente_id}/${k.id}/contrato-assinado.pdf`;
  const g1 = await db.storage.from('contratos').upload(caminho, pdf, { contentType: 'application/pdf', upsert: true });
  if (g1.error) throw new Error('Não guardou o assinado: ' + g1.error.message);
  // cópia no painel do cliente, na área de documentos
  const doPainel = `${k.cliente_id}/${Date.now()}-contrato-gestao-assinado.pdf`;
  const g2 = await db.storage.from('documentos').upload(doPainel, pdf, { contentType: 'application/pdf', upsert: false });
  if (!g2.error) await db.from('documentos').insert({ cliente_id: k.cliente_id, titulo: 'Contrato da Gestão de Milhas (assinado)', tipo: 'contrato', arquivo_path: doPainel, tamanho_bytes: pdf.length });
  const quando = sigs.map((s) => s.signed!.created_at).sort().pop() || new Date().toISOString();
  await db.from('contratos').update({ status: 'assinado', assinado_em: quando, arquivo_assinado: caminho }).eq('id', k.id);
  await entradaNaGestao(db, k, sigs).catch((e) => console.log('data de entrada', (e as Error).message));
  return { ok: true, status: 'assinado' };
}

// a data de entrada na Gestão é a data em que o cliente assinou (fuso de Brasília); o vencimento é 12 meses depois, menos um dia
async function entradaNaGestao(db: ReturnType<typeof admin>, k: Record<string, unknown>, sigs: Array<{ email?: string; name?: string; signed?: { created_at: string } | null }>) {
  const cli = sigs.find((s) => (s.email || '').toLowerCase() !== ASSINANTE.toLowerCase()) || sigs[0];
  if (!cli || !cli.signed) return;
  const entrada = new Date(cli.signed.created_at).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const { data: c } = await db.from('clientes').select('id,nome_completo,gestao_inicio').eq('id', k.cliente_id).maybeSingle();
  if (!c) return;
  let falhou = false; // se a data não gravar, o aviso sai mesmo assim e pede para lançar à mão
  if (!c.gestao_inicio) {
    // o vencimento não entra aqui: o banco calcula sozinho a partir da data de entrada
    const u = await db.from('clientes').update({ gestao_inicio: entrada }).eq('id', c.id);
    if (u.error) { falhou = true; console.log('data de entrada', u.error.message); }
    else await db.from('gestao_tarefas').update({ feito: true, feito_em: new Date().toISOString() }).eq('cliente_id', c.id).eq('chave', 'data_entrada').eq('feito', false);
  }
  const br = (d: string) => d.split('-').reverse().join('/');
  await db.from('avisos').insert({ tipo: 'milhas', titulo: 'Contrato assinado: ' + (c.nome_completo || 'cliente da Gestão'),
    texto: 'Assinado por todos. Data de entrada ' + br(entrada) + (c.gestao_inicio ? ' (a ficha já tinha data definida e foi mantida).' : falhou ? ', que não entrou sozinha: lance na ficha.' : ', já lançada na ficha.') + ' Falta só confirmar o pagamento, se ainda não foi confirmado.',
    link: '#clientes/' + c.id, chave: 'contrato-assinado:' + k.id }); // a chave impede aviso repetido do mesmo contrato
}

async function hmacOk(corpo: string, assinatura: string) {
  if (!SEGREDO || !assinatura) return false;
  const chave = await crypto.subtle.importKey('raw', new TextEncoder().encode(SEGREDO), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', chave, new TextEncoder().encode(corpo)));
  const hex = [...mac].map(b => b.toString(16).padStart(2, '0')).join('');
  if (hex.length !== assinatura.length) return false;
  let dif = 0; for (let i = 0; i < hex.length; i++) dif |= hex.charCodeAt(i) ^ assinatura.charCodeAt(i);
  return dif === 0;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(req) });
  if (req.method !== 'POST') return json(req, { erro: 'Método não permitido.' }, 405);
  if (!TOKEN) return json(req, { erro: 'Falta configurar AUTENTIQUE_TOKEN no Supabase.' });
  try {
    if (new URL(req.url).searchParams.get('webhook') === '1') {
      const corpo = await req.text();
      if (!(await hmacOk(corpo, (req.headers.get('x-autentique-signature') || '').trim().toLowerCase()))) return new Response('assinatura inválida', { status: 401 });
      // acha o contrato por qualquer id do aviso (o formato muda conforme o evento)
      const ids = new Set<string>();
      const coletar = (v: unknown) => { if (typeof v === 'string' && v.length >= 20 && v.length <= 80) ids.add(v); else if (v && typeof v === 'object') Object.values(v as Record<string, unknown>).forEach(coletar); };
      coletar(JSON.parse(corpo || '{}'));
      if (ids.size) {
        const { data: L } = await admin().from('contratos').select('id').in('autentique_id', [...ids]).neq('status', 'assinado');
        // o PDF assinado pode levar alguns segundos para ficar pronto depois do aviso: tenta de novo antes de desistir
        for (const k of L || []) {
          for (let t = 0; t < 5; t++) {
            const r = await sincronizar(k.id).catch((e) => { console.log('webhook sincronizar', k.id, (e as Error).message); return null; });
            if (r && r.status !== 'enviado') break;
            await new Promise((ok) => setTimeout(ok, 6000));
          }
        }
      } else console.log('webhook sem id de documento');
      return new Response('ok');
    }
    if (!(await equipe(req))) return json(req, { erro: 'Sem permissão.' }, 403);
    const b = await req.json().catch(() => ({}));
    if (!b.contrato_id) return json(req, { erro: 'Informe o contrato.' }, 400);
    if (b.acao === 'enviar') return json(req, await enviar(String(b.contrato_id)));
    if (b.acao === 'status') return json(req, await sincronizar(String(b.contrato_id)));
    return json(req, { erro: 'Ação desconhecida.' }, 400);
  } catch (e) {
    return json(req, { erro: (e as Error).message });
  }
});
