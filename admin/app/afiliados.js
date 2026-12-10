// Maktub Go: afiliados (quem indica clientes) e as comissões da Gestão de Milhas.
// Só a administração abre esta tela. Ser afiliado nunca dá acesso ao app: o portal do afiliado é /afiliado/.
// Afiliado é quem já indicou alguém (origem de indicação na ficha) ou quem tem linha na tabela afiliados (sql/005-portal-afiliado.sql).
// A comissão nasce e muda de status só no banco (gatilhos e funções do 005). Esta tela lê; as ações chamam as funções da administração.

const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const r2 = (x) => Math.round(x * 100) / 100;
const CANAIS_IND = ['indicacao_cliente', 'indicacao_parceiro'];

// ---------- rota: #afiliados ----------
// #afiliados (lista) · #afiliados/comissoes (todas as comissões) · #afiliados/pagamentos (pagamentos da semana) · #afiliados/<pessoa> (ficha)
let VISTA = 'lista', PID = null, BUSCA = '', CO_FILTRO = 'abertas';
export function rota(h) { VISTA = 'lista'; PID = null; if (h[1] === 'comissoes' || h[1] === 'pagamentos') VISTA = h[1]; else if (h[1]) { PID = h[1]; VISTA = 'ficha'; } }
export function hash() { return VISTA === 'comissoes' || VISTA === 'pagamentos' ? '/' + VISTA : VISTA === 'ficha' && PID ? '/' + PID : ''; }
export function verPagamentos() { PID = null; VISTA = 'pagamentos'; }
export function abrir(id) { PID = id || null; VISTA = id ? 'ficha' : 'lista'; }
export function verComissoes() { PID = null; VISTA = 'comissoes'; }

// ---------- dados ----------
let CACHE = null;
export function limparCache() { CACHE = null; }
async function carregar(X) {
  if (CACHE && Date.now() - CACHE.em < 30000) return CACHE;
  const sb = X.sb;
  const [C, cfg, af, pg, co, li, ct, nt, mt, rg] = await Promise.all([
    X.IND.carregarDados(X),
    sb.from('afiliados_config').select('socios_pessoas,faixa_12k_min,regulamento_versao').eq('id', 1).maybeSingle(),
    sb.from('afiliados').select('*').limit(5000),
    // dados de pagamento: só a administração lê (RLS do 005)
    sb.from('afiliado_pagamento').select('*').limit(5000),
    sb.from('afiliado_comissoes').select('*').order('criado_em', { ascending: false }).limit(20000),
    sb.from('afiliado_liberacoes').select('*').order('parcela').limit(20000),
    // forma e parcelas do contrato: o Pix parcelado libera parcela por parcela
    sb.from('contratos').select('id,pessoa_id,cliente_id,status,assinado_em,valor_total,forma_pagamento,parcelas,cortesia:dados->cortesia').limit(5000),
    sb.from('afiliado_notas').select('*').order('enviada_em', { ascending: false }).limit(5000),
    sb.from('afiliado_metas').select('*').is('arquivado_em', null).order('inicio', { ascending: false }).limit(5000),
    sb.from('afiliado_regras').select('*').order('vigente_desde', { ascending: false }).limit(500)
  ]);
  const erro = [cfg, af, pg, co, li].find(q => q.error);
  CACHE = {
    C, erro: erro ? erro.error.message : null,
    cfg: cfg.data || { socios_pessoas: [] },
    afiliados: af.data || [], pagamento: pg.data || [], comissoes: co.data || [], liberacoes: li.data || [], contratos: ct.data || [], notas: nt.data || [], metas: mt.data || [], regras: rg.data || [],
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
  .seg#afiSeg button,.seg#afiPer button{text-transform:none;letter-spacing:0;font-size:16px}
  .afi-bl{border-radius:12px}.afi-bl h2{margin-bottom:6px}
  .afi-bl .lin small,.afi-co .lin small{display:block;font-size:14px;color:var(--tinta-3);margin-top:2px}
  .afi-bl .lin .tag{margin-top:0}
  .afi-barra{height:8px;background:var(--creme-2);border-radius:999px;overflow:hidden;margin:2px 0 8px}.afi-barra i{display:block;height:100%;background:var(--verde)}
  .afi-mini{border:1px solid var(--linha);background:var(--branco);border-radius:999px;padding:4px 12px;font:14px Jost,sans-serif;color:var(--verde);cursor:pointer;margin-left:6px}
  .afi-form select{border:1px solid var(--linha);border-radius:12px;padding:10px 12px;font:16px Jost,sans-serif;width:100%;background:var(--branco)}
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
    ${X.ADMIN ? htmlRetro(X, A, R) : ''}
    <div class="sub">Comissão de afiliado existe só na Gestão de Milhas: nasce no contrato assinado, libera quando o cliente paga e é paga na primeira sexta-feira depois de 30 dias do pagamento, se a nota fiscal já tiver chegado. Nada é apagado: o que sai muda de status, com o motivo.</div>`;
  $('voltar').onclick = () => X.voltarA('mais');
  ligarSeg(P, X);
  $('afiFiltro').onclick = (e) => { const b = e.target.closest('[data-f]'); if (b) { CO_FILTRO = b.dataset.f; telaComissoes(P, X, A, R); } };
  ligarComissoes(P, X, () => tela(P, X));
  ligarRetro(P, X);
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
  if (VISTA === 'pagamentos') return telaPagamentos(P, X, A, R);
  if (VISTA === 'ficha' && PID) return telaFicha(P, X, A, R, PID);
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
    <div id="afiLista">${corpo(X, L)}</div>
    <button type="button" class="ac-sec" id="afiPag" style="margin-top:14px">Pagamentos da semana</button>`;
  $('voltar').onclick = () => X.voltarA('mais');
  ligarSeg(P, X);
  $('afiPag').onclick = () => X.irAfiliados(verPagamentos);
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

// ---------- contratos de antes: sem comissão automática, a administração aprova um por um ----------
const regraDe = (A, faixa, tipo) => (A.regras || []).filter(r => r.nivel === 'ouro' && r.faixa === faixa && r.tipo === tipo && String(r.vigente_desde) <= hojeIso())[0] || null;
function retroativos(X, A, R) {
  const socios = new Set((A.cfg && A.cfg.socios_pessoas) || []), com = new Set((A.comissoes || []).map(c => c.contrato_id));
  const lim = +((A.cfg && A.cfg.faixa_12k_min) || 12000);
  const ctr = (A.contratos || []);
  return ctr.filter(k => k.status === 'assinado' && !com.has(k.id) && !(k.cortesia === true || k.cortesia === 'true')).map(k => {
    const cli = R.porId.get(k.pessoa_id); if (!cli || !CANAIS_IND.includes(cli.origem_canal) || !cli.origem_indicado_por) return null;
    const a1 = R.porId.get(cli.origem_indicado_por); if (!a1 || a1.id === cli.id || socios.has(a1.id)) return null;
    const antes = ctr.some(o => o.id !== k.id && o.status === 'assinado' && o.pessoa_id === k.pessoa_id && String(o.assinado_em) < String(k.assinado_em));
    const tipo = antes ? 'renovacao' : 'novo', faixa = +k.valor_total >= lim ? '12k' : '7k', r = regraDe(A, faixa, tipo);
    const a2 = tipo === 'novo' && CANAIS_IND.includes(a1.origem_canal) && a1.origem_indicado_por && !socios.has(a1.origem_indicado_por) ? R.porId.get(a1.origem_indicado_por) : null;
    const x = R.lista.find(l => l.id === a1.id);
    return { k, cli, a1, a2, tipo, faixa, direta: r ? +r.direta : null, indireta: r && a2 ? +r.indireta : 0, ativo: !!(x && x.ativo), ativo2: !!(a2 && (R.lista.find(l => l.id === a2.id) || {}).ativo) };
  }).filter(Boolean);
}
function htmlRetro(X, A, R) {
  const { esc, brl2 } = X, L = retroativos(X, A, R);
  if (!L.length) return '';
  return `<div class="secao">Contratos de antes · aprovar um por um</div>
    <div class="sub" style="margin-top:0">Contratos de Gestão assinados sem comissão de afiliado. Nada é gerado sozinho: a comissão só nasce se você aprovar, e só para afiliado ativo (regulamento aceito, CPF ou CNPJ e Pix).</div>
    <div class="lista afi-colista">${L.map(x => `<div class="card afi-co" data-retro="${esc(x.k.id)}">
      <div class="cab"><div class="nome">${esc(x.cli.nome)}</div><span class="afi-pagar">${brl2(x.k.valor_total)}</span></div>
      <div class="afi-info">Contrato assinado em ${dBR(x.k.assinado_em)} · ${x.tipo === 'renovacao' ? 'renovação' : 'contrato novo'} na faixa ${x.faixa}<br>
        Indicado por <b>${esc(x.a1.nome)}</b>: comissão direta de ${x.direta != null ? brl2(x.direta) : 'valor da tabela'}${x.ativo ? '' : ' <span class="tag">Não ativo</span>'}
        ${x.a2 && x.indireta ? `<br>Indireta de ${brl2(x.indireta)} para <b>${esc(x.a2.nome)}</b>${x.ativo2 ? '' : ' <span class="tag">Não ativo</span>'}` : ''}</div>
      <button type="button" class="ac-sec" data-aprovar="${esc(x.k.id)}">Aprovar a comissão deste contrato</button></div>`).join('')}</div>`;
}
function ligarRetro(P, X) {
  P.querySelectorAll('[data-aprovar]').forEach(b => b.onclick = async () => {
    const nome = b.closest('[data-retro]').querySelector('.nome').textContent;
    if (!await window.pergunta(`Aprovar a comissão de afiliado do contrato de ${nome}? Ela segue a tabela de hoje e a regra de sempre (afiliado ativo, sem comissão em dobro).`, { sim: 'Aprovar' })) return;
    b.disabled = true;
    const { data, error } = await X.sb.rpc('afiliado_gerar_retroativa', { p_contrato: b.dataset.aprovar });
    b.disabled = false;
    if (error) { X.aviso(X.limparTec('Não aprovou: ' + error.message)); return; }
    if (!+data) { X.aviso('Nada foi gerado: o afiliado precisa estar ativo (regulamento, CPF ou CNPJ e Pix) e o contrato precisa seguir as regras.'); return; }
    X.aviso(+data === 1 ? 'Comissão aprovada.' : 'Comissões aprovadas.'); limparCache(); tela(P, X);
  });
}

// ---------- metas ----------
const PERIODOS = { mes: 'Mês', trimestre: 'Trimestre', ano: 'Ano' };
export function periodoMeta(per, ref = new Date()) {
  const y = ref.getFullYear(), m = ref.getMonth(), iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const ini = per === 'ano' ? new Date(y, 0, 1) : per === 'trimestre' ? new Date(y, m - m % 3, 1) : new Date(y, m, 1);
  const fim = per === 'ano' ? new Date(y, 11, 31) : per === 'trimestre' ? new Date(y, m - m % 3 + 3, 0) : new Date(y, m + 1, 0);
  const nome = per === 'ano' ? String(y) : per === 'trimestre' ? `${Math.floor(m / 3) + 1}º trimestre de ${y}` : ini.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  return { ini: iso(ini), fim: iso(fim), nome };
}
// progresso: indicações marcadas no período e contratos de Gestão assinados no período por quem essa pessoa indicou
export function progressoMeta(A, R, id, meta) {
  const per = periodoMeta(meta.periodo, new Date(meta.inicio + 'T12:00:00'));
  const noPer = (d) => { const s = String(d || '').slice(0, 10); return s >= per.ini && s <= per.fim; };
  const dir = R.filhos.get(id) || [];
  const ind = dir.filter(p => noPer(p.origem_definida_em || p.created_at)).length;
  const ids = new Set(dir.map(p => p.id));
  const ges = (A.contratos || []).filter(k => k.status === 'assinado' && ids.has(k.pessoa_id) && noPer(k.assinado_em)).length;
  return { per, ind, ges };
}
const barra = (v, m) => `<div class="afi-barra"><i style="width:${m ? Math.min(100, v / m * 100) : 0}%"></i></div>`;

// ---------- ficha do afiliado ----------
const mascara = (d, tipo) => { d = String(d || '').replace(/\D/g, ''); if (!d) return ''; return tipo === 'cnpj' ? `**.***.${d.slice(5, 8)}/${d.slice(8, 12)}-**` : `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`; };
const PIX = { cpf: 'CPF', cnpj: 'CNPJ', email: 'E-mail', telefone: 'Telefone', aleatoria: 'Chave aleatória' };
let META_FORM = false;
async function telaFicha(P, X, A, R, id) {
  const { $, esc, brl2 } = X;
  const p = R.porId.get(id);
  const topo = `<button class="voltar" id="voltar">‹ Afiliados</button>`;
  if (!p) { P.innerHTML = topo + '<div class="vazio">Ficha não encontrada.</div>'; $('voltar').onclick = () => X.irAfiliados(() => abrir(null)); return; }
  const x = R.lista.find(l => l.id === id) || { id, p, af: null, socio: ((A.cfg || {}).socios_pessoas || []).includes(id), equipe: false, ativo: false, indicou: 0, clientes: 0, fecharam: 0, gestao: 0, dir: [], redeL: [], aPagar: 0 };
  const af = x.af, pg = (A.pagamento || []).find(g => g.pessoa_id === id), notas = (A.notas || []).filter(n => n.pessoa_id === id);
  const CO = (A.comissoes || []).filter(c => c.afiliado_pessoa_id === id);
  const metaAtual = (A.metas || []).filter(m => m.pessoa_id === id).find(m => { const pe = periodoMeta(m.periodo, new Date(m.inicio + 'T12:00:00')); return hojeIso() >= pe.ini && hojeIso() <= pe.fim; });
  const prog = metaAtual ? progressoMeta(A, R, id, metaAtual) : null;
  const via = (q) => (R.porId.get(q.origem_indicado_por) || {}).nome || '';
  const etapaTag = (q) => { const e = R.etapa(q); return `<span class="tag ${e === 'Gestão' ? 'ouro' : e === 'Cliente' ? 'ok' : ''}">${e}</span>`; };
  const eq = af && af.equipe_user_id ? (X.time().find(t => t.user_id === af.equipe_user_id) || {}).nome || 'pessoa da equipe' : '';
  P.innerHTML = topo + `<h1 class="titulo" style="margin-top:6px">${esc(p.nome.split(' ')[0])} <em>${esc(p.nome.split(' ').slice(1).join(' ') || 'afiliado')}</em></h1>
    <div class="afi-tags" style="margin-top:8px">${tagsDe(x)}${af ? `<span class="tag">Código ${esc(af.codigo)}</span>` : ''}</div>
    <div class="sub">${af && af.regulamento_aceito_em ? 'Aceitou o regulamento em ' + dBR(af.regulamento_aceito_em) + '. ' : ''}${x.socio ? 'Indicação dos sócios fica na Rede dos sócios, sem comissão.' : x.ativo ? 'Ativo: as comissões da Gestão nascem sozinhas.' : 'Ainda não ativo: falta aceitar o regulamento e cadastrar CPF ou CNPJ e Pix pelo portal. Sem isso, nenhuma comissão nasce.'}</div>
    ${x.socio ? '' : `<button class="zap" type="button" id="afiConvite" style="width:100%;margin-top:12px">Gerar convite</button><div class="sub" id="afiConvMsg">O link vale 30 dias. A pessoa cria o acesso ao Portal do Afiliado, cadastra os dados e aceita o regulamento.</div>`}
    <div class="numeros afi-num4">
      <div class="num"><div class="l">Indicou</div><div class="v">${x.indicou}</div><div class="d">${x.clientes} ${x.clientes === 1 ? 'virou cliente' : 'viraram clientes'}</div></div>
      <div class="num"><div class="l">Fecharam</div><div class="v">${x.fecharam}</div><div class="d">${pct(x.fecharam, x.indicou)} das indicações</div></div>
      <div class="num"><div class="l">Gestão</div><div class="v">${x.gestao}</div><div class="d">contratos de quem indicou</div></div>
      <div class="num"><div class="l">A pagar</div><div class="v">${brl2(x.aPagar)}</div><div class="d">liberado ou esperando a nota</div></div>
    </div>
    <section class="bloco afi-bl"><h2>Meta</h2>
      ${metaAtual ? `<div class="sub" style="margin-top:0">${esc(PERIODOS[metaAtual.periodo])}: ${esc(prog.per.nome)}${metaAtual.nivel_alvo ? ' · nível alvo ' + esc(metaAtual.nivel_alvo) : ''}</div>
        ${metaAtual.meta_indicacoes ? `<div class="lin"><span>Indicações</span><span>${prog.ind} de ${metaAtual.meta_indicacoes}</span></div>${barra(prog.ind, metaAtual.meta_indicacoes)}` : ''}
        ${metaAtual.meta_gestao ? `<div class="lin"><span>Contratos de Gestão</span><span>${prog.ges} de ${metaAtual.meta_gestao}</span></div>${barra(prog.ges, metaAtual.meta_gestao)}` : ''}`
      : '<div class="vazio">Sem meta para o período atual.</div>'}
      ${X.ADMIN && !x.socio ? `<details class="afi-acao" ${META_FORM ? 'open' : ''}><summary>${metaAtual ? 'Mudar a meta' : 'Definir uma meta'}</summary><div class="afi-form" id="afiMetaF">
        <div class="seg" id="afiPer" style="margin:0">${Object.entries(PERIODOS).map(([k, l]) => `<button type="button" data-per="${k}" class="${(metaAtual ? metaAtual.periodo : 'mes') === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        <label class="fl"><span>Indicações no período</span><input type="number" min="0" step="1" id="afiMI" value="${metaAtual && metaAtual.meta_indicacoes != null ? metaAtual.meta_indicacoes : ''}"></label>
        <label class="fl"><span>Contratos de Gestão no período</span><input type="number" min="0" step="1" id="afiMG" value="${metaAtual && metaAtual.meta_gestao != null ? metaAtual.meta_gestao : ''}"></label>
        <button type="button" class="ac-sec" id="afiMetaOk">Salvar a meta</button>
        <div class="sub">A meta vale para o período atual e aparece no portal com o progresso. O nível (Ouro, Prata, Bronze) ainda não muda sozinho.</div></div></details>` : ''}
    </section>
    <section class="bloco afi-bl"><h2>Quem indicou · ${x.dir.length}</h2>
      ${x.dir.length ? x.dir.slice().sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')).map(q => `<button class="lin" type="button" data-p="${esc(q.id)}"><span>${esc(q.nome)}</span><span>${etapaTag(q)}<b class="seta">›</b></span></button>`).join('') : '<div class="vazio">Ainda não indicou ninguém.</div>'}
      ${x.redeL.length ? `<details class="afi-acao"><summary>Rede · ${x.redeL.length} ${x.redeL.length === 1 ? 'pessoa indicada' : 'pessoas indicadas'} por quem esta pessoa indicou</summary>${x.redeL.map(q => `<button class="lin" type="button" data-p="${esc(q.id)}"><span>${esc(q.nome)}<small>via ${esc(via(q))}</small></span><span>${etapaTag(q)}<b class="seta">›</b></span></button>`).join('')}</details>` : ''}
    </section>
    <section class="bloco afi-bl"><h2>Extrato</h2>
      ${CO.length ? `<div class="afi-colista">${CO.map(c => htmlComissao(X, A, c, { semAfiliado: true })).join('')}</div>` : '<div class="vazio">Nenhuma comissão ainda.</div>'}
    </section>
    ${X.ADMIN ? `<section class="bloco afi-bl"><h2>Dados de pagamento</h2>
      ${pg ? `${pg.cpf ? `<div class="lin"><span>CPF</span><span>${esc(mascara(pg.cpf, 'cpf'))}</span></div>` : ''}${pg.cnpj ? `<div class="lin"><span>CNPJ</span><span>${esc(mascara(pg.cnpj, 'cnpj'))}</span></div>` : ''}
        ${pg.pix_chave ? `<div class="lin"><span>Pix · ${esc(PIX[pg.pix_tipo] || pg.pix_tipo || '')}</span><span>${esc(pg.pix_chave)} <button type="button" class="afi-mini" data-copiar="${esc(pg.pix_chave)}">Copiar</button></span></div>
        <div class="sub">${pg.pix_tipo === 'cpf' || pg.pix_tipo === 'cnpj' ? 'Chave no próprio documento, conferida pelo portal.' : pg.pix_declarado ? 'O afiliado declarou que a chave está no CPF ou CNPJ dele.' : 'Chave sem declaração.'}${pg.pix_conferido_em ? ' Conferida pela equipe em ' + dBR(pg.pix_conferido_em) + '.' : ''}</div>
        ${pg.pix_conferido_em ? '' : '<button type="button" class="ac-sec" id="afiPixOk">Marcar o Pix como conferido</button>'}` : '<div class="vazio">Pix ainda não cadastrado.</div>'}`
      : '<div class="vazio">O afiliado ainda não cadastrou CPF, CNPJ e Pix. Ele faz isso no portal, depois do convite.</div>'}
      <div class="sub">Só a administração e o próprio afiliado veem estes dados.</div>
    </section>` : ''}
    <section class="bloco afi-bl"><h2>Notas fiscais</h2>
      ${notas.length ? notas.map(n => `<div class="lin"><span>${n.numero ? 'Nota ' + esc(n.numero) : 'Nota'} · enviada em ${dBR(n.enviada_em)}<small>${n.valor != null ? brl2(n.valor) + ' · ' : ''}${n.conferida_em ? 'conferida em ' + dBR(n.conferida_em) : 'ainda não conferida'}</small></span><span><button type="button" class="afi-mini" data-nota="${esc(n.arquivo_path)}">Abrir</button>${n.conferida_em ? '' : ` <button type="button" class="afi-mini" data-conf="${esc(n.id)}">Conferida</button>`}</span></div>`).join('') : '<div class="vazio">Nenhuma nota enviada.</div>'}
    </section>
    ${X.ADMIN && !x.socio ? `<section class="bloco afi-bl"><h2>Equipe</h2>
      <div class="sub" style="margin-top:0">${eq ? `Ligado a ${esc(eq)} na equipe. Quando essa pessoa for responsável, SDR ou closer do contrato, a comissão direta fica zerada (sem comissão em dobro).` : 'Se esta pessoa também for da equipe, ligue aqui. Assim a regra "sem comissão em dobro" funciona.'}</div>
      <div class="afi-form"><label class="fl"><span>Pessoa da equipe</span><select id="afiEq"><option value="">Não é da equipe</option>${X.time().map(t => `<option value="${esc(t.user_id)}" ${af && af.equipe_user_id === t.user_id ? 'selected' : ''}>${esc(t.nome)}</option>`).join('')}</select></label>
      <button type="button" class="ac-sec" id="afiEqOk">Salvar</button></div></section>` : ''}
    <button type="button" class="ac-sec" id="afiFicha" style="margin-top:14px">Abrir a ficha completa do cliente</button>`;
  $('voltar').onclick = () => X.irAfiliados(() => abrir(null));
  $('afiFicha').onclick = () => X.abrirFicha(id);
  P.querySelectorAll('[data-p]').forEach(b => b.onclick = () => X.abrirFicha(b.dataset.p));
  P.querySelectorAll('[data-copiar]').forEach(b => b.onclick = () => copiar(X, b.dataset.copiar, 'Chave Pix copiada.'));
  P.querySelectorAll('[data-nota]').forEach(b => b.onclick = () => verArq(X, b.dataset.nota));
  ligarComissoes(P, X, () => tela(P, X));
  const garantir = async () => { const { data, error } = await X.sb.rpc('afiliado_garantir', { p_pessoa: id }); if (error) { X.aviso(X.limparTec('Não deu certo: ' + error.message)); return null; } return data; };
  if ($('afiConvite')) $('afiConvite').onclick = async (ev) => {
    const b = ev.currentTarget; b.disabled = true;
    const { data, error } = await X.sb.rpc('afiliado_gerar_convite', { p_pessoa: id });
    b.disabled = false;
    if (error || !data) { X.aviso(X.limparTec('O convite não foi gerado: ' + (error ? error.message : 'tente de novo.'))); return; }
    const link = `https://maktubgo.com.br/afiliado/?convite=${data}`;
    const texto = `Olá, ${p.nome.split(' ')[0]}! Aqui é da Maktub Go. Este é o seu convite para o Portal do Afiliado, onde você acompanha suas indicações e suas comissões: ${link}`;
    copiar(X, link, 'Link do convite copiado.');
    $('afiConvMsg').innerHTML = `Convite gerado. O link vale 30 dias:<br><b style="word-break:break-all">${esc(link)}</b>`;
    const z = X.zapLink(p.celular, p.nome, texto); if (z) window.open(z, '_blank');
    limparCache();
  };
  if ($('afiPer')) $('afiPer').onclick = (e) => { const b = e.target.closest('[data-per]'); if (b) $('afiPer').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); };
  if ($('afiMetaOk')) $('afiMetaOk').onclick = async (ev) => {
    const per = ($('afiPer').querySelector('.on') || {}).dataset.per || 'mes', mi = $('afiMI').value, mg = $('afiMG').value;
    if (mi === '' && mg === '') { X.aviso('Escreva a meta de indicações, de Gestão ou as duas.'); return; }
    const b = ev.currentTarget; b.disabled = true;
    if (!await garantir()) { b.disabled = false; return; }
    const row = { pessoa_id: id, periodo: per, inicio: periodoMeta(per).ini, meta_indicacoes: mi === '' ? null : Math.max(0, Math.round(+mi)), meta_gestao: mg === '' ? null : Math.max(0, Math.round(+mg)) };
    const ja = (A.metas || []).find(m => m.pessoa_id === id && m.periodo === per && m.inicio === row.inicio);
    const { error } = ja ? await X.sb.from('afiliado_metas').update({ meta_indicacoes: row.meta_indicacoes, meta_gestao: row.meta_gestao }).eq('id', ja.id) : await X.sb.from('afiliado_metas').insert(row);
    b.disabled = false;
    if (error) { X.aviso(X.limparTec('A meta não foi salva: ' + error.message)); return; }
    X.aviso('Meta salva.'); META_FORM = false; limparCache(); tela(P, X);
  };
  if ($('afiPixOk')) $('afiPixOk').onclick = async (ev) => {
    const b = ev.currentTarget; b.disabled = true;
    const { data: u } = await X.sb.auth.getUser();
    const { error } = await X.sb.from('afiliado_pagamento').update({ pix_conferido_em: new Date().toISOString(), pix_conferido_por: u && u.user ? u.user.id : null }).eq('pessoa_id', id);
    b.disabled = false;
    if (error) { X.aviso(X.limparTec('Não salvou: ' + error.message)); return; }
    X.aviso('Pix conferido.'); limparCache(); tela(P, X);
  };
  P.querySelectorAll('[data-conf]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    const { data: u } = await X.sb.auth.getUser();
    const { error } = await X.sb.from('afiliado_notas').update({ conferida_em: new Date().toISOString(), conferida_por: u && u.user ? u.user.id : null }).eq('id', b.dataset.conf);
    if (error) { b.disabled = false; X.aviso(X.limparTec('Não salvou: ' + error.message)); return; }
    X.aviso('Nota conferida.'); limparCache(); tela(P, X);
  });
  if ($('afiEqOk')) $('afiEqOk').onclick = async (ev) => {
    const b = ev.currentTarget; b.disabled = true;
    if (!await garantir()) { b.disabled = false; return; }
    const { error } = await X.sb.from('afiliados').update({ equipe_user_id: $('afiEq').value || null }).eq('pessoa_id', id);
    b.disabled = false;
    if (error) { X.aviso(X.limparTec('Não salvou: ' + error.message)); return; }
    X.aviso('Salvo.'); limparCache(); tela(P, X);
  };
}
function copiar(X, t, ok) { try { navigator.clipboard.writeText(t).then(() => X.aviso(ok), () => X.aviso('Copie o texto: ' + t)); } catch (_) { X.aviso('Copie o texto: ' + t); } }
async function verArq(X, path) {
  const w = window.open('', '_blank');
  const { data, error } = await X.sb.storage.from('afiliados').createSignedUrl(path, 600);
  if (error) { if (w) w.close(); X.aviso(X.limparTec('Não abriu: ' + error.message)); return; }
  if (w) w.location = data.signedUrl; else location.href = data.signedUrl;
}

// ---------- pagamentos da semana ----------
// Cada parte liberada tem a data prevista (primeira sexta depois de 30 dias do pagamento do cliente, com a nota recebida).
// Esta sexta: tudo o que já venceu até ela. Depois, as próximas sextas. Pagar pede o comprovante (bucket afiliados).
const sextaDe = (d) => { const x = new Date(d); x.setHours(12, 0, 0, 0); x.setDate(x.getDate() + ((5 - x.getDay() + 7) % 7)); return x; };
const isoD = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
async function telaPagamentos(P, X, A, R) {
  const { $, esc, brl2 } = X;
  const sexta = isoD(sextaDe(new Date()));
  const coPor = new Map((A.comissoes || []).map(c => [c.id, c]));
  const abertas = (A.liberacoes || []).filter(l => l.status === 'liberada' || l.status === 'aguardando_nota').map(l => ({ l, c: coPor.get(l.comissao_id) })).filter(x => x.c);
  const grupo = (L) => { const m = new Map(); L.forEach(x => { const k = x.c.afiliado_pessoa_id; if (!m.has(k)) m.set(k, []); m.get(k).push(x); }); return [...m.entries()]; };
  const ate = abertas.filter(x => x.l.data_prevista && x.l.data_prevista <= sexta);
  const depois = abertas.filter(x => !x.l.data_prevista || x.l.data_prevista > sexta).sort((a, b) => String(a.l.data_prevista).localeCompare(String(b.l.data_prevista)));
  const pgPor = new Map((A.pagamento || []).map(g => [g.pessoa_id, g]));
  const nome = (id) => (R.porId.get(id) || {}).nome || 'Afiliado';
  const linha = ([id, L], pagar) => { const g = pgPor.get(id), libs = L.filter(x => x.l.status === 'liberada'), falta = L.filter(x => x.l.status === 'aguardando_nota');
    const tot = L.reduce((t, x) => t + (+x.l.valor || 0), 0), totLib = libs.reduce((t, x) => t + (+x.l.valor || 0), 0);
    return `<div class="card afi-co" data-pgp="${esc(id)}" data-libs="${esc(libs.map(x => x.l.id).join(','))}" data-valor="${totLib}">
      <div class="cab"><div class="nome">${esc(nome(id))}</div><span class="afi-pagar">${brl2(tot)}</span></div>
      ${L.map(x => `<div class="lin"><span>${x.c.tipo === 'direta' ? 'Direta' : 'Indireta'} · cliente ${esc(nome(x.c.cliente_pessoa_id))}${x.l.parcelas > 1 ? ` · parcela ${x.l.parcela} de ${x.l.parcelas}` : ''}<small>${x.l.status === 'liberada' ? 'nota recebida' : 'falta a nota'}${x.l.data_prevista ? ' · previsto para ' + dBR(x.l.data_prevista) : ''}</small></span><span>${brl2(x.l.valor)}</span></div>`).join('')}
      ${g && g.pix_chave ? `<div class="lin"><span>Pix · ${esc(PIX[g.pix_tipo] || '')}</span><span>${esc(g.pix_chave)} <button type="button" class="afi-mini" data-copiar="${esc(g.pix_chave)}">Copiar</button></span></div>` : '<div class="afi-motivo">Sem Pix cadastrado.</div>'}
      ${falta.length ? `<div class="sub">${falta.length === 1 ? 'Uma parte espera' : falta.length + ' partes esperam'} a nota fiscal. Ela entra no pagamento da sexta seguinte à chegada da nota.</div>` : ''}
      ${pagar && libs.length && g && g.pix_chave ? `<button type="button" class="ac-sec" data-pagar="${esc(id)}">Anexar comprovante e marcar ${brl2(totLib)} como pago</button>` : ''}
      <button type="button" class="lin" data-af="${esc(id)}"><span>Ficha do afiliado</span><span><b class="seta">›</b></span></button></div>`; };
  P.innerHTML = `<button class="voltar" id="voltar">‹ Afiliados</button><h1 class="titulo" style="margin-top:6px">Pagamentos <em>da semana</em></h1>
    <div class="sub">Comissão de afiliado é paga às sextas: a primeira sexta-feira depois de 30 dias do pagamento do cliente, se a nota fiscal já tiver chegado. Sem a nota, passa para a sexta seguinte à chegada dela.</div>
    <div class="secao">Até esta sexta, ${dBR(sexta)}</div>
    ${ate.length ? `<div class="lista afi-colista">${grupo(ate).map(g => linha(g, true)).join('')}</div>` : '<div class="vazio">Nada para pagar até esta sexta.</div>'}
    <div class="secao">Próximas sextas</div>
    ${depois.length ? `<div class="lista afi-colista">${grupo(depois).map(g => linha(g, false)).join('')}</div>` : '<div class="vazio">Nada previsto para as próximas sextas.</div>'}`;
  $('voltar').onclick = () => X.irAfiliados(() => abrir(null));
  P.querySelectorAll('[data-copiar]').forEach(b => b.onclick = () => copiar(X, b.dataset.copiar, 'Chave Pix copiada.'));
  P.querySelectorAll('[data-af]').forEach(b => b.onclick = () => X.abrirAfiliado(b.dataset.af));
  P.querySelectorAll('[data-pagar]').forEach(b => b.onclick = () => {
    const card = b.closest('[data-pgp]'), pessoa = card.dataset.pgp, libs = card.dataset.libs.split(',').filter(Boolean);
    const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*,application/pdf';
    i.onchange = async () => {
      let f = i.files && i.files[0]; if (!f) return;
      if (f.size > 15 * 1024 * 1024) { X.aviso('Arquivo acima de 15 MB.'); return; }
      if (!await window.pergunta(`Marcar ${brl2(+card.dataset.valor)} como pago para ${nome(pessoa)}, com este comprovante, na data de hoje?`, { sim: 'Marcar como pago' })) return;
      b.disabled = true; X.aviso('Enviando o comprovante...');
      f = await reduzir(f);
      const ext = (f.type === 'application/pdf' ? 'pdf' : f.type === 'image/png' ? 'png' : f.type === 'image/webp' ? 'webp' : 'jpg');
      const path = `${pessoa}/comprovantes/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const up = await X.sb.storage.from('afiliados').upload(path, f, { contentType: f.type || 'application/octet-stream', upsert: false });
      if (up.error) { b.disabled = false; X.aviso(X.limparTec('O comprovante não foi enviado: ' + up.error.message)); return; }
      const lib = (A.liberacoes || []), erros = [];
      for (const lid of libs) {
        const l = lib.find(x => x.id === lid);
        const { error } = await X.sb.rpc('afiliado_marcar_paga', { p_liberacao: lid, p_pago_em: hojeIso(), p_valor: +l.valor, p_comprovante: path });
        if (error) erros.push(error.message);
      }
      limparCache();
      X.aviso(erros.length ? X.limparTec('Algumas partes não foram marcadas: ' + erros[0]) : 'Pago. O afiliado recebe o aviso com o comprovante.');
      tela(P, X);
    };
    i.click();
  });
}
// imagem reduzida (lado maior 1600 px, JPEG), como em venda.js; PDF vai como está
async function reduzir(file) {
  if (!/^image\//.test(file.type) || /gif|svg/.test(file.type)) return file;
  try {
    const bmp = await createImageBitmap(file), k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const b = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.82));
    return b && b.size < file.size ? new File([b], 'comprovante.jpg', { type: 'image/jpeg' }) : file;
  } catch (_) { return file; }
}
