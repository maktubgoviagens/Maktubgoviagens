// Maktub Go: função nota-fiscal (Supabase Edge Function).
// Emite a NFS-e Nacional pela Notaas e guarda PDF e XML na venda. Precisa do 98-notas-fiscais.sql.
// Ações (POST, com o login da equipe):
//   previa   { emissao_id, documento, nome, competencia, descricao } -> valida na Notaas sem emitir
//   emitir   (mesmos campos)      -> só quando nota_config.modo = 'emitir'
//   status   { emissao_id }       -> consulta a Notaas e, se saiu, guarda os arquivos
//   cancelar { emissao_id, motivo } -> só a administração
// Ação do banco (sem login, com a chave interna x-avisos-key de avisos_config):
//   automatico {} -> chamada a cada 5 minutos pelo agendamento nota-automatica (99-nota-automatica.sql).
//     Atualiza as notas em andamento e emite a nota das vendas pagas desde nota_config.auto_desde,
//     com os mesmos dados que a folha do app sugere. Se falta algo, nada sai: o motivo vai para nota_fila
//     e aparece no cartão da venda como "Nota parada".
// Nota única por card (013-nota-unica-do-card.sql): as emissões do mesmo card do Comercial saem numa nota só.
//   A venda tocada é a principal (emissao_id); as outras vão em emissoes_extra. Valor e custo são a soma,
//   a descrição lista cada item, e a nota só sai quando todos estão recebidos do cliente e com o fornecedor pago.
// Segredo: NOTAAS_API_KEY (chave do projeto da Maktub na Notaas).
// "Verify JWT" DESLIGADO: o próprio código confere o login da equipe ou a chave interna do banco.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

const API = 'https://platform.notaas.com.br/api/v1';
const URL_SB = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const CHAVE = Deno.env.get('NOTAAS_API_KEY') || '';
const ORIGENS = ['https://www.maktubgo.com.br', 'https://maktubgo.com.br'];
const POR_RODADA = 5; // notas novas por chamada automática

// deno-lint-ignore no-explicit-any
type Obj = Record<string, any>;
/* ---------- regras (sem rede nem banco) ---------- */
const r2 = (x: number) => Math.round((x + 1e-9) * 100) / 100;
const limpaDoc = (x: unknown) => String(x ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');

// CPF, ou CNPJ numérico ou com letras (o dígito usa o código do caractere menos 48)
function docValido(d: string): boolean {
  if (/^(.)\1+$/.test(d)) return false;
  const dv = (base: string, pesos: number[]) => { const r = [...base].reduce((t, c, i) => t + (c.charCodeAt(0) - 48) * pesos[i], 0) % 11; return r < 2 ? 0 : 11 - r; };
  if (/^\d{11}$/.test(d)) {
    const a = dv(d.slice(0, 9), [10, 9, 8, 7, 6, 5, 4, 3, 2]), b = dv(d.slice(0, 9) + a, [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
    return d.endsWith(`${a}${b}`);
  }
  if (/^[0-9A-Z]{12}\d{2}$/.test(d)) {
    const p = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2], a = dv(d.slice(0, 12), p), b = dv(d.slice(0, 12) + a, [6, ...p]);
    return d.endsWith(`${a}${b}`);
  }
  return false;
}

const ehGestao = (e: Obj) => /gest[aã]o/i.test(String(e.servico || ''));

// Monta o pedido. Viagem: valor total com o custo como dedução (base = lucro). Gestão: valor integral.
// G: as emissões que entram na nota (a primeira é a principal; card com um item só = [e])
function montar(G: Obj[], cfg: Obj, p: Obj, hoje: string) {
  const e = G[0], qual = (x: Obj) => G.length > 1 ? ` (${x.localizador || x.servico || 'item do card'})` : '';
  const doc = limpaDoc(p.documento), nome = String(p.nome || '').trim().replace(/\s+/g, ' '), descricao = String(p.descricao || '').trim(), comp = String(p.competencia || '');
  if (!docValido(doc)) throw new Error('CPF ou CNPJ inválido. Confira os dígitos.');
  if (nome.length < 3) throw new Error('Informe o nome completo ou a razão social.');
  if (descricao.length < 5) throw new Error('Informe a descrição do serviço.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(comp) || isNaN(Date.parse(comp))) throw new Error('Informe o dia em que o cliente pagou.');
  if (comp > hoje) throw new Error('A data do pagamento não pode ser no futuro.');
  for (const x of G) {
    if (!x.pago) throw new Error('A venda' + qual(x) + ' ainda não está marcada como recebida do cliente.');
    if (/\bCANCELADA em|CANCELAMENTO em|ESTORNO no-show/.test(String(x.observacoes || ''))) throw new Error('Esta venda' + qual(x) + ' está cancelada.');
    if (!ehGestao(x) && Number(x.custo || 0) > 0 && !x.pago_fornecedor) throw new Error('O fornecedor' + qual(x) + ' ainda não está marcado como pago.');
  }
  const gestao = ehGestao(e), total = r2(G.reduce((t, x) => t + Number(x.valor_receber || 0), 0)), custo = r2(G.reduce((t, x) => t + Number(x.custo || 0), 0));
  if (!(total > 0)) throw new Error('A venda está sem valor.');
  if (!gestao && custo >= total) throw new Error('O custo é igual ou maior que a venda, então não há lucro para a nota. Confira os valores.');
  if (gestao && !cfg.gestao_codigo) throw new Error('Falta o contador confirmar o código de serviço da Gestão de Milhas.');
  if (comp >= '2027-01-01' && !(cfg.ibscbs_cst && cfg.ibscbs_classificacao)) throw new Error('A partir de 01/01/2027 a nota exige os códigos de IBS/CBS. Falta o contador informar.');

  const deducao = gestao ? 0 : custo;
  const servico: Obj = gestao
    ? { codigo: cfg.gestao_codigo, codigoTributacaoMunicipal: cfg.gestao_municipal, nbs: cfg.gestao_nbs, descricao }
    : { codigo: cfg.servico_codigo, codigoTributacaoMunicipal: cfg.servico_municipal, nbs: cfg.nbs, descricao };
  Object.keys(servico).forEach((k) => { if (!servico[k]) delete servico[k]; });
  const valores: Obj = { total, regimeApuracaoSimplesNacional: 1 };
  if (cfg.aliquota_iss !== null && cfg.aliquota_iss !== undefined) valores.aliquotaIss = Number(cfg.aliquota_iss);
  if (deducao > 0) valores.deducoes = { valor: deducao };
  if (cfg.ibscbs_cst && cfg.ibscbs_classificacao) valores.ibscbs = { cst: cfg.ibscbs_cst, classificacaoTributaria: cfg.ibscbs_classificacao, ...(cfg.ibscbs_indicador ? { indicadorOperacao: cfg.ibscbs_indicador } : {}) };
  return {
    corpo: { referencia: 'venda-' + e.id, competencia: comp, tomador: { [doc.length === 11 ? 'cpf' : 'cnpj']: doc, nome }, servico, valores },
    doc, nome, competencia: comp, total, deducao, base: r2(total - deducao),
  };
}

// Os mesmos dados que a folha do app (admin/app/nota.js) sugere, para a nota automática sair igual à manual.
// descrição: descricaoDe()
function descricaoDe(e: Obj, cfg: Obj) {
  if (ehGestao(e)) return String(cfg.gestao_descricao || '');
  return [e.origem && e.destino ? `Passagem: ${e.origem} x ${e.destino}` : (e.produto && !/@/.test(e.produto) ? `${e.servico}: ${e.produto}` : e.servico), e.localizador ? 'Localizador: ' + e.localizador : ''].filter(Boolean).join(' ');
}
// na ordem da viagem (ida, volta, hotel...): a data de ida de cada item, e o item sem data no fim
const descricaoGrupo = (G: Obj[], cfg: Obj) => [...G].sort((a, b) => String(a.data_ida || '9').localeCompare(String(b.data_ida || '9'))).map((x) => descricaoDe(x, cfg)).filter(Boolean).join('; ');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ativa = (n: Obj) => !['error', 'cancelled'].includes(n.status) && n.ambiente !== 'homologacao';
const foraDaNota = (x: Obj) => ehGestao(x) || !(Number(x.valor_receber || 0) > 0) || /CANCELADA|CANCELAMENTO|AJUSTE ESTORNO|ESTORNO no-show/.test(String(x.observacoes || ''));

// as emissões do mesmo card do Comercial que ainda não têm nota: entram junto com a venda e na mesma nota
async function grupoDe(e: Obj): Promise<Obj[]> {
  if (ehGestao(e)) return [e];
  const { data: cards } = await db.from('atendimentos').select('itens').filter('itens', 'cs', JSON.stringify([{ planilha_id: e.id }])).limit(1);
  const itens = ((cards || [])[0] || {}).itens;
  const ids = [...new Set((Array.isArray(itens) ? itens : []).map((x: Obj) => String((x || {}).planilha_id || '')).filter((x: string) => UUID.test(x) && x !== e.id))];
  if (!ids.length) return [e];
  const [{ data: outras }, { data: n1 }, { data: n2 }] = await Promise.all([
    db.from('emissoes').select('*').in('id', ids),
    db.from('notas_fiscais').select('emissao_id,emissoes_extra,status,ambiente').in('emissao_id', ids),
    db.from('notas_fiscais').select('emissao_id,emissoes_extra,status,ambiente').overlaps('emissoes_extra', ids),
  ]);
  const comNota = new Set<string>();
  [...(n1 || []), ...(n2 || [])].filter(ativa).forEach((n: Obj) => [n.emissao_id, ...(n.emissoes_extra || [])].forEach((x: string) => comNota.add(x)));
  const L = (outras || []).filter((x: Obj) => !x.nota_gerada && !comNota.has(x.id) && !foraDaNota(x)).sort((a: Obj, b: Obj) => String(a.created_at).localeCompare(String(b.created_at)));
  return [e, ...L];
}

// nome de ficha que não é o do documento: anotação, apelido entre parênteses ou um nome só (nomeRuim do app)
const nomeRuim = (nome: string, doc: string) => limpaDoc(doc).length !== 14 && (/[\/()\d#@]/.test(nome || '') || /(^|\s)(espos[ao]|marido|filh[ao]|irm[ãa]o?|sr|sra)\.?(\s|$)/i.test(nome || '') || String(nome || '').trim().split(/\s+/).length < 2);
// de quem é a nota, na ordem de sugestoes() do app: CPF da venda, ficha do cliente, passageiros e notas anteriores do cliente.
// docs: [{ pessoa_id, cpf }], pessoas: [{ id, nome }], pax: [pessoa_id], anteriores: [{ tomador_doc, tomador_nome }]
function tomadorDe(e: Obj, docs: Obj[], pessoas: Obj[], pax: string[], anteriores: Obj[]) {
  const L: { doc: string; nome: string }[] = [], nomeDe = new Map(pessoas.map((p) => [p.id, p.nome]));
  const docDe = (id: string) => limpaDoc((docs.find((d) => d.pessoa_id === id) || {}).cpf);
  const dono = (doc: string) => { const d = docs.find((x) => limpaDoc(x.cpf) === limpaDoc(doc)); return d ? nomeDe.get(d.pessoa_id) : undefined; };
  const por = (doc: string, nome: string | undefined) => { doc = limpaDoc(doc); if ((doc.length === 11 || doc.length === 14) && nome && !L.some((x) => x.doc === doc)) L.push({ doc, nome }); };
  por(e.cpf_nf, dono(e.cpf_nf) || e.comprador);
  if (e.pessoa_id) por(docDe(e.pessoa_id), nomeDe.get(e.pessoa_id));
  pax.forEach((id) => por(docDe(id), nomeDe.get(id)));
  anteriores.forEach((n) => por(n.tomador_doc, n.tomador_nome));
  return L[0] || null;
}
// data da nota: o último recebimento, se foi neste mês; senão, hoje (data0 da folha do app)
const competenciaDe = (recebidos: string[], hoje: string) => { const u = [...recebidos].sort().pop() || ''; return u && u.slice(0, 7) === hoje.slice(0, 7) && u <= hoje ? u : hoje; };

function erroNotaas(j: Obj, status: number): string {
  const L = Array.isArray(j?.errors) ? j.errors.map((x: Obj | string) => typeof x === 'string' ? x : x.message || x.mensagem || JSON.stringify(x)) : [];
  const m = j?.errorMessage || j?.message || (typeof j?.error === 'string' ? j.error : j?.error?.message) || '';
  return [...new Set([m, ...L].filter(Boolean))].join('; ') || 'erro ' + status;
}
/* ---------- fim das regras ---------- */

const cors = (req: Request) => {
  const o = req.headers.get('origin') || '';
  return { 'Access-Control-Allow-Origin': ORIGENS.includes(o) ? o : ORIGENS[0], 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Vary': 'Origin' };
};
const json = (req: Request, body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } });
const db = createClient(URL_SB, SERVICE, { auth: { persistSession: false } });
const hojeBR = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

class Recusa extends Error {} // a Notaas respondeu que não aceita: a nota não foi criada
async function notaas(caminho: string, corpo?: Obj, extra: Record<string, string> = {}) {
  if (!CHAVE) throw new Error('Falta a chave NOTAAS_API_KEY no Supabase.');
  const r = await fetch(API + caminho, { method: corpo ? 'POST' : 'GET', headers: { 'x-api-key': CHAVE, 'Content-Type': 'application/json', ...extra }, body: corpo ? JSON.stringify(corpo) : undefined, signal: AbortSignal.timeout(25000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const m = 'Notaas: ' + erroNotaas(j, r.status); throw r.status >= 400 && r.status < 500 && ![408, 409, 429].includes(r.status) ? new Recusa(m) : new Error(m); }
  return j;
}

// administração ou quem tem a chave do financeiro
async function quem(req: Request) {
  const auth = req.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const sb = createClient(URL_SB, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const [u, q] = await Promise.all([sb.auth.getUser(auth.slice(7)), sb.rpc('meu_perfil')]);
  const p = Array.isArray(q.data) ? q.data[0] : q.data;
  if (!u.data?.user || !p) return null;
  const adm = p.papel === 'admin', fin = String((p.permissoes || {}).financeiro) === 'true';
  return adm || fin ? { id: u.data.user.id, adm } : null;
}

// o banco chama com a chave interna de avisos_config (a mesma das funções avisos)
async function ehBanco(req: Request) {
  const k = req.headers.get('x-avisos-key') || '';
  if (k.length < 20) return false;
  const { data } = await db.from('avisos_config').select('chave').eq('id', 1).maybeSingle();
  return !!data && data.chave === k;
}

async function gravar(id: string, campos: Obj) {
  const { data, error } = await db.from('notas_fiscais').update({ ...campos, atualizado_em: new Date().toISOString() }).eq('id', id).select().single();
  if (error) throw new Error('Não gravou a nota: ' + error.message);
  return data as Obj;
}

// a chave de repetição é o id da linha: reenviar o mesmo pedido nunca cria uma segunda nota
async function enviar(n: Obj) {
  try {
    const r = await notaas('/emitir', n.corpo, { 'Idempotency-Key': 'nota-' + n.id });
    if (!r.invoiceId) throw new Error('A Notaas não devolveu o número do pedido.');
    return await gravar(n.id, { invoice_id: r.invoiceId, status: 'queued', erro: null });
  } catch (x) {
    if (x instanceof Recusa) { await gravar(n.id, { status: 'error', erro: x.message }); throw x; }
    await gravar(n.id, { erro: String((x as Error).message || x) });
    throw new Error('Não deu para confirmar com a Notaas. Toque em atualizar daqui a pouco; não há risco de nota repetida.');
  }
}

// o arquivo fica num endereço externo: a chave da API não segue junto
async function baixar(invoice: string, tipo: 'pdf' | 'xml') {
  let r = await fetch(`${API}/invoices/${invoice}/${tipo}`, { headers: { 'x-api-key': CHAVE }, redirect: 'manual' });
  const para = r.headers.get('location');
  if (r.status >= 300 && r.status < 400 && para) r = await fetch(new URL(para, API));
  return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
}

async function sincronizar(n: Obj) {
  if (!n.invoice_id) return n.status === 'enviando' ? await enviar(n) : n;
  const s = await notaas(`/invoices/${n.invoice_id}/status`);
  const st = ['queued', 'processing', 'issued', 'error', 'cancelling', 'cancelled'].includes(s.status) ? s.status : n.status;
  const up: Obj = { status: st, ambiente: s.ambiente || n.ambiente, numero: s.numeroNfe ? String(s.numeroNfe) : n.numero, chave: s.chNFSe || n.chave,
    erro: st === 'error' ? erroNotaas(s, 0) : s.cancelOutcome === 'rejected' ? 'Cancelamento recusado: ' + erroNotaas(s, 0) : null };
  if (st === 'issued') for (const tipo of ['pdf', 'xml'] as const) {
    if (n['arquivo_' + tipo]) continue;
    const b = await baixar(n.invoice_id, tipo).catch(() => null); if (!b) continue; // a próxima consulta tenta de novo
    const path = `${n.emissao_id}/${n.id}.${tipo}`;
    const g = await db.storage.from('notas').upload(path, b, { contentType: tipo === 'pdf' ? 'application/pdf' : 'text/xml', upsert: true });
    if (!g.error) up['arquivo_' + tipo] = path;
  }
  const novo = await gravar(n.id, up);
  // só nota de produção marca a venda; cancelada desmarca
  if (novo.ambiente === 'producao' && (st === 'issued' || st === 'cancelled')) {
    const { error } = await db.from('emissoes').update(st === 'issued' ? { nota_gerada: true, ...(novo.arquivo_pdf ? { nota_arquivo: novo.arquivo_pdf } : {}) } : { nota_gerada: false, nota_arquivo: null }).in('id', [n.emissao_id, ...(n.emissoes_extra || [])]);
    if (error) throw new Error('A nota foi atualizada, mas a venda não: ' + error.message);
  }
  return novo;
}

/* ---------- nota automática ---------- */
// a venda fica na fila com o motivo; sem motivo, a nota saiu (o cartão para de mostrar "Nota parada")
async function fila(emissao_id: string, recebida_em: string, motivo: string | null) {
  await db.from('nota_fila').upsert({ emissao_id, recebida_em, pronta_em: new Date().toISOString(), motivo });
}

async function automatico() {
  const hoje = hojeBR(), res = { atualizadas: 0, emitidas: 0, paradas: 0, erros: [] as string[] };
  // 1. notas em andamento: consulta a Notaas e guarda PDF e XML quando saem
  const { data: andamento } = await db.from('notas_fiscais').select('*').in('status', ['enviando', 'queued', 'processing', 'cancelling']).order('criado_em').limit(10);
  for (const n of andamento || []) {
    try { await sincronizar(n); res.atualizadas++; } catch (x) { res.erros.push(String((x as Error).message || x)); }
  }
  // 2. vendas pagas desde auto_desde, sem nota e com valor (a mesma regra do nota_automatica() do banco)
  const { data: cfg } = await db.from('nota_config').select('*').eq('id', 1).maybeSingle();
  if (!cfg || cfg.modo !== 'emitir' || !cfg.auto_desde) return res;
  const { data: vendas } = await db.from('emissoes').select('*').eq('pago', true).gte('data_negociacao', cfg.auto_desde).eq('nota_gerada', false).gt('valor_receber', 0).order('data_negociacao').limit(50);
  if (!vendas || !vendas.length) return res;
  const ids = vendas.map((e: Obj) => e.id);
  const [{ data: notas }, { data: notasExtra }, { data: filaAtual }, { data: receb }, { data: pax }] = await Promise.all([
    db.from('notas_fiscais').select('emissao_id,emissoes_extra,status,ambiente').in('emissao_id', ids),
    db.from('notas_fiscais').select('emissao_id,emissoes_extra,status,ambiente').overlaps('emissoes_extra', ids),
    db.from('nota_fila').select('*').in('emissao_id', ids),
    db.from('recebimentos_cliente').select('emissao_id,recebido_em').is('arquivado_em', null).in('emissao_id', ids),
    db.from('emissao_passageiros').select('emissao_id,pessoa_id').in('emissao_id', ids),
  ]);
  // venda que já tem nota de verdade (em andamento, emitida, recusada ou cancelada) fica com a equipe, como no app
  // (a que entrou como extra na nota de outra venda do mesmo card também)
  const comNota = new Set<string>();
  [...(notas || []), ...(notasExtra || [])].filter((n: Obj) => n.ambiente !== 'homologacao').forEach((n: Obj) => [n.emissao_id, ...(n.emissoes_extra || [])].forEach((x: string) => comNota.add(x)));
  const feitos = new Set<string>(); // vendas que já entraram no grupo de outra nesta rodada
  const filaDe = new Map((filaAtual || []).map((x: Obj) => [x.emissao_id, x]));
  let novas = 0;
  for (const e of vendas) {
    if (comNota.has(e.id) || feitos.has(e.id)) continue;
    // fornecedor ainda não pago é espera normal, não nota parada: a nota sai na rodada depois que ele for marcado
    if (!ehGestao(e) && +e.custo > 0 && !e.pago_fornecedor) continue;
    // nota única por card: espera todos os itens do card estarem recebidos e com o fornecedor pago
    const G = await grupoDe(e); G.forEach((x) => feitos.add(x.id));
    if (G.some((x) => !x.pago || (!ehGestao(x) && +x.custo > 0 && !x.pago_fornecedor))) continue;
    // recusa da Notaas: tenta de novo uma vez por hora, para não repetir a cada 5 minutos
    const naFila = filaDe.get(e.id);
    if (naFila && String(naFila.motivo || '').startsWith('Notaas') && Date.now() - Date.parse(naFila.pronta_em || '') < 3600e3) { res.paradas++; continue; }
    if (novas >= POR_RODADA) break;
    const recG = G.length > 1 ? (await db.from('recebimentos_cliente').select('emissao_id,recebido_em').is('arquivado_em', null).in('emissao_id', G.map((x) => x.id))).data || [] : (receb || []).filter((r: Obj) => r.emissao_id === e.id);
    const comp = competenciaDe(recG.map((r: Obj) => String(r.recebido_em).slice(0, 10)), hoje);
    const parar = async (motivo: string) => {
      if (!naFila || naFila.motivo !== motivo || motivo.startsWith('Notaas')) await fila(e.id, comp, motivo);
      res.paradas++;
    };
    // quem recebe a nota
    const idsPax = (pax || []).filter((p: Obj) => p.emissao_id === e.id).map((p: Obj) => p.pessoa_id);
    const pessoasIds = [...new Set([e.pessoa_id, ...idsPax].filter(Boolean))];
    const [{ data: docs }, { data: pessoas }, { data: anteriores }] = await Promise.all([
      pessoasIds.length ? db.from('pessoas_documentos').select('pessoa_id,cpf').in('pessoa_id', pessoasIds) : Promise.resolve({ data: [] }),
      pessoasIds.length ? db.from('pessoas').select('id,nome').in('id', pessoasIds) : Promise.resolve({ data: [] }),
      e.pessoa_id ? db.from('notas_fiscais').select('tomador_doc,tomador_nome,emissoes!inner(pessoa_id)').eq('emissoes.pessoa_id', e.pessoa_id) : Promise.resolve({ data: [] }),
    ]);
    // documentos da venda podem estar fora dessas pessoas (CPF de outra ficha no cpf_nf)
    let docsTodos: Obj[] = docs || [], pessoasTodas: Obj[] = pessoas || [];
    if (limpaDoc(e.cpf_nf).length === 11 && !docsTodos.some((d) => limpaDoc(d.cpf) === limpaDoc(e.cpf_nf))) {
      const c = limpaDoc(e.cpf_nf), fmt = c.replace(/(...)(...)(...)(..)/, '$1.$2.$3-$4');
      const { data: outros } = await db.from('pessoas_documentos').select('pessoa_id,cpf').in('cpf', [c, fmt]).limit(1);
      const dono = (outros || [])[0];
      if (dono) {
        const { data: p } = await db.from('pessoas').select('id,nome').eq('id', dono.pessoa_id);
        docsTodos = [...docsTodos, dono]; pessoasTodas = [...pessoasTodas, ...(p || [])];
      }
    }
    const t = tomadorDe(e, docsTodos, pessoasTodas, idsPax, anteriores || []);
    if (!t) { await parar('Falta o CPF do cliente. Emita pelo botão e informe o CPF ou CNPJ.'); continue; }
    if (nomeRuim(t.nome, t.doc)) { await parar(`O nome "${t.nome}" não parece o do documento. Emita pelo botão com o nome completo.`); continue; }
    const descricao = descricaoGrupo(G, cfg);
    if (descricao.length < 5) { await parar('Falta a descrição do serviço. Emita pelo botão.'); continue; }
    // as mesmas travas da emissão manual; recusa da Notaas na prévia também para aqui, sem criar nota
    let m;
    try { m = montar(G, cfg, { documento: t.doc, nome: t.nome, competencia: comp, descricao }, hoje); } catch (x) { await parar(String((x as Error).message || x)); continue; }
    try { await notaas('/emitir', { ...m.corpo, dryRun: true }); } catch (x) {
      if (x instanceof Recusa) { await parar((x as Error).message); continue; }
      res.erros.push(String((x as Error).message || x)); continue; // Notaas fora do ar ou lenta: tenta na próxima rodada
    }
    novas++;
    const { data: n, error } = await db.from('notas_fiscais').insert({ emissao_id: e.id, tomador_doc: m.doc, tomador_nome: m.nome, competencia: m.competencia, valor: m.total, deducao: m.deducao, corpo: m.corpo, criado_por: null, emissoes_extra: G.slice(1).map((x) => x.id) }).select().single();
    if (error) { res.erros.push(error.code === '23505' ? 'Venda ' + e.id + ' já tem nota sendo emitida.' : error.message); continue; }
    try { await enviar(n); res.emitidas++; } catch (x) { res.erros.push(String((x as Error).message || x)); }
    if (naFila) await fila(e.id, comp, null);
    for (const x of G.slice(1)) if ((filaDe.get(x.id) as Obj | undefined)?.motivo) await fila(x.id, comp, null);
  }
  return res;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(req) });
  try {
    if (req.headers.get('x-avisos-key')) {
      if (!(await ehBanco(req))) return json(req, { erro: 'Chave inválida.' }, 403);
      const b: Obj = await req.json().catch(() => ({}));
      if (b.acao !== 'automatico') return json(req, { erro: 'Ação desconhecida.' }, 400);
      return json(req, { ok: true, ...(await automatico()) });
    }
    const eu = await quem(req); if (!eu) return json(req, { erro: 'Sem acesso à emissão de notas.' }, 403);
    const b: Obj = await req.json();
    if (!UUID.test(String(b.emissao_id || ''))) return json(req, { erro: 'Venda não encontrada.' }, 404);
    // as notas desta venda: as dela e a nota única do card em que ela entrou como extra
    const [{ data: e }, { data: cfg }, { data: L }] = await Promise.all([
      db.from('emissoes').select('*').eq('id', b.emissao_id).maybeSingle(),
      db.from('nota_config').select('*').eq('id', 1).maybeSingle(),
      db.from('notas_fiscais').select('*').or(`emissao_id.eq.${b.emissao_id},emissoes_extra.cs.{${b.emissao_id}}`).order('criado_em', { ascending: false }),
    ]);
    if (!e) return json(req, { erro: 'Venda não encontrada.' }, 404);
    if (!cfg || !L) return json(req, { erro: 'Rode o 98-notas-fiscais.sql no Supabase.' }, 400);
    const ultima: Obj | undefined = L[0];

    if (b.acao === 'status') return ultima ? json(req, { nota: await sincronizar(ultima) }) : json(req, { erro: 'Esta venda não tem nota.' }, 404);

    if (b.acao === 'cancelar') {
      if (!eu.adm) return json(req, { erro: 'Cancelar nota é só da administração.' }, 403);
      if (!ultima || ultima.status !== 'issued') return json(req, { erro: 'Só dá para cancelar uma nota emitida.' }, 400);
      const motivo = String(b.motivo || '').trim();
      if (motivo.length < 15 || motivo.length > 255) return json(req, { erro: 'Escreva o motivo com 15 a 255 letras.' }, 400);
      await notaas('/cancelar', { invoiceId: ultima.invoice_id, motivo });
      return json(req, { nota: await gravar(ultima.id, { status: 'cancelling', motivo_cancelamento: motivo, cancelada_por: eu.id }) });
    }

    if (b.acao === 'previa' || b.acao === 'emitir') {
      if (L.some(ativa)) return json(req, { erro: 'Esta venda já tem nota. Cada venda emite uma vez só.' }, 409);
      const cancelada = L.some((n: Obj) => n.status === 'cancelled' && n.ambiente === 'producao');
      if (cancelada && !eu.adm) return json(req, { erro: 'A nota desta venda foi cancelada. Só a administração emite a nova.' }, 403);
      if (e.nota_gerada && !cancelada) return json(req, { erro: 'Esta venda já está marcada com nota emitida.' }, 409);
      const G = await grupoDe(e), m = montar(G, cfg, b, hojeBR());
      if (b.acao === 'previa') {
        await notaas('/emitir', { ...m.corpo, dryRun: true });
        return json(req, { ok: true, modo: cfg.modo, total: m.total, deducao: m.deducao, base: m.base, itens: G.length });
      }
      if (cfg.modo !== 'emitir') return json(req, { erro: 'A emissão ainda está em modo de simulação.' }, 400);
      const { data: n, error } = await db.from('notas_fiscais').insert({ emissao_id: e.id, tomador_doc: m.doc, tomador_nome: m.nome, competencia: m.competencia, valor: m.total, deducao: m.deducao, corpo: m.corpo, criado_por: eu.id, emissoes_extra: G.slice(1).map((x) => x.id) }).select().single();
      if (error) return json(req, { erro: error.code === '23505' ? 'Esta venda já tem nota sendo emitida.' : error.message }, 409);
      // a emissão manual tira a venda da fila da nota automática
      await db.from('nota_fila').update({ motivo: null }).in('emissao_id', G.map((x) => x.id));
      return json(req, { nota: await enviar(n) });
    }
    return json(req, { erro: 'Ação desconhecida.' }, 400);
  } catch (x) {
    return json(req, { erro: String((x as Error).message || x) }, 400);
  }
});
