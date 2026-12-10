// Maktub Go: afiliados (quem indica clientes) e as comissões da Gestão de Milhas.
// Só a administração abre esta tela. Ser afiliado nunca dá acesso ao app: o portal do afiliado é /afiliado/.
// Afiliado é quem já indicou alguém (origem de indicação na ficha) ou quem tem linha na tabela afiliados (sql/005-portal-afiliado.sql).
// A comissão nasce e muda de status só no banco (gatilhos e funções do 005). Esta tela lê; as ações chamam as funções da administração.

const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const r2 = (x) => Math.round(x * 100) / 100;
const CANAIS_IND = ['indicacao_cliente', 'indicacao_parceiro'];

// ---------- rota: #afiliados ----------
let VISTA = 'lista', PID = null, BUSCA = '';
export function rota(h) { VISTA = 'lista'; PID = null; if (h[1]) { PID = h[1]; VISTA = 'ficha'; } }
export function hash() { return VISTA === 'ficha' && PID ? '/' + PID : ''; }
export function abrir(id) { PID = id || null; VISTA = id ? 'ficha' : 'lista'; }

// ---------- dados ----------
let CACHE = null;
export function limparCache() { CACHE = null; }
async function carregar(X) {
  if (CACHE && Date.now() - CACHE.em < 30000) return CACHE;
  const sb = X.sb;
  const [C, cfg, af, pg, co, li] = await Promise.all([
    X.IND.carregarDados(X),
    sb.from('afiliados_config').select('socios_pessoas,faixa_12k_min,regulamento_versao').eq('id', 1).maybeSingle(),
    sb.from('afiliados').select('*').limit(5000),
    // só para saber se está ativo; os dados aparecem na ficha
    sb.from('afiliado_pagamento').select('pessoa_id,cpf,cnpj,pix_chave').limit(5000),
    sb.from('afiliado_comissoes').select('id,afiliado_pessoa_id,contrato_id,tipo,valor,status').limit(20000),
    sb.from('afiliado_liberacoes').select('id,comissao_id,valor,status,data_prevista').limit(20000)
  ]);
  const erro = [cfg, af, pg, co, li].find(q => q.error);
  CACHE = {
    C, erro: erro ? erro.error.message : null,
    cfg: cfg.data || { socios_pessoas: [] },
    afiliados: af.data || [], pagamento: pg.data || [], comissoes: co.data || [], liberacoes: li.data || [],
    em: Date.now()
  };
  return CACHE;
}

// cliente: mesma regra da ficha (crm.js, ehCliente). Fechou: mesma regra do painel de Indicações (indicacoes.js)
export function montar(X, A) {
  const D = X.D, C = A.C || {};
  const pessoas = D.pessoas || [], porId = new Map(pessoas.map(p => [p.id, p]));
  const socios = new Set((A.cfg && A.cfg.socios_pessoas) || []);
  const filhos = new Map();
  pessoas.forEach(p => {
    if (!CANAIS_IND.includes(p.origem_canal) || !p.origem_indicado_por || !porId.has(p.origem_indicado_por)) return;
    if (!filhos.has(p.origem_indicado_por)) filhos.set(p.origem_indicado_por, []);
    filhos.get(p.origem_indicado_por).push(p);
  });
  const vendeu = new Set((C.vendas || []).map(e => e.pessoa_id).filter(Boolean));
  const ctrDe = (p) => (C.contratos || []).filter(k => k.status !== 'cancelado' && (k.pessoa_id === p.id || (p.cliente_id && String(k.cliente_id) === String(p.cliente_id))));
  const gestao = (p) => (p.papeis || []).includes('gestao') || ctrDe(p).some(k => k.status === 'assinado');
  const fechou = (p) => vendeu.has(p.id) || ctrDe(p).some(k => k.status === 'assinado');
  const cliente = (p) => X.ehCliente(D, p);
  const etapa = (p) => gestao(p) ? 'Gestão' : cliente(p) ? 'Cliente' : 'Lead';
  const afPor = new Map((A.afiliados || []).map(a => [a.pessoa_id, a]));
  const pgPor = new Map((A.pagamento || []).map(x => [x.pessoa_id, x]));
  const comPor = new Map();
  (A.comissoes || []).forEach(c => { if (!comPor.has(c.afiliado_pessoa_id)) comPor.set(c.afiliado_pessoa_id, []); comPor.get(c.afiliado_pessoa_id).push(c); });
  const libPor = new Map();
  (A.liberacoes || []).forEach(l => { if (!libPor.has(l.comissao_id)) libPor.set(l.comissao_id, []); libPor.get(l.comissao_id).push(l); });
  const aPagar = (id) => r2((comPor.get(id) || []).flatMap(c => libPor.get(c.id) || []).filter(l => l.status === 'liberada' || l.status === 'aguardando_nota').reduce((t, l) => t + (+l.valor || 0), 0));
  const ativo = (id) => { const a = afPor.get(id), g = pgPor.get(id); return !!(a && a.regulamento_aceito_em && g && (g.cpf || g.cnpj) && g.pix_chave); };
  const ids = new Set([...filhos.keys(), ...afPor.keys()]);
  const lista = [...ids].map(id => {
    const p = porId.get(id); if (!p) return null;
    const dir = filhos.get(id) || [];
    const rede = dir.flatMap(f => (filhos.get(f.id) || []).filter(x => x.id !== id));
    const fe = dir.filter(fechou).length;
    return { id, p, af: afPor.get(id) || null, socio: socios.has(id), equipe: !!(afPor.get(id) || {}).equipe_user_id, ativo: ativo(id),
      indicou: dir.length, clientes: dir.filter(cliente).length, fecharam: fe, gestao: dir.filter(gestao).length,
      rede: rede.length, redeFechou: rede.filter(fechou).length, aPagar: aPagar(id), dir, redeL: rede };
  }).filter(Boolean).sort((a, b) => b.fecharam - a.fecharam || b.indicou - a.indicou || a.p.nome.localeCompare(b.p.nome, 'pt-BR'));
  const indicados = lista.reduce((t, x) => t + x.indicou, 0);
  const clientes = lista.reduce((t, x) => t + x.clientes, 0);
  const totPagar = r2(lista.reduce((t, x) => t + x.aPagar, 0));
  return { lista, indicados, clientes, totPagar, fechou, cliente, gestao, etapa, filhos, porId, comPor, libPor };
}

// ---------- estilos ----------
function estilos() {
  if (document.getElementById('afiCss')) return;
  const s = document.createElement('style'); s.id = 'afiCss';
  s.textContent = `
  .afi-busca{display:block;margin-top:12px}
  .afi-busca input{width:100%;border:1px solid var(--linha);border-radius:12px;background:var(--branco);padding:12px 14px;font:16px Jost,sans-serif;color:var(--tinta)}
  .afi-num4{grid-template-columns:1fr 1fr;margin-top:12px}@media(min-width:900px){.afi-num4{grid-template-columns:repeat(4,1fr)}}
  .afi-num4 .num{border-radius:12px}
  .afi-card{border-radius:12px}
  .afi-card .afi-info{font-size:16px;color:var(--tinta-2);margin-top:6px;line-height:1.45}
  .afi-card .afi-info b{color:var(--verde);font-weight:600}
  .afi-tags{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}
  .afi-tags .tag{margin-top:0}
  .afi-pagar{font:500 22px 'Cormorant Garamond',serif;color:var(--verde);white-space:nowrap}
  .afi-tabw{display:none;overflow-x:auto;background:var(--branco);border:1px solid var(--linha);border-radius:12px;margin-top:12px}
  .afi-tab{width:100%;border-collapse:collapse;font-size:16px}
  .afi-tab th{font-weight:500;font-size:14px;color:var(--tinta-2);text-align:right;padding:12px 10px;border-bottom:1px solid var(--linha);white-space:nowrap}
  .afi-tab td{text-align:right;padding:12px 10px;border-bottom:1px solid var(--linha);white-space:nowrap}
  .afi-tab tr:last-child td{border-bottom:0}
  .afi-tab th:first-child,.afi-tab td:first-child{text-align:left;white-space:normal}
  .afi-tab td.n button{color:var(--verde);font-weight:600;background:none;border:0;padding:0;font:inherit;cursor:pointer;text-align:left}
  .afi-tab td .tag{margin:0 0 0 6px}
  @media(min-width:900px){.afi-tabw{display:block}.lista.afi-cards{display:none}}
  `;
  document.head.appendChild(s);
}
const tagsDe = (x) => [x.equipe && '<span class="tag ouro">Equipe</span>', x.socio ? '<span class="tag">Sócio, sem comissão</span>' : x.ativo ? '<span class="tag ok">Ativo</span>' : '<span class="tag">Não ativo</span>'].filter(Boolean).join('');
const pct = (a, b) => b ? Math.round(a / b * 100) + '%' : '-';

// ---------- tela ----------
export async function tela(P, X) {
  estilos();
  const { $, esc, brl2 } = X;
  const topo = `<button class="voltar" id="voltar">‹ Mais</button><h1 class="titulo" style="margin-top:6px">Afiliados <em>e indicações</em></h1>`;
  if (!P.querySelector('#afiLista')) { P.innerHTML = topo + '<div class="vazio">Carregando...</div>'; $('voltar').onclick = () => X.voltarA('mais'); }
  const A = await carregar(X);
  if (X.aba() !== 'afiliados') return;
  if (A.erro) {
    P.innerHTML = topo + `<div class="config" style="margin-top:12px">${esc(X.limparTec('Os dados dos afiliados não carregaram: ' + A.erro))}</div>`;
    $('voltar').onclick = () => X.voltarA('mais'); return;
  }
  const R = montar(X, A);
  const k = norm(BUSCA);
  const L = k ? R.lista.filter(x => norm(x.p.nome).includes(k)) : R.lista;
  const linhaInfo = (x) => `indicou <b>${x.indicou}</b>, ${x.clientes === 1 ? '1 virou cliente' : x.clientes + ' viraram clientes'}, fecharam <b>${x.fecharam}</b> (${pct(x.fecharam, x.indicou)})`
    + (x.gestao ? ` · Gestão <b>${x.gestao}</b>` : '') + (x.redeFechou ? ` · rede que fechou <b>${x.redeFechou}</b>` : '');
  P.innerHTML = topo + `
    <div class="numeros afi-num4">
      <div class="num"><div class="l">Afiliados</div><div class="v">${R.lista.length}</div><div class="d">quem já indicou alguém</div></div>
      <div class="num"><div class="l">Indicados</div><div class="v">${R.indicados}</div><div class="d">fichas com origem de indicação</div></div>
      <div class="num"><div class="l">Viraram clientes</div><div class="v">${R.clientes}</div><div class="d">${pct(R.clientes, R.indicados)} dos indicados</div></div>
      <div class="num"><div class="l">Comissão a pagar</div><div class="v">${brl2(R.totPagar)}</div><div class="d">liberada ou esperando a nota</div></div>
    </div>
    <label class="afi-busca"><input type="search" id="afiBusca" placeholder="Buscar afiliado pelo nome" value="${esc(BUSCA)}" autocomplete="off" aria-label="Buscar afiliado pelo nome"></label>
    <div class="sub">Ordenados por quantas indicações fecharam. Comissão de afiliado existe só na Gestão de Milhas.</div>
    <div id="afiLista">${corpo(X, L)}</div>`;
  $('voltar').onclick = () => X.voltarA('mais');
  const ligar = () => P.querySelectorAll('[data-afi]').forEach(b => b.onclick = () => X.abrirAfiliado(b.dataset.afi));
  $('afiBusca').oninput = (e) => {
    BUSCA = e.target.value; const q = norm(BUSCA);
    $('afiLista').innerHTML = corpo(X, q ? R.lista.filter(x => norm(x.p.nome).includes(q)) : R.lista); ligar();
  };
  ligar();

  function corpo(X, L) {
    if (!L.length) return `<div class="vazio">${BUSCA ? 'Nenhum afiliado com esse nome.' : 'Ninguém indicou clientes ainda.'}</div>`;
    return `<div class="lista afi-cards">${L.map(x => `<button class="card em afi-card" data-afi="${esc(x.id)}">
        <div class="cab"><div class="nome">${esc(x.p.nome)}</div>${x.aPagar ? `<span class="afi-pagar">${brl2(x.aPagar)}</span>` : ''}</div>
        <div class="afi-tags">${tagsDe(x)}</div>
        <div class="afi-info">${linhaInfo(x)}</div></button>`).join('')}</div>
      <div class="afi-tabw"><table class="afi-tab"><thead><tr><th>Afiliado</th><th>Indicou</th><th>Viraram clientes</th><th>Fecharam</th><th>Conversão</th><th>Gestão</th><th>Rede que fechou</th><th>A pagar</th></tr></thead><tbody>
        ${L.map(x => `<tr><td class="n"><button data-afi="${esc(x.id)}">${esc(x.p.nome)} ›</button>${tagsDe(x)}</td><td>${x.indicou}</td><td>${x.clientes}</td><td>${x.fecharam}</td><td>${pct(x.fecharam, x.indicou)}</td><td>${x.gestao}</td><td>${x.redeFechou}</td><td>${x.aPagar ? brl2(x.aPagar) : '-'}</td></tr>`).join('')}
      </tbody></table></div>`;
  }
}
