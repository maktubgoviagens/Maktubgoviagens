// Maktub Go: afiliados (quem indica clientes) e as comissões da Gestão de Milhas.
// Só a administração abre esta tela. Ser afiliado nunca dá acesso ao app: o portal do afiliado é /afiliado/.
// Afiliado é quem já indicou alguém (origem de indicação na ficha) ou quem tem linha na tabela afiliados (sql/005-portal-afiliado.sql).
// A comissão nasce e muda de status só no banco (gatilhos e funções do 005). Esta tela lê; as ações chamam as funções da administração.

const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const r2 = (x) => Math.round(x * 100) / 100;
const CANAIS_IND = ['indicacao_cliente', 'indicacao_parceiro'];

// ---------- rota: #afiliados ----------
// #afiliados (lista) · #afiliados/comissoes (todas as comissões)
let VISTA = 'lista', PID = null, BUSCA = '', CO_FILTRO = 'abertas';
export function rota(h) { VISTA = 'lista'; PID = null; if (h[1] === 'comissoes') VISTA = 'comissoes'; else if (h[1]) { PID = h[1]; VISTA = 'ficha'; } }
export function hash() { return VISTA === 'comissoes' ? '/comissoes' : VISTA === 'ficha' && PID ? '/' + PID : ''; }
export function abrir(id) { PID = id || null; VISTA = id ? 'ficha' : 'lista'; }
export function verComissoes() { PID = null; VISTA = 'comissoes'; }

// ---------- dados ----------
let CACHE = null;
export function limparCache() { CACHE = null; }
async function carregar(X) {
  if (CACHE && Date.now() - CACHE.em < 30000) return CACHE;
  const sb = X.sb;
  const [C, cfg, af, pg, co, li, ct] = await Promise.all([
    X.IND.carregarDados(X),
    sb.from('afiliados_config').select('socios_pessoas,faixa_12k_min,regulamento_versao').eq('id', 1).maybeSingle(),
    sb.from('afiliados').select('*').limit(5000),
    // só para saber se está ativo; os dados aparecem na ficha
    sb.from('afiliado_pagamento').select('pessoa_id,cpf,cnpj,pix_chave').limit(5000),
    sb.from('afiliado_comissoes').select('*').order('criado_em', { ascending: false }).limit(20000),
    sb.from('afiliado_liberacoes').select('*').order('parcela').limit(20000),
    // forma e parcelas do contrato: o Pix parcelado libera parcela por parcela
    sb.from('contratos').select('id,pessoa_id,status,assinado_em,valor_total,forma_pagamento,parcelas').limit(5000)
  ]);
  const erro = [cfg, af, pg, co, li].find(q => q.error);
  CACHE = {
    C, erro: erro ? erro.error.message : null,
    cfg: cfg.data || { socios_pessoas: [] },
    afiliados: af.data || [], pagamento: pg.data || [], comissoes: co.data || [], liberacoes: li.data || [], contratos: ct.data || [],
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
  .afi-pagar{font:500 22px 'Cormorant Garamond',serif;color:var(--verde);white-space:nowrap;font-variant-numeric:lining-nums}
  .afi-tabw{display:none;overflow-x:auto;background:var(--branco);border:1px solid var(--linha);border-radius:12px;margin-top:12px}
  .afi-tab{width:100%;border-collapse:collapse;font-size:16px}
  .afi-tab th{font-weight:500;font-size:14px;color:var(--tinta-2);text-align:right;padding:12px 10px;border-bottom:1px solid var(--linha);white-space:nowrap}
  .afi-tab td{text-align:right;padding:12px 10px;border-bottom:1px solid var(--linha);white-space:nowrap}
  .afi-tab tr:last-child td{border-bottom:0}
  .afi-tab th:first-child,.afi-tab td:first-child{text-align:left;white-space:normal}
  .afi-tab td.n button{color:var(--verde);font-weight:600;background:none;border:0;padding:0;font:inherit;cursor:pointer;text-align:left}
  .afi-tab td .tag{margin:0 0 0 6px}
  @media(min-width:900px){.afi-tabw{display:block}.lista.afi-cards{display:none}}
  .afi-co{border-radius:12px}
  .afi-co .afi-info{font-size:16px;color:var(--tinta-2);margin-top:6px;line-height:1.45}
  .afi-co s{color:var(--tinta-3);font-size:18px}
  .afi-motivo{font-size:16px;margin-top:8px;padding:8px 10px;background:#faf3df;color:var(--dourado);border-radius:12px}
  .afi-libs{margin-top:8px}.afi-libs .lin{align-items:flex-start}.afi-libs .lin small{display:block;font-size:14px;color:var(--tinta-3);margin-top:2px}.afi-libs .lin span:last-child{white-space:nowrap;color:var(--verde);font-weight:600}
  .afi-acao{margin-top:10px}.afi-acao>summary{cursor:pointer;font-size:16px;color:var(--verde);padding:6px 0}
  .afi-form{display:grid;gap:8px;margin-top:8px}
  .afi-form input{border:1px solid var(--linha);border-radius:12px;padding:10px 12px;font:16px Jost,sans-serif;width:100%;background:var(--branco)}
  .afi-form .ac-sec{margin-top:0}.afi-nao{color:var(--alerta)!important}
  .afi-colista{display:grid;gap:10px}@media(min-width:900px){.afi-colista{grid-template-columns:1fr 1fr}}
  .seg#afiSeg button{text-transform:none;letter-spacing:0;font-size:16px}
  `;
  document.head.appendChild(s);
}
const tagsDe = (x) => [x.equipe && '<span class="tag ouro">Equipe</span>', x.socio ? '<span class="tag">Sócio, sem comissão</span>' : x.ativo ? '<span class="tag ok">Ativo</span>' : '<span class="tag">Não ativo</span>'].filter(Boolean).join('');
const pct = (a, b) => b ? Math.round(a / b * 100) + '%' : '-';
const ABERTAS = ['prevista', 'aguardando_nota', 'liberada'];
const seg = (atual, A) => { const n = (A.comissoes || []).filter(c => ABERTAS.includes(c.status)).length;
  return `<div class="seg" id="afiSeg" style="margin-top:14px"><button type="button" data-v="lista" class="${atual === 'lista' ? 'on' : ''}">Afiliados</button><button type="button" data-v="comissoes" class="${atual === 'comissoes' ? 'on' : ''}">Comissões${n ? ' · ' + n + ' em aberto' : ''}</button></div>`; };
const ligarSeg = (P, X) => { const s = P.querySelector('#afiSeg'); if (s) s.onclick = (e) => { const b = e.target.closest('[data-v]'); if (!b || b.classList.contains('on')) return; X.irAfiliados(() => { b.dataset.v === 'comissoes' ? verComissoes() : abrir(null); }); }; };

// ---------- vida da comissão ----------
// prevista (nasceu no contrato assinado) · aguardando_nota (cliente pagou, falta a nota) · liberada (nota recebida, entra no pagamento da sexta)
// paga (com comprovante) · cancelada (parcela não paga ou contrato cancelado em até 7 dias) · zerada (sem comissão em dobro, com motivo)
export const STATUS = { prevista: ['Prevista', ''], aguardando_nota: ['Esperando a nota', 'ouro'], liberada: ['Liberada para pagar', 'ok'], paga: ['Paga', 'ok'], cancelada: ['Cancelada', 'alerta'], zerada: ['Zerada', 'alerta'] };
export const ST_LIB = { aguardando_nota: 'esperando a nota', liberada: 'nota recebida, pagamento previsto', paga: 'paga', cancelada: 'cancelada' };
const dBR = (s) => s ? new Date(String(s).slice(0, 10) + 'T12:00:00').toLocaleDateString('pt-BR') : '';
const hojeIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const pixParcelado = (k) => k && k.forma_pagamento === 'pix' && +k.parcelas > 1;
// uma comissão em texto: tipo, cliente, contrato, valor, status, motivo e cada parte liberada
export function htmlComissao(X, A, c, opt = {}) {
  const { esc, brl2 } = X, porId = new Map((X.D.pessoas || []).map(p => [p.id, p]));
  const nome = (id) => (porId.get(id) || {}).nome || 'ficha não encontrada';
  const k = (A.contratos || []).find(x => x.id === c.contrato_id);
  const L = (A.liberacoes || []).filter(l => l.comissao_id === c.id).sort((a, b) => a.parcela - b.parcela);
  const [st, cls] = STATUS[c.status] || [c.status, ''];
  const forma = k ? (pixParcelado(k) ? `Pix em ${k.parcelas}x` : k.forma_pagamento === 'cartao' ? 'cartão' + (+k.parcelas > 1 ? ' em ' + k.parcelas + 'x' : '') : k.forma_pagamento === 'pix' ? 'Pix à vista' : k.forma_pagamento || '') : '';
  return `<div class="card afi-co" data-co="${esc(c.id)}">
    <div class="cab"><div class="nome">${opt.semAfiliado ? (c.tipo === 'direta' ? 'Comissão direta' : 'Comissão indireta') : esc(nome(c.afiliado_pessoa_id))}</div>
      <span class="afi-pagar">${c.valor_original != null && +c.valor_original !== +c.valor ? `<s>${brl2(c.valor_original)}</s> ` : ''}${brl2(c.valor)}</span></div>
    <div class="afi-tags"><span class="tag ${cls}">${st}</span>${c.origem === 'retroativa' ? '<span class="tag">Aprovada à mão</span>' : ''}</div>
    <div class="afi-info">${opt.semAfiliado ? '' : (c.tipo === 'direta' ? 'Direta' : 'Indireta') + ' · '}cliente ${esc(nome(c.cliente_pessoa_id))}${c.tipo === 'indireta' && c.via_pessoa_id ? ', via ' + esc(nome(c.via_pessoa_id)) : ''}<br>
      ${c.contrato_tipo === 'renovacao' ? 'Renovação' : 'Contrato novo'} na faixa ${esc(c.faixa)}${forma ? ' · ' + esc(forma) : ''} · nasceu em ${dBR(c.criado_em)}</div>
    ${c.motivo ? `<div class="afi-motivo">${esc(c.motivo)}</div>` : ''}
    ${L.length ? `<div class="afi-libs">${L.map(l => `<div class="lin"><span>${l.parcelas > 1 ? `Parcela ${l.parcela} de ${l.parcelas}` : 'Valor inteiro'} · cliente pagou em ${dBR(l.cliente_pagou_em)}<small>${esc(ST_LIB[l.status] || l.status)}${l.status === 'paga' ? ' em ' + dBR(l.pago_em) : l.data_prevista && l.status !== 'cancelada' ? ' para ' + dBR(l.data_prevista) : ''}${l.motivo ? ' · ' + esc(l.motivo) : ''}</small></span><span>${brl2(l.status === 'paga' && l.pago_valor != null ? l.pago_valor : l.valor)}</span></div>`).join('')}</div>`
      : c.status === 'prevista' ? `<div class="sub">Libera quando o cliente pagar${pixParcelado(k) ? ', uma parte por parcela marcada como paga' : ''}.</div>` : ''}
    ${X.ADMIN && c.status === 'prevista' && !opt.semAcoes ? `<details class="afi-acao"><summary>Corrigir o valor</summary>
      <div class="afi-form"><label class="fl"><span>Valor certo (R$)</span><input type="number" step="0.01" min="0" class="afi-val" value="${+c.valor}"></label>
      <label class="fl"><span>Motivo</span><input type="text" class="afi-mot" maxlength="200" placeholder="Por que o valor muda"></label>
      <button type="button" class="ac-sec" data-corrigir="${esc(c.id)}">Salvar o valor corrigido</button>
      <div class="sub">O valor anterior fica guardado e o motivo aparece para o afiliado.</div></div></details>` : ''}
  </div>`;
}
// liga os botões de corrigir valor
export function ligarComissoes(P, X, depois) {
  P.querySelectorAll('[data-corrigir]').forEach(b => b.onclick = async () => {
    const box = b.closest('.afi-form'), v = +box.querySelector('.afi-val').value, m = box.querySelector('.afi-mot').value.trim();
    if (!(v >= 0) || !m) { X.aviso('Escreva o valor e o motivo.'); return; }
    b.disabled = true;
    const { error } = await X.sb.rpc('afiliado_corrigir_valor', { p_comissao: b.dataset.corrigir, p_valor: v, p_motivo: m });
    b.disabled = false;
    if (error) { X.aviso(X.limparTec('Não corrigiu: ' + error.message)); return; }
    X.aviso('Valor corrigido.'); limparCache(); depois();
  });
}

async function telaComissoes(P, X, A, R) {
  const { $, esc, brl2 } = X;
  const CO = A.comissoes || [], LI = A.liberacoes || [];
  const somaLib = (st) => LI.filter(l => l.status === st).reduce((t, l) => t + (+l.valor || 0), 0);
  const ano = String(new Date().getFullYear());
  const pagasAno = LI.filter(l => l.status === 'paga' && String(l.pago_em || '').startsWith(ano)).reduce((t, l) => t + (+(l.pago_valor != null ? l.pago_valor : l.valor) || 0), 0);
  const previsto = CO.filter(c => ABERTAS.includes(c.status)).reduce((t, c) => t + Math.max(0, (+c.valor || 0) - LI.filter(l => l.comissao_id === c.id && l.status !== 'cancelada').reduce((a, l) => a + (+l.valor || 0), 0)), 0);
  const FILTROS = [['abertas', 'Em aberto', c => ABERTAS.includes(c.status)], ['pagas', 'Pagas', c => c.status === 'paga'], ['fora', 'Canceladas e zeradas', c => c.status === 'cancelada' || c.status === 'zerada'], ['todas', 'Todas', () => true]];
  const f = FILTROS.find(x => x[0] === CO_FILTRO) || FILTROS[0];
  const L = CO.filter(f[2]);
  // Pix parcelado: a equipe marca cada parcela que o cliente pagou (vale para todas as comissões do contrato)
  const porId = new Map((X.D.pessoas || []).map(p => [p.id, p]));
  const parc = (A.contratos || []).filter(k => pixParcelado(k) && CO.some(c => c.contrato_id === k.id && ['prevista', 'aguardando_nota', 'liberada'].includes(c.status) && +c.valor > 0)).map(k => {
    const feitas = new Set(LI.filter(l => CO.some(c => c.id === l.comissao_id && c.contrato_id === k.id)).map(l => l.parcela));
    let n = 1; while (feitas.has(n) && n <= k.parcelas) n++;
    return { k, n, nome: (porId.get(k.pessoa_id) || {}).nome || 'Cliente' };
  }).filter(x => x.n <= x.k.parcelas);
  P.innerHTML = `<button class="voltar" id="voltar">‹ Mais</button><h1 class="titulo" style="margin-top:6px">Afiliados <em>e indicações</em></h1>
    ${seg('comissoes', A)}
    <div class="numeros afi-num4">
      <div class="num"><div class="l">Previsto</div><div class="v">${brl2(previsto)}</div><div class="d">libera quando o cliente pagar</div></div>
      <div class="num"><div class="l">Esperando a nota</div><div class="v">${brl2(somaLib('aguardando_nota'))}</div><div class="d">o afiliado envia pelo portal</div></div>
      <div class="num"><div class="l">Liberado para pagar</div><div class="v">${brl2(somaLib('liberada'))}</div><div class="d">nota recebida</div></div>
      <div class="num"><div class="l">Pago em ${ano}</div><div class="v">${brl2(pagasAno)}</div><div class="d">com comprovante</div></div>
    </div>
    ${parc.length ? `<div class="secao">Pix parcelado · marque as parcelas pagas</div>${parc.map(x => `<div class="card afi-co" data-parc="${esc(x.k.id)}" data-n="${x.n}">
      <div class="cab"><div class="nome">${esc(x.nome)}</div><span class="tag">Parcela ${x.n} de ${x.k.parcelas}</span></div>
      <div class="afi-info">Contrato de ${brl2(x.k.valor_total)} no Pix em ${x.k.parcelas}x. Cada parcela paga libera a parte dela da comissão.</div>
      <div class="afi-form"><label class="fl"><span>Dia em que o cliente pagou a parcela ${x.n}</span><input type="date" class="afi-dt" value="${hojeIso()}" max="${hojeIso()}"></label>
      <button type="button" class="ac-sec" data-pg="1">A parcela ${x.n} foi paga</button>
      <button type="button" class="ac-sec afi-nao" data-pg="0">A parcela ${x.n} não foi paga</button></div></div>`).join('')}` : ''}
    <div class="chips" id="afiFiltro" style="margin-top:14px;flex-wrap:wrap">${FILTROS.map(([k, l, t]) => `<button type="button" data-f="${k}" class="${f[0] === k ? 'on' : ''}">${l} · ${CO.filter(t).length}</button>`).join('')}</div>
    <div class="lista afi-colista">${L.length ? L.map(c => htmlComissao(X, A, c)).join('') : `<div class="vazio">${CO.length ? 'Nenhuma comissão neste filtro.' : 'Nenhuma comissão ainda. Ela nasce quando um contrato de Gestão de quem foi indicado é assinado.'}</div>`}</div>
    <div class="sub">Comissão de afiliado existe só na Gestão de Milhas: nasce no contrato assinado, libera quando o cliente paga e é paga na primeira sexta-feira depois de 30 dias do pagamento, se a nota fiscal já tiver chegado. Nada é apagado: o que sai muda de status, com o motivo.</div>`;
  $('voltar').onclick = () => X.voltarA('mais');
  ligarSeg(P, X);
  $('afiFiltro').onclick = (e) => { const b = e.target.closest('[data-f]'); if (b) { CO_FILTRO = b.dataset.f; telaComissoes(P, X, A, R); } };
  ligarComissoes(P, X, () => tela(P, X));
  P.querySelectorAll('[data-parc]').forEach(card => card.querySelectorAll('[data-pg]').forEach(b => b.onclick = async () => {
    const k = card.dataset.parc, n = +card.dataset.n, pagou = b.dataset.pg === '1', dt = card.querySelector('.afi-dt').value;
    if (pagou && !dt) { X.aviso('Escolha o dia em que o cliente pagou.'); return; }
    if (!pagou && !await window.pergunta(`Confirmar que a parcela ${n} não foi paga? O restante das comissões deste contrato é cancelado. O que já foi liberado continua valendo.`, { sim: 'Confirmar' })) return;
    card.querySelectorAll('button').forEach(x => x.disabled = true);
    const { error } = pagou ? await X.sb.rpc('afiliado_parcela_paga', { p_contrato: k, p_parcela: n, p_pagou_em: dt }) : await X.sb.rpc('afiliado_parcela_nao_paga', { p_contrato: k, p_parcela: n });
    if (error) { card.querySelectorAll('button').forEach(x => x.disabled = false); X.aviso(X.limparTec('Não salvou: ' + error.message)); return; }
    X.aviso(pagou ? `Parcela ${n} marcada como paga. A parte dela foi liberada.` : 'Restante cancelado, com o motivo.');
    limparCache(); tela(P, X);
  }));
}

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
  if (VISTA === 'comissoes') return telaComissoes(P, X, A, R);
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
    ${seg('lista', A)}
    <label class="afi-busca"><input type="search" id="afiBusca" placeholder="Buscar afiliado pelo nome" value="${esc(BUSCA)}" autocomplete="off" aria-label="Buscar afiliado pelo nome"></label>
    <div class="sub">Ordenados por quantas indicações fecharam. Comissão de afiliado existe só na Gestão de Milhas.</div>
    <div id="afiLista">${corpo(X, L)}</div>`;
  $('voltar').onclick = () => X.voltarA('mais');
  ligarSeg(P, X);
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

// ---------- Financeiro: linha "Comissões de afiliados a pagar" (só a administração) ----------
export async function aPagar(sb) {
  const { data, error } = await sb.from('afiliado_liberacoes').select('valor,status').in('status', ['liberada', 'aguardando_nota']).limit(20000);
  if (error) return null;
  const L = data || [];
  return { n: L.length, total: r2(L.reduce((t, l) => t + (+l.valor || 0), 0)), comNota: r2(L.filter(l => l.status === 'liberada').reduce((t, l) => t + (+l.valor || 0), 0)) };
}
