// Maktub Go: resumo visual no topo do DRE (só leitura). Não calcula nada por conta própria:
// recebe os números já apurados pelo dre.js e por Contas, e só desenha.

const mk = (s) => String(s || '').slice(0, 7);
const MESES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const curto = (k) => MESES[+k.slice(5, 7) - 1].toLowerCase();
const ddmmm = (d) => +String(d).slice(8, 10) + ' ' + curto(String(d));
const soma = (L, c) => L.reduce((t, e) => t + (Number(e[c]) || 0), 0);
const mesAntes = (k) => { const [y, m] = k.split('-').map(Number); return m === 1 ? (y - 1) + '-12' : y + '-' + String(m - 1).padStart(2, '0'); };

/* ---------- contas simples do desenho ---------- */
// Mês em andamento: compara com o mês anterior só até o mesmo dia, para não parecer queda no começo do mês.
export function comparar(emissoes, mes, hojeISO) {
  const ant = mesAntes(mes), parcial = mes === mk(hojeISO), dia = +hojeISO.slice(8, 10);
  const A = emissoes.filter(e => mk(e.data_negociacao) === ant && (!parcial || +String(e.data_negociacao).slice(8, 10) <= dia));
  const M = emissoes.filter(e => mk(e.data_negociacao) === mes);
  const v = (c) => { const a = soma(A, c); return a > 0 && soma(M, c) >= 0 ? Math.round((soma(M, c) - a) / a * 100) : null; };
  return { lucro: v('lucro_bruto'), vendas: v('valor_receber'), txt: 'sobre ' + curto(ant) + (parcial ? ' até dia ' + dia : '') };
}
// Lucro bruto de cada mês do ano; mês que ainda não chegou fica nulo.
export function serieAno(emissoes, ano, hojeISO) {
  return MESES.map((_, i) => { const k = ano + '-' + String(i + 1).padStart(2, '0'); return { k, v: k > mk(hojeISO) ? null : soma(emissoes.filter(e => mk(e.data_negociacao) === k), 'lucro_bruto') }; });
}
export function escala(valores) {
  const mx = Math.max(0, ...valores), mn = Math.min(0, ...valores), faixa = (mx - mn) || 1000, b = Math.pow(10, Math.floor(Math.log10(faixa / 3)));
  const passo = [1, 2, 2.5, 5, 10].map(x => x * b).find(p => faixa / p <= 4) || 10 * b;
  const T = []; for (let t = Math.floor(mn / passo) * passo; t < mx + passo - 1e-6 || T.length < 2; t += passo) T.push(Math.round(t * 100) / 100);
  return T;
}
export const alvoMeta = (empresa, lucro) => {
  const M = ['lucro_meta1', 'lucro_meta2', 'lucro_meta3', 'lucro_meta4'].map((c, i) => ({ n: i + 1, v: Number((empresa || {})[c]) || 0 })).filter(x => x.v > 0);
  return M.find(x => lucro < x.v) || M[M.length - 1] || null;
};
// Porcentagens inteiras que sempre somam 100.
export function porcentos(V) {
  const t = V.reduce((a, b) => a + b, 0); if (!(t > 0)) return V.map(() => 0);
  const R = V.map((v, i) => ({ i, f: Math.floor(v / t * 100), r: v / t * 100 % 1 })); let falta = 100 - R.reduce((a, x) => a + x.f, 0);
  R.slice().sort((a, b) => b.r - a.r).forEach(x => { if (falta > 0) { x.f++; falta--; } });
  return R.map(x => x.f);
}
// Entradas: vendas pagas (com a data do recebimento, quando foi registrada). Saídas: fornecedores e contas pagas, na data do pagamento.
export function movimentos({ emissoes, recebimentos, pagos, mes }) {
  const L = [], porVenda = {}; (recebimentos || []).forEach(r => (porVenda[r.emissao_id] = porVenda[r.emissao_id] || []).push(r));
  const nome = (e) => [e.comprador, e.sobrenome].filter(Boolean).join(' ') || e.produto || e.servico || 'Venda';
  emissoes.forEach(e => {
    const R = porVenda[e.id];
    if (R) R.forEach(r => L.push({ t: nome(e), d: 'recebido em ' + ddmmm(r.recebido_em) + (r.forma ? ' · ' + r.forma : ''), em: String(r.recebido_em), v: +r.valor || 0 }));
    else if (e.pago && (+e.valor_receber || 0) > 0) L.push({ t: nome(e), d: 'venda de ' + ddmmm(e.data_negociacao) + ', paga', em: String(e.data_negociacao), v: +e.valor_receber });
    if (e.pago_fornecedor && e.pago_fornecedor_em && (+e.custo || 0) > 0) L.push({ t: e.fornecedor || 'Fornecedor', d: 'fornecedor · pago em ' + ddmmm(dataLocal(e.pago_fornecedor_em)), em: dataLocal(e.pago_fornecedor_em), v: -e.custo });
  });
  (pagos || []).forEach(x => { const em = dataLocal(x.pago.pago_em); L.push({ t: x.titulo, d: 'pago em ' + ddmmm(em), em, v: -(+x.pago.valor || x.valor || 0) }); });
  return L.filter(x => mk(x.em) === mes && x.v).sort((a, b) => b.em.localeCompare(a.em));
}
function dataLocal(s) { s = String(s); if (s.length <= 10) return s; const d = new Date(s); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }

/* ---------- desenho ---------- */
const CORES = ['var(--rs-ouro)', 'var(--verde-2)', 'rgba(27,67,50,.62)', 'rgba(27,67,50,.36)', 'rgba(27,67,50,.2)'];
const val = (t) => `<span class="cb-valor">${t}</span>`;
const varia = (n, txt) => n === null ? '' : `<span class="rs-var"><b>${n > 0 ? '▲ ' : n < 0 ? '▼ ' : ''}${Math.abs(n)}%</b> ${txt}</span>`;

// fase 6: uma frase no alto do Resultado com o mês inteiro: vendido, lucro da empresa, falta receber e falta pagar
const fraseTxt = ({ brl, rec, res, receber, pagar, quando }) => `${quando ? 'Em ' + quando + ': ' : ''}vendido ${val(brl(rec))}, lucro da empresa ${val(res < 0 ? '− ' + brl(-res) : brl(res))}${receber != null ? `, falta receber ${val(brl(receber))}` : ''}${pagar != null ? ` e falta pagar ${val(brl(pagar))}` : ''}.`;
let QUANDO = '';
export function frase(el, o) { if (el) el.innerHTML = fraseTxt({ ...o, quando: QUANDO }); }
export function topo({ brl, lb, rec, res, quando, n, comp, verReceber, verPagar }) {
  QUANDO = quando || '';
  return `${res != null ? `<p class="rs-frase" id="rsFrase">${fraseTxt({ brl, rec, res, quando })}</p>` : ''}<div class="rs-kpis">
    <section class="rs-card rs-hero"><div class="rs-l"><span>Lucro bruto <small>venda menos custo</small></span>${comp ? varia(comp.lucro, comp.txt) : ''}</div><div class="rs-v1">${val(brl(lb))}</div></section>
    <button type="button" class="rs-card rs-bt rs-vend" id="dreVendas"><span class="rs-l">Vendido</span><span class="rs-v">${val(brl(rec))}</span><span class="rs-d">${n} ${n === 1 ? 'emissão' : 'emissões'}${comp && comp.vendas !== null ? ' · ' + varia(comp.vendas, comp.txt) : ''}</span></button>
    ${verReceber ? '<button type="button" class="rs-card rs-bt" id="rsReceber"><span class="rs-l">A receber hoje</span><span class="rs-v">…</span><span class="rs-d">somando</span></button>' : ''}
    ${verPagar ? '<button type="button" class="rs-card rs-bt" id="rsPagar"><span class="rs-l">A pagar hoje</span><span class="rs-v">…</span><span class="rs-d">somando</span></button>' : ''}
  </div>`;
}
export function barraMeta(meta, lb, brl) {
  const p = Math.max(0, Math.floor(lb / meta.v * 100));
  return `<div class="rs-barra" role="img" aria-label="${p}% da meta ${meta.n}"><i style="width:${Math.min(100, p)}%"></i></div><div class="rs-d">${p}% da Meta ${meta.n}. ${lb < meta.v ? 'Faltam ' + val(brl(meta.v - lb)) : 'Meta batida'}</div>`;
}
export function preencher(el, valor, txt, alerta) {
  if (!el) return;
  el.querySelector('.rs-v').innerHTML = valor === null ? '<small>não carregou</small>' : val(valor);
  const d = el.querySelector('.rs-d'); d.textContent = txt; d.classList.toggle('alerta', !!alerta);
}

const W = 600, H = 220;
export function grafico(S) {
  const T = escala(S.filter(x => x.v !== null).map(x => x.v)), a = T[0], z = T[T.length - 1], Y = (v) => 8 + (H - 16) * (1 - (v - a) / (z - a)), X = (i) => W / 12 * (i + .5);
  const P = S.map((x, i) => x.v === null ? null : [X(i), Y(x.v)]).filter(Boolean), pts = P.map(p => p.map(n => n.toFixed(1)).join(',')).join(' ');
  const rot = (t) => Math.abs(t) >= 1000 ? (t / 1000).toLocaleString('pt-BR') + ' mil' : t.toLocaleString('pt-BR');
  return `<section class="rs-card rs-graf"><h2 class="rs-h">Lucro bruto mês a mês</h2>
    <div class="rs-leit" id="rsLeit" aria-live="polite"></div>
    <div class="rs-plot"><div class="rs-eixo" aria-hidden="true">${T.map(t => `<span style="top:${(Y(t) / H * 100).toFixed(2)}%">${rot(t)}</span>`).join('')}</div>
      <div class="rs-area"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${T.map(t => `<line x1="0" x2="${W}" y1="${Y(t)}" y2="${Y(t)}" class="rs-grade"/>`).join('')}
        ${P.length > 1 ? `<polygon points="${P[0][0]},${Y(0)} ${pts} ${P[P.length - 1][0]},${Y(0)}" class="rs-fundo"/><polyline points="${pts}" class="rs-linha"/>` : ''}</svg>
        <i class="rs-guia" id="rsGuia"></i><i class="rs-pt" id="rsPt"></i>
        <div class="rs-meses">${S.map((x, i) => `<button type="button" data-rsm="${i}" ${x.v === null ? 'disabled' : ''} data-x="${((i + .5) / 12 * 100).toFixed(2)}" data-y="${x.v === null ? '' : (Y(x.v) / H * 100).toFixed(2)}" aria-label="${MESES[i]}"><span class="rs-mc">${MESES[i]}</span><span class="rs-mi">${MESES[i][0]}</span></button>`).join('')}</div></div></div></section>`;
}
export function ligarGrafico(P, S, sel, brl, abrirMes) {
  const pl = P.querySelector('.rs-area'); if (!pl) return;
  const mostrar = (i) => {
    const b = pl.querySelector(`[data-rsm="${i}"]`), x = S[i]; if (!b || x.v === null) return;
    pl.querySelectorAll('[data-rsm]').forEach(y => { y.classList.toggle('on', y === b); y.setAttribute('aria-pressed', y === b); });
    P.querySelector('#rsGuia').style.left = P.querySelector('#rsPt').style.left = b.dataset.x + '%'; P.querySelector('#rsPt').style.top = `calc((100% - 34px) * ${b.dataset.y / 100})`;
    P.querySelector('#rsLeit').innerHTML = `<span>${MESES[i]} ${x.k.slice(0, 4)} <b>${val(brl(x.v))}</b></span>${i === sel ? '' : `<button type="button" id="rsAbrir">Abrir ${MESES[i].toLowerCase()} ›</button>`}`;
    const a = P.querySelector('#rsAbrir'); if (a) a.onclick = () => abrirMes(x.k);
  };
  pl.querySelectorAll('[data-rsm]').forEach(b => b.onclick = () => mostrar(+b.dataset.rsm));
  let ult = sel; if (ult === null || !S[ult] || S[ult].v === null) { ult = S.map(x => x.v !== null).lastIndexOf(true); }
  mostrar(ult);
}

// itens: [nome, valor positivo = desconto, linha do DRE que abre]
export function liquido({ brl, lb, itens, res }) {
  const I = itens.filter(x => Math.abs(x[1]) > .004), pos = I.map(x => Math.max(0, x[1])), tot = pos.reduce((a, b) => a + b, 0), pc = porcentos(pos), desc = I.reduce((t, x) => t + Math.max(0, x[1]), 0); // outras receitas (valor negativo) somam, não descontam
  const r = 74, c = 2 * Math.PI * r, gap = pos.filter(v => v > 0).length > 1 ? 3 : 0; let o = 0;
  const arcos = tot > 0 ? pos.map((v, i) => { const L = c * v / tot, g = Math.min(gap, L / 2), s = v ? `<circle cx="95" cy="95" r="${r}" style="stroke:${CORES[i % CORES.length]}" stroke-dasharray="${(L - g).toFixed(2)} ${(c - L + g).toFixed(2)}" stroke-dashoffset="${(-o).toFixed(2)}"/>` : ''; o += L; return s; }).join('') : '';
  const sinal = (v) => v < 0 ? '+ ' + brl(-v) : '− ' + brl(v);
  return `<section class="rs-card rs-liq"><h2 class="rs-h">Do lucro bruto ao lucro da empresa</h2>
    <div class="rs-par"><span>Lucro bruto</span><b>${val(brl(lb))}</b></div>
    ${arcos ? `<div class="rs-rosca"><svg viewBox="0 0 190 190" aria-hidden="true">${arcos}</svg><div><span>Descontos</span><b>${val(brl(desc))}</b></div></div>` : ''}
    ${I.length ? I.map(([n, v, k], i) => `<button type="button" class="rs-it" data-rsk="${k}"><i style="background:${CORES[i % CORES.length]}"></i><span>${n}</span><b>${val(sinal(v))}</b><small>${v > 0 ? pc[i] + '%' : ''}</small></button>`).join('') : '<div class="vazio">Nenhum desconto no período.</div>'}
    <div class="rs-tot ${res < 0 ? 'neg' : ''}"><span>Lucro da empresa</span><b>${val(res < 0 ? '− ' + brl(-res) : brl(res))}</b></div></section>`;
}

let FILTRO = 'Tudo', TODAS = false, MES_MOV = '';
export const movCaixa = (mes) => { if (MES_MOV !== mes) { MES_MOV = mes; FILTRO = 'Tudo'; TODAS = false; } return '<section class="rs-card rs-mov" id="rsMov"><h2 class="rs-h">Últimas movimentações</h2><div class="vazio">Carregando...</div></section>'; };
export function desenharMov(el, L, brl2, esc) {
  if (!el) return;
  const F = L.filter(x => FILTRO === 'Tudo' || (FILTRO === 'Entrou') === (x.v > 0)), V = TODAS ? F : F.slice(0, 5);
  el.innerHTML = `<div class="rs-movcab"><h2 class="rs-h">Últimas movimentações</h2><div class="rs-filtro">${['Tudo', 'Entrou', 'Saiu'].map(f => `<button type="button" data-rsf="${f}" aria-pressed="${f === FILTRO}" class="${f === FILTRO ? 'on' : ''}">${f}</button>`).join('')}</div></div>
    ${V.length ? V.map(x => `<div class="rs-ml ${x.v < 0 ? 'sai' : ''}"><i aria-hidden="true">${x.v < 0 ? '↗' : '↙'}</i><span><b>${esc(x.t)}</b><small>${esc(x.d)}</small></span><strong>${val((x.v < 0 ? '− ' : '+ ') + brl2(Math.abs(x.v)))}</strong></div>`).join('') : '<div class="vazio">Nada neste mês.</div>'}
    ${F.length > 5 ? `<button type="button" class="rs-mais">${TODAS ? 'Ver menos' : 'Ver todas (' + F.length + ')'}</button>` : ''}`;
  const de = () => desenharMov(el, L, brl2, esc);
  el.querySelectorAll('[data-rsf]').forEach(b => b.onclick = () => { FILTRO = b.dataset.rsf; TODAS = false; de(); });
  const m = el.querySelector('.rs-mais'); if (m) m.onclick = () => { TODAS = !TODAS; de(); };
}
