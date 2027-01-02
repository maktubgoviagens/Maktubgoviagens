// Maktub Go: ficha única de clientes (o CRM da Maktub).
// Cada pessoa existe uma vez; leads, atendimentos, reuniões, emissões, carteira da Gestão e
// indicações ficam pendurados na ficha. O vendedor é de cada venda, não do cliente.

import { textoTrecho, datasDaVenda } from '/admin/app/venda.js?v=53';

const verValor = (X) => X.ADMIN || (X.pode && X.pode('financeiro'));
const pergunta = (t, o) => window.pergunta(t, o); // folha de confirmação do app (index.html)
const PAPEIS = { lead: 'Lead', cliente: 'Cliente', gestao: 'Gestão', passageiro: 'Passageiro', parceiro: 'Afiliado', fornecedor: 'Fornecedor', socio: 'Sócio', colaborador: 'Colaborador' };
const INTERESSES = { viagens: 'Viagens e passagens', gestao: 'Gestão de Milhas' };
// Lead vira cliente na primeira compra: emissão ligada à ficha, atendimento fechado ou marcação manual (quem comprou antes do app)
// card de várias pessoas (pessoas_extra): a venda é uma só, com um comprador principal (pessoa_id), mas o card
// aparece na ficha de todas e todas viram cliente quando fecha. Valores e planilha continuam só no principal.
export const doCard = (r, id) => !!r && !!id && (r.pessoa_id === id || (Array.isArray(r.pessoas_extra) && r.pessoas_extra.includes(id)));
const junto = (D, r, id) => { const ns = [r.pessoa_id, ...(Array.isArray(r.pessoas_extra) ? r.pessoas_extra : [])].filter(x => x && x !== id).map(x => ((D.pessoas || []).find(o => o.id === x) || {}).nome).filter(Boolean).map(n => String(n).trim().split(/\s+/)[0]);
  return ns.length ? 'junto com ' + (ns.length > 1 ? ns.slice(0, -1).join(', ') + ' e ' + ns[ns.length - 1] : ns[0]) : ''; };
export function ehCliente(D, p) {
  if (!p) return false;
  if ((p.papeis || []).includes('cliente') || (p.papeis || []).includes('gestao')) return true;
  return (D.emissoes || []).some(e => e.pessoa_id === p.id) || (D.reunioes || []).some(r => doCard(r, p.id) && r.resultado === 'Fechou');
}
const ehLead = (D, p) => !ehCliente(D, p) && !(((p.papeis || []).includes('fornecedor') || (p.papeis || []).includes('parceiro')) && !(p.interesse || []).length);
// leads e clientes (sem fornecedor ou parceiro que não quer viajar): os aniversários do calendário do Comercial
export const leadOuCliente = (D, p) => ehCliente(D, p) || ehLead(D, p);
const rotulos = (D, p) => [ehCliente(D, p) ? 'Cliente' : !ehLead(D, p) ? '' : 'Lead' + ((p.interesse || []).length ? ' · ' + p.interesse.map(k => INTERESSES[k] || k).join(' e ') : ''), ...(p.papeis || []).filter(k => k === 'socio' || k === 'colaborador' || k === 'gestao' || k === 'passageiro' || k === 'parceiro' || k === 'fornecedor').map(k => PAPEIS[k])].filter(Boolean);
const ORIGENS = ['Site', 'Indicação', 'Instagram', 'WhatsApp', 'Cliente antigo', 'Outro'];
let VISTA = 'lista', PID = null, BUSCA = '', FILTRO = 'todos', MSG = '', TODAS = false;
let ABRIR_ORIGEM = false; // ficha abre com o "Corrigir origem" já aberto (link do formulário de edição)
const VISTOS_K = 'crmVistos';
const vistos = () => { try { return JSON.parse(localStorage.getItem(VISTOS_K) || '[]'); } catch (_) { return []; } };
const marcarVisto = (id) => { try { localStorage.setItem(VISTOS_K, JSON.stringify([id, ...vistos().filter(x => x !== id)].slice(0, 20))); } catch (_) {} };

const so = (t) => String(t || '').replace(/\D/g, '');
const tel = (t) => { const d = so(t); if (d.length < 10) return ''; return (d.length === 12 || d.length === 13) && d.startsWith('55') ? d.slice(2) : d; };
const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const idade = (nasc) => { if (!nasc) return null; const n = new Date(nasc + 'T12:00:00'), h = new Date(); let a = h.getFullYear() - n.getFullYear(); if (h < new Date(h.getFullYear(), n.getMonth(), n.getDate())) a--; return a; };
const proxAniv = (nasc) => { if (!nasc) return null; const n = new Date(nasc + 'T12:00:00'), h = new Date(); h.setHours(0, 0, 0, 0); let d = new Date(h.getFullYear(), n.getMonth(), n.getDate()); if (d < h) d = new Date(h.getFullYear() + 1, n.getMonth(), n.getDate()); return d; };
const mascara = (cpf) => { const d = so(cpf); return d.length === 11 ? `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**` : '***'; };
const dataBR = (d) => d ? new Date(d + 'T12:00:00').toLocaleDateString('pt-BR') : '';
function textoEmissao(D, ids) {
  return ids.map(id => {
    const p = pessoa(D, id); if (!p) return '';
    const d = (D.docs || []).find(x => x.pessoa_id === id) || {};
    return [p.nome.toUpperCase(), `CPF: ${d.cpf ? fmtCpf(d.cpf) : 'falta'}`, `Nascimento: ${p.nascimento ? dataBR(p.nascimento) : 'falta'}`,
      p.sexo === 'F' ? 'Sexo: Feminino' : p.sexo === 'M' ? 'Sexo: Masculino' : '',
      d.passaporte ? `Passaporte: ${d.passaporte}${d.passaporte_validade ? ' (validade ' + dataBR(d.passaporte_validade) + ')' : ''}${d.nacionalidade ? ' · ' + d.nacionalidade : ''}` : '',
      p.celular ? `Celular: ${p.celular}` : '', p.email ? `E-mail: ${p.email}` : ''].filter(Boolean).join('\n');
  }).filter(Boolean).join('\n\n');
}
const serv = (e) => e.servico_app || e.servico || 'Outro';
const fmtCpf = (cpf) => { const d = so(cpf); return d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : (cpf || ''); };

// ---------- dados que outras telas também usam ----------
export function pessoa(D, id) { return (D.pessoas || []).find(p => p.id === id) || null; }
export function emissoesDe(D, id) { return (D.emissoes || []).filter(e => e.pessoa_id === id || (D.passageiros || []).some(x => x.emissao_id === e.id && x.pessoa_id === id)); }
export function resumo(D, id) {
  const em = (D.emissoes || []).filter(e => e.pessoa_id === id);
  const total = em.reduce((s, e) => s + (Number(e.valor_receber) || 0), 0);
  const datas = em.map(e => e.data_ida || e.data_negociacao).filter(Boolean).sort();
  return { n: em.length, total, ticket: em.length ? total / em.length : 0, ultima: datas[datas.length - 1] || null };
}
// aniversários e documentos vencendo, para a Agenda e o Início
export function eventos(D, dias = 120) {
  const E = [], h = new Date(); h.setHours(0, 0, 0, 0);
  (D.pessoas || []).forEach(p => {
    const a = proxAniv(p.nascimento);
    if (a && (a - h) / 864e5 <= dias) E.push({ d: a, ic: 'aniv', t: `Aniversário: ${p.nome}`, s: `${idade(p.nascimento) + ((a - h) / 864e5 === 0 ? 0 : 1)} anos${p.celular ? ' · mande uma mensagem' : ''}`, pid: p.id, aniv: true });
  });
  (D.docs || []).forEach(d => {
    const p = pessoa(D, d.pessoa_id); if (!p) return;
    [['passaporte_validade', 'Passaporte vence'], ['visto_validade', 'Visto vence']].forEach(([k, l]) => {
      if (!d[k]) return; const v = new Date(d[k] + 'T00:00:00'), x = (v - h) / 864e5;
      if (x >= -1 && x <= 180) E.push({ d: v, ic: 'doc', alerta: x <= 60, t: `${l}: ${p.nome}`, s: 'Avise o cliente antes da próxima viagem', pid: p.id });
    });
  });
  return E;
}

// ---------- tela ----------
export function filtrar(f) { FILTRO = f; BUSCA = ''; VISTA = 'lista'; PID = null; }
export function novo() { VISTA = 'nova'; PID = null; MSG = ''; }
export function emLista() { return VISTA === 'lista'; }
export function buscar(t) { BUSCA = t || ''; FILTRO = 'todos'; }
export function abrir(id) { PID = id; VISTA = id ? 'ficha' : 'lista'; }
// abre a ficha já com o "Corrigir origem" aberto (atalho do card e do formulário de edição, só administrador)
export function corrigirOrigem(id) { abrir(id); ABRIR_ORIGEM = !!id; }
// pedaço do endereço da tela aberta (para o voltar do celular voltar para a ficha certa)
// resumo que aparece no topo da ficha única: aniversário, cliente desde e viagens (como comprador ou passageiro)
// viagens da pessoa (como comprador ou passageiro), da mais nova para a mais antiga; cancelada não conta
function viagensDe(D, p) {
  const fora = (e) => /CANCELAD|CANCELAMENTO|AJUSTE/.test(String(e.observacoes || ''));
  const ids = new Set((D.emissoes || []).filter(e => e.pessoa_id === p.id && !fora(e)).map(e => e.id));
  (D.reunioes || []).forEach(r => (r.itens || []).forEach(x => { if (x.planilha_id && (x.pax || []).some(q => q && q.pessoa_id === p.id)) ids.add(x.planilha_id); }));
  const em = (D.emissoes || []).filter(e => ids.has(e.id) && !fora(e));
  // ida e volta com fornecedores diferentes: os blocos do mesmo card são uma viagem só
  const grp = new Map(); (D.reunioes || []).forEach(r => (r.itens || []).forEach(x => { if (x && x.grupo && x.planilha_id) grp.set(String(x.planilha_id), r.id + ':' + x.grupo); }));
  const V = new Map();
  em.filter(e => /passag|pacote|corporativo/i.test(String(e.servico_app || e.servico || ''))).forEach(e => { const k = grp.get(String(e.id)) || String(e.id); V.set(k, (V.get(k) || []).concat(e)); });
  const quando = (L) => L.map(e => e.data_ida || e.data_volta || '').filter(Boolean).sort()[0] || '';
  return { em, viagens: [...V.values()].sort((a, b) => quando(b).localeCompare(quando(a))) };
}
const htm = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// linha de uma emissão (ou de uma viagem com mais de uma): toca e abre a emissão; sem acesso a emissões, só mostra
function linhaEmissao(L, abre, dir = '') {
  const rota = L.map(e => [e.origem, e.destino].filter(Boolean).join(' → ') || e.produto || serv(e)).join(' · ');
  const ida = L.map(e => e.data_ida).filter(Boolean).sort()[0], volta = L.map(e => e.data_volta).filter(Boolean).sort().pop();
  const soVoo = L.every(e => /passag|^$/i.test(serv(e) === 'Outro' ? '' : serv(e)));
  const s = soVoo ? [ida && dataBR(ida), volta && 'volta ' + dataBR(volta)].filter(Boolean).join(' · ') || 'sem data do voo' : L.length === 1 ? datasDaVenda(L[0], dataBR) || 'sem data' : [ida && dataBR(ida), volta && dataBR(volta)].filter(Boolean).join(' a ') || 'sem data';
  const miolo = `<span style="flex:1;min-width:0;white-space:normal">${htm(rota)}<small style="display:block;color:var(--tinta-3)">${s}</small></span><span>${dir}${abre ? '<span class="seta">›</span>' : ''}</span>`;
  return abre ? `<button type="button" class="lin" data-em="${htm(L[0].id)}" style="align-items:center;min-height:52px">${miolo}</button>` : `<div class="lin">${miolo}</div>`;
}
// os quadros da ficha abrem o detalhe ao tocar (vale na aba Dados e compras e na aba Gestão de Milhas)
document.addEventListener('click', (ev) => {
  const q = ev.target.closest('[data-abre-viagens]'); if (q) { const c = document.getElementById('listaViagens'); if (c) { c.hidden = !c.hidden; q.setAttribute('aria-expanded', String(!c.hidden)); } return; }
  const c = ev.target.closest('[data-abre-compras]'); if (c) { const d = document.getElementById('jaComprou'); if (d) { d.open = true; d.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); } return; }
  const e = ev.target.closest('#listaViagens [data-em], #jaComprou [data-em]'); if (e) location.hash = '#emissoes/' + e.dataset.em;
});
export function resumoPessoa(D, p, abre = false) {
  if (!p) return '';
  const { em, viagens } = viagensDe(D, p), n = viagens.length;
  const desde = em.map(e => String(e.data_negociacao || '')).filter(Boolean).sort()[0];
  let aniv = '';
  // data completa (dado de emissão), com a idade ao lado
  if (p.nascimento) aniv = `${dataBR(p.nascimento)} (${idade(p.nascimento)} anos)`;
  const it = [aniv && `<div class="num"><div class="l">Nascimento</div><div class="v" style="font-size:17px">${aniv}</div></div>`,
    `<div class="num"><div class="l">Cliente desde</div><div class="v" style="font-size:17px">${desde ? desde.slice(5, 7) + '/' + desde.slice(0, 4) : '-'}</div></div>`,
    n ? `<button type="button" class="num" data-abre-viagens aria-expanded="false" aria-controls="listaViagens"><div class="l">Viagens com a Maktub</div><div class="v" style="font-size:17px">${n}</div></button>` : '<div class="num"><div class="l">Viagens com a Maktub</div><div class="v" style="font-size:17px">0</div></div>'].filter(Boolean);
  return `<div class="numeros" style="margin-top:10px">${it.join('')}</div>${n ? `<section class="card" id="listaViagens" style="margin-top:8px" hidden>${viagens.map(L => linhaEmissao(L, abre)).join('')}</section>` : ''}`;
}
// abas da ficha única: dados e compras (Clientes) e, para quem é da Gestão, a carteira
export const abasFicha = (atual) => `<div class="seg" id="fichaAbas" style="margin-top:10px"><button type="button" data-fa="dados" class="${atual === 'dados' ? 'on' : ''}">Dados e compras</button><button type="button" data-fa="gestao" class="${atual === 'gestao' ? 'on' : ''}">Gestão de Milhas</button></div>`;
export function hash() { return VISTA === 'nova' ? '/nova' : VISTA === 'dups' ? '/duplicadas' : PID && (VISTA === 'ficha' || VISTA === 'editar') ? '/' + PID + (VISTA === 'editar' ? '/editar' : '') : ''; }
export function rota(h) { if (h[1] === 'nova') { VISTA = 'nova'; PID = null; } else if (h[1] === 'duplicadas') { VISTA = 'dups'; PID = null; } else if (h[1]) { VISTA = h[2] === 'editar' ? 'editar' : 'ficha'; PID = h[1]; } else { VISTA = 'lista'; PID = null; } }

export function telaCRM(P, X) {
  const { D } = X;
  if (D.pessoas === null) {
    P.innerHTML = `<h1 class="titulo">Clientes</h1><div class="config" style="margin-top:12px">${X.ADMIN ? 'A ficha única ainda não foi ativada no Supabase. Rode o <b>30-ficha-unica.sql</b> do guia.' : 'Recurso ainda não ativado. Fale com o administrador.'}</div>`;
    return;
  }
  if (VISTA === 'dups') return telaDups(P, X);
  if (VISTA === 'nova' || VISTA === 'editar') return telaForm(P, X);
  if (VISTA === 'ficha' && PID) return telaFicha(P, X);
  return telaLista(P, X);
}

function ir(X, v, id) { if (X.sairOk && !X.sairOk()) return; if (v === 'ficha' && id) marcarVisto(id); VISTA = v; PID = id || null; MSG = ''; const h = v === 'lista' ? '#crm' : v === 'nova' ? '#crm/nova' : v === 'dups' ? '#crm/duplicadas' : `#crm/${id}${v === 'editar' ? '/editar' : ''}`; history.pushState(null, '', h); telaCRM(X.$('pagina'), X); scrollTo(0, 0); }

function telaLista(P, X) {
  const { D, $, esc, brlC, ADMIN } = X;
  const todas = D.pessoas || [];
  const mesAtual = new Date().getMonth();
  const filtros = [['todos', 'Todos'], ['cliente', 'Clientes'], ['gestao', 'Gestão'], ['lead', 'Leads'], ['parceiro', 'Afiliados'], ['fornecedor', 'Fornecedores'], ['aniv', 'Aniversário no mês']];
  const q = norm(BUSCA), qd = so(BUSCA);
  const lista = todas.filter(p => FILTRO === 'todos' ? true : FILTRO === 'aniv' ? p.nascimento && new Date(p.nascimento + 'T12:00:00').getMonth() === mesAtual : FILTRO === 'cliente' ? ehCliente(D, p) : FILTRO === 'lead' ? ehLead(D, p) : (p.papeis || []).includes(FILTRO))
    .filter(p => !q || norm(p.nome).includes(q) || norm(p.apelido).includes(q) || (qd.length >= 4 && so(p.celular).includes(qd)) || norm(p.email).includes(q))
    .map(p => ({ p, r: resumo(D, p.id) }))
    .sort((a, b) => FILTRO === 'aniv' ? +String(a.p.nascimento).slice(8, 10) - +String(b.p.nascimento).slice(8, 10) : b.r.total - a.r.total || a.p.nome.localeCompare(b.p.nome, 'pt-BR'));
  const dups = (D.dups || []).length;
  const semFiltro = !BUSCA && FILTRO === 'todos', V = vistos(), porId = new Map(lista.map(x => [x.p.id, x]));
  const recentes = semFiltro && !TODAS ? V.map(id => porId.get(id)).filter(Boolean) : [];
  const mostra = semFiltro && !TODAS ? (recentes.length ? recentes : lista.slice(0, 20)) : lista.slice(0, 300);
  const linha = ({ p, r }) => `<button type="button" class="ac-pes" data-av="${esc(String(p.nome || '?').trim()[0] || '?')}" data-p="${p.id}"><span><b>${esc(p.nome)}</b><small>${esc([rotulos(D, p).join(' · '), p.celular || '', FILTRO === 'aniv' && p.nascimento ? 'faz ' + (idade(p.nascimento) + 1) + ' em ' + new Date(p.nascimento + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }) : ''].filter(Boolean).join(' · '))}</small></span>${r.n ? `<span class="crm-v">${verValor(X) ? `<b>${brlC(r.total)}</b>` : ''}<small>${r.n} ${r.n === 1 ? 'compra' : 'compras'}</small></span>` : '<i>›</i>'}</button>`;
  const nCli = todas.filter(p => ehCliente(D, p)).length, nLead = todas.filter(p => ehLead(D, p)).length;
  P.innerHTML = `
    <h1 class="titulo">Clientes</h1>
    <div class="sub">${todas.length} fichas · ${nCli} ${nCli === 1 ? 'cliente' : 'clientes'} · ${nLead} ${nLead === 1 ? 'lead' : 'leads'}</div>
    <label class="mais-busca"><span aria-hidden="true">⌕</span><input type="search" id="buscaP" placeholder="Buscar por nome, apelido, telefone ou e-mail" value="${esc(BUSCA)}" autocomplete="off"></label>
    <div class="chips" id="filP" style="margin-top:10px">${filtros.map(([k, l]) => `<button data-f="${k}" class="${k === FILTRO ? 'on' : ''}">${l}</button>`).join('')}</div>
    ${ADMIN && dups ? `<div class="ac-lista" style="margin-top:10px"><button type="button" class="ac-pes" id="irDups"><span><b>Fichas duplicadas para confirmar</b><small>Revisar e juntar</small></span><span class="kpill">${dups}</span></button></div>` : ''}
    ${X.irAniversarios ? `<div class="ac-lista" style="margin-top:10px"><button type="button" class="ac-pes" id="irAniv"><span><b>Aniversários</b><small>Calendário com parabéns e lembretes</small></span>${X.anivHoje() ? `<span class="kpill">${X.anivHoje()}</span>` : '<i>›</i>'}</button></div>` : ''}
    ${X.irOrigens && X.IND.pendentes(X) ? `<div class="ac-lista" style="margin-top:10px"><button type="button" class="ac-pes" id="irOrigens"><span><b>Origens para marcar</b><small>Clientes sem origem definida</small></span><span class="kpill">${X.IND.pendentes(X)}</span></button></div>` : ''}
    ${semFiltro && !TODAS ? `<div class="secao">${recentes.length ? 'Vistos por último' : 'Clientes'}</div>` : `<div class="secao">${lista.length} ${lista.length === 1 ? 'ficha' : 'fichas'}</div>`}
    ${mostra.length ? `<div class="ac-lista">${mostra.map(linha).join('')}</div>` : `<div class="vazio">${BUSCA ? 'Ninguém encontrado. Toque em Novo cadastro para cadastrar.' : 'Nenhuma ficha neste filtro.'}</div>`}
    ${semFiltro && !TODAS ? `<button type="button" class="ac-sec" id="verTodas">Ver todas as ${todas.length} fichas</button>` : ''}
    ${lista.length > 300 && !(semFiltro && !TODAS) ? '<div class="sub">Mostrando as 300 primeiras. Use a busca para achar as demais.</div>' : ''}
    <button type="button" class="ac-sec" id="novaP">+ Novo cadastro</button>
    <div id="cadOp"></div>
    ${verValor(X) ? '<div class="sub" style="margin-top:8px">Valores pelas emissões registradas no app.</div>' : ''}`;
  if ($('verTodas')) $('verTodas').onclick = () => { TODAS = true; telaLista(P, X); };
  $('buscaP').oninput = (e) => { BUSCA = e.target.value; const pos = e.target.selectionStart; telaLista(P, X); $('buscaP').focus(); $('buscaP').setSelectionRange(pos, pos); };
  $('filP').onclick = (e) => { const b = e.target.closest('button'); if (b) { FILTRO = b.dataset.f; if (FILTRO !== 'todos') TODAS = false; telaLista(P, X); } };
  if ($('irOrigens')) $('irOrigens').onclick = () => X.irOrigens();
  $('novaP').onclick = () => {
    const el = $('cadOp');
    if (el.innerHTML) { el.innerHTML = ''; return; }
    el.innerHTML = `<section class="bloco" style="margin-top:8px"><h2>Como cadastrar</h2>
      <button class="sec" id="cadEu" style="width:100%">Eu preencho a ficha agora</button>
      <div class="sub" style="margin:12px 0 4px">Ou mande o link para o cliente preencher nome, nascimento, CPF e passaporte:</div>
      <form id="fCadLink" class="form" autocomplete="off">${X.campo('nome', 'Nome do cliente', '', 'text', 'required')}${X.campo('celular', 'WhatsApp', '', 'tel', 'placeholder="21 99999-9999"')}
      <button class="zap" type="submit" id="cadLinkB" style="width:100%;margin-top:8px">Criar e gerar o link</button><div class="sub" id="cadMsg"></div></form></section>`;
    $('cadEu').onclick = () => ir(X, 'nova');
    $('fCadLink').onsubmit = async (ev) => {
      ev.preventDefault();
      const nome = ev.target.elements.nome.value.trim().replace(/\s+/g, ' '), celular = ev.target.elements.celular.value.trim();
      const igual = (D.pessoas || []).find(x => norm(x.nome) === norm(nome) || (celular && so(celular).length >= 8 && so(x.celular) === so(celular)));
      if (igual) { $('cadMsg').innerHTML = `Já existe a ficha de <b>${esc(igual.nome)}</b>. Abrindo para você gerar o link nela.`; setTimeout(() => ir(X, 'ficha', igual.id), 900); return; }
      $('cadLinkB').disabled = true;
      const { data, error } = await X.sb.from('pessoas').insert({ nome, celular: celular || null, papeis: [] }).select().single();
      if (error) { $('cadLinkB').disabled = false; $('cadMsg').textContent = X.limparTec('Não criou a ficha: ' + error.message); return; }
      D.pessoas.push(data); VISTA = 'ficha'; PID = data.id; history.pushState(null, '', '#crm/' + data.id);
      gerarLink(P, X, data); scrollTo(0, 0);
    };
  };
  if ($('irDups')) $('irDups').onclick = () => ir(X, 'dups');
  if ($('irAniv')) $('irAniv').onclick = () => X.irAniversarios();
  P.querySelectorAll('[data-p]').forEach(b => b.onclick = () => ir(X, 'ficha', b.dataset.p));
}

function linhaTempo(D, X, p) {
  const { esc, brl2, nomeTime } = X, L = [];
  (D.leads || []).filter(l => l.pessoa_id === p.id).forEach(l => L.push({ d: l.created_at, t: 'Pedido pelo site', s: [l.produto, l.tipo, l.destino].filter(Boolean).join(' · ') }));
  (D.reunioes || []).filter(r => doCard(r, p.id)).forEach(r => L.push({ d: r.data, t: `${r.tipo || 'Atendimento'} · ${r.resultado === 'Em andamento' ? (r.etapa || 'em andamento') : r.resultado}`, s: [r.trecho || r.produto, junto(D, r, p.id), r.valor_fechado ? brl2(r.valor_fechado) : r.valor_estimado ? 'cotado ' + brl2(r.valor_estimado) : '', r.responsavel_id ? 'por ' + nomeTime(r.responsavel_id) : ''].filter(Boolean).join(' · '), at: r.id }));
  (D.agenda || []).filter(a => a.pessoa_id === p.id).forEach(a => L.push({ d: a.data, t: `Reunião · ${a.status || ''}`, s: a.titulo || '', ag: a.id }));
  (D.avaliacoes || []).filter(a => a.pessoa_id === p.id && a.nota).forEach(a => L.push({ d: a.respondida_em, t: `Avaliou o atendimento · nota ${a.nota}`, s: [a.vendedor_id ? nomeTime(a.vendedor_id) : '', a.comentario ? `"${a.comentario}"` : ''].filter(Boolean).join(' · '), ag: a.reuniao_id }));
  emissoesDe(D, p.id).forEach(e => L.push({ d: e.data_negociacao, t: `${serv(e)}${[e.origem, e.destino].filter(Boolean).length ? ' · ' + [e.origem, e.destino].filter(Boolean).join(' → ') : ''}`, s: [e.pessoa_id === p.id ? (verValor(X) ? brl2(e.valor_receber) : '') : 'como passageiro', e.data_ida ? datasDaVenda({ ...e, data_volta: null }, d => new Date(d + 'T12:00:00').toLocaleDateString('pt-BR')) : '', e.vendedor_id ? 'por ' + nomeTime(e.vendedor_id) : '', e.pessoa_id === p.id && e.pago === false && verValor(X) ? 'a receber' : ''].filter(Boolean).join(' · '), em: e.id }));
  L.sort((a, b) => String(b.d || '').localeCompare(String(a.d || '')));
  return L.length ? L.slice(0, 60).map(x => `<button class="lin" ${x.at ? `data-at="${x.at}"` : x.ag ? `data-ag="${x.ag}"` : x.em ? `data-em="${x.em}"` : ''} style="display:block;padding:10px 0;text-align:left;width:100%">
      <span style="display:flex;justify-content:space-between;gap:8px"><b style="font-weight:600;color:var(--verde)">${esc(x.t)}</b><small style="color:var(--tinta-3);white-space:nowrap">${x.d ? new Date(String(x.d).length === 10 ? x.d + 'T12:00:00' : x.d).toLocaleDateString('pt-BR') : ''}</small></span>
      ${x.s ? `<span style="display:block;color:var(--tinta-2);white-space:normal;margin-top:2px">${esc(x.s)}</span>` : ''}</button>`).join('')
    : '<div class="vazio">Nada registrado ainda. Use os botões acima para lançar.</div>';
}

// atendimentos do cliente (cards do Comercial e da Gestão): só a viagem e a etapa, sem datas; tocar abre o card.
// Substitui a linha do tempo na ficha. Leads, reuniões e avaliações continuam nas telas de cada assunto.
// diagnóstico preenchido no card (viagem ou Gestão): o time lê aqui, na ficha única, e copia para o WhatsApp
function diagCard(X, r) {
  const d = X.diagLinha && X.diagLinha(r); if (!d) return '';
  return `<details style="margin:0 0 8px;border-left:3px solid var(--dourado,#A88B4A);padding:2px 0 2px 10px"><summary class="sub" style="cursor:pointer;margin:0">${X.esc(d.txt)}</summary>
    <div style="white-space:pre-line;font-size:16px;margin:6px 0">${X.esc(d.resumo)}</div><button type="button" class="sec" data-dgcp="${X.esc(r.id)}" style="width:100%">Copiar diagnóstico</button></details>`;
}
// card com ida e volta de fornecedores diferentes: uma linha por trecho (IDA 12/11 GRU > MAD | Gol | Soberano | LOC ABC123)
function trechosCard(X, r) {
  const B = (r.itens || []).filter(x => x && x.grupo && !x.cancelado_em); if (!B.length) return '';
  return `<div style="margin:-4px 0 8px;padding-left:10px;border-left:3px solid var(--linha)">${B.map(x => `<div style="font-size:16px">${X.esc(textoTrecho(x))}</div>`).join('')}</div>`;
}
function atendimentosHtml(D, X, p) {
  const { esc } = X;
  const L = (D.reunioes || []).filter(r => doCard(r, p.id) && !r.arquivado_em)
    .sort((a, b) => ((a.resultado === 'Em andamento') === (b.resultado === 'Em andamento') ? String(b.data || '').localeCompare(String(a.data || '')) : a.resultado === 'Em andamento' ? -1 : 1));
  if (!L.length) return '';
  const tag = (r) => r.resultado === 'Em andamento' ? ['', r.etapa || 'Em andamento'] : r.resultado === 'Fechou' ? ['ok', 'Fechou'] : r.resultado === 'Não fechou' ? ['alerta', 'Não fechou'] : ['', r.resultado || ''];
  return `<section class="bloco"><h2>Atendimentos</h2>${L.slice(0, 30).map(r => { const [c, t] = tag(r); return `<button class="lin" data-at="${r.id}" style="width:100%;text-align:left;padding:10px 0;align-items:center"><span style="color:var(--verde);font-weight:500">${esc(r.trecho || String(r.produto || '').replace('Viagem completa / pacote', 'Outro') || r.tipo || 'Atendimento')}</span><span class="tag ${c}" style="flex:none">${esc(t)}</span></button>${(j => j ? `<div class="sub" style="margin:-6px 0 6px">${esc(j)}</div>` : '')(junto(D, r, p.id))}${trechosCard(X, r)}${diagCard(X, r)}`; }).join('')}</section>`;
}

// ficha no celular: o que se usa sempre fica aberto; o resto abre ao tocar
// Contato e Como chegou ficam sempre abertos: tudo o que foi cadastrado aparece ao abrir a ficha
const FICHA_RECOLHE = ['Kit de emissão', 'Família e acompanhantes', 'Hotéis e serviços que usou', 'O que já comprou'];
function organizarFicha(P) {
  const secs = [...P.querySelectorAll(':scope > section.bloco')], titulo = (s) => (s.querySelector(':scope > h2') || {}).textContent || '';
  secs.filter(s => FICHA_RECOLHE.some(t => titulo(s).startsWith(t))).forEach(s => {
    const h = s.querySelector(':scope > h2'), d = document.createElement('details');
    d.className = s.className; d.id = s.id; const sm = document.createElement('summary'); sm.style.cursor = 'pointer'; sm.style.listStyle = 'none';
    h.style.display = 'flex'; h.style.justifyContent = 'space-between'; h.style.margin = '0'; h.insertAdjacentHTML('beforeend', '<span class="seta" style="font-weight:400">›</span>');
    sm.appendChild(h); d.appendChild(sm); while (s.firstChild) d.appendChild(s.firstChild); s.replaceWith(d);
  });
}
function telaFicha(P, X) {
  const { D, $, esc, brlC, brl2, zapLink, pode, ADMIN } = X;
  const p = pessoa(D, PID);
  if (!p) { VISTA = 'lista'; return telaLista(P, X); }
  const r = resumo(D, p.id), doc = (D.docs || []).find(d => d.pessoa_id === p.id), verDocs = pode('emissoes');
  const vinc = (D.vinculos || []).filter(v => v.pessoa_a === p.id || v.pessoa_b === p.id).map(v => ({ v, o: pessoa(D, v.pessoa_a === p.id ? v.pessoa_b : v.pessoa_a) })).filter(x => x.o);
  const ind = p.indicado_por ? pessoa(D, p.indicado_por) : null;
  const indicou = (D.pessoas || []).filter(x => x.indicado_por === p.id || x.origem_indicado_por === p.id);
  const temOrigem = 'origem_canal' in p, indN = p.origem_indicado_por ? pessoa(D, p.origem_indicado_por) : null;
  const parc = p.parceiro_ref ? (D.parceirosAdm || D.parc || []).find(x => x.id === p.parceiro_ref) : null;
  const aniv = proxAniv(p.nascimento), hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const diasAniv = aniv ? Math.round((aniv - hoje) / 864e5) : null;
  const primeiro = String(p.nome).split(' ')[0];
  const zap = p.celular ? zapLink(p.celular, p.nome, diasAniv === 0 ? `Oi, ${primeiro}! Feliz aniversário! Que o seu novo ano venha cheio de viagens incríveis. Um abraço do time Maktub Go.` : `Oi, ${primeiro}! Aqui é da Maktub Go.`) : '';
  const lin = (l, v) => v ? `<div class="lin"><span>${l}</span><span style="white-space:normal;text-align:right">${v}</span></div>` : '';
  const falta = '<button type="button" class="link" data-editar style="padding:9px 0;margin:-9px 0;color:var(--alerta)">falta, completar</button>';
  const elo = (url, t) => t ? `<a href="${esc(url)}"${/^https/.test(url) ? ' target="_blank" rel="noopener"' : ''} style="display:inline-block;padding:9px 0;margin:-9px 0;color:var(--verde);text-decoration:underline;text-underline-offset:3px">${esc(t)}</a>` : '';
  const soNegocio = !ehCliente(D, p) && !ehLead(D, p) && !(p.papeis || []).includes('passageiro');
  const faltam = soNegocio ? [] : [!p.nascimento && 'nascimento', verDocs && !(doc && doc.cpf) && 'CPF'].filter(Boolean);
  const tg = r.n ? 'button type="button" data-abre-compras' : 'div', tf = r.n ? 'button' : 'div'; // sem compra, o quadro não tem o que abrir
  P.innerHTML = `
    <button class="voltar" id="voltar">‹ Voltar</button>
    <div class="tit-zap"><h1 class="titulo" style="margin-top:6px">${esc(p.nome)}</h1>${zap ? `<a class="zapico" href="${esc(zap)}" target="_blank" rel="noopener" aria-label="WhatsApp de ${esc(p.nome)}">${X.ZAP}</a>` : ''}</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">${rotulos(D, p).map((t, i) => `<span class="tag ${i === 0 && ehCliente(D, p) ? 'ok' : t === 'Gestão' ? 'ouro' : ''}">${esc(t)}</span>`).join('')}${diasAniv !== null && diasAniv <= 7 ? `<span class="tag alerta">${diasAniv === 0 ? 'Aniversário hoje' : 'Aniversário em ' + diasAniv + (diasAniv === 1 ? ' dia' : ' dias')}</span>` : ''}</div>
    ${p.cliente_id && pode('gestao') ? abasFicha('dados') : ''}
    ${resumoPessoa(D, p, verDocs)}
    <div class="botoes4" style="margin-top:12px">
      <button class="sec" id="novaCot">Nova cotação</button>
      <button class="sec" id="linkCad">Link de cadastro</button>
      <button class="sec" id="editarP">Editar</button>
    </div>
    ${MSG ? `<div class="config" style="margin-top:10px">${MSG}</div>` : ''}
    ${faltam.length ? `<div class="sub" style="color:var(--alerta)">Falta ${faltam.join(' e ')} para emitir. Mande o link de cadastro para o cliente preencher.</div>` : ''}
    ${soNegocio ? '' : `<div class="numeros" style="margin-top:12px">
      ${verValor(X) ? `<${tg} class="num destaque"><div class="l">Investimento</div><div class="v">${brlC(r.total)}</div><div class="d">${r.n} ${r.n === 1 ? 'emissão' : 'emissões'}</div></${tf}>` : `<${tg} class="num destaque"><div class="l">Compras</div><div class="v">${r.n}</div><div class="d">${r.ultima ? 'última viagem ' + new Date(r.ultima + 'T12:00:00').toLocaleDateString('pt-BR') : 'nenhuma ainda'}</div></${tf}>`}
      ${verValor(X) ? `<${tg} class="num"><div class="l">Ticket médio</div><div class="v">${r.n ? brlC(r.ticket) : '-'}</div><div class="d">por emissão</div></${tf}>` : ''}
    </div>`}
    ${(p.papeis || []).includes('fornecedor') && verValor(X) ? (() => { const k = norm(p.nome), em = (D.emissoes || []).filter(e => norm(e.fornecedor) === k && (+e.custo || 0) > 0), ap = em.filter(e => !e.pago_fornecedor), sm = (L) => L.reduce((t, e) => t + (+e.custo || 0), 0);
      return `<section class="bloco"><h2>Como fornecedor</h2><div class="lin"><span>Compras da Maktub</span><span>${em.length} · ${brlC(sm(em))}</span></div><div class="lin"><span>A pagar</span><span style="color:${ap.length ? 'var(--alerta)' : 'inherit'}">${ap.length ? ap.length + ' · ' + brlC(sm(ap)) : 'nada'}</span></div>${ap.length && X.irPagar ? '<button class="sec" type="button" id="irPagarF" style="width:100%;margin-top:8px">Ver e pagar ›</button>' : ''}</section>`; })() : ''}
    ${(() => { const em = (D.emissoes || []).filter(e => e.pessoa_id === p.id); const g = {}; em.forEach(e => { const k = serv(e); g[k] = g[k] || { n: 0, v: 0 }; g[k].n++; g[k].v += Number(e.valor_receber) || 0; }); const L = Object.entries(g).sort((a, b) => b[1].v - a[1].v); return L.length ? `<section class="bloco" id="jaComprou"><h2>O que já comprou</h2>${L.map(([k, x]) => `<div class="lin" style="font-weight:600"><span>${esc(k)}</span><span>${verValor(X) ? brlC(x.v) + ' · ' : ''}${x.n}</span></div>${em.filter(e => serv(e) === k).sort((a, b) => String(b.data_negociacao || '').localeCompare(String(a.data_negociacao || ''))).map(e => linhaEmissao([e], verDocs, verValor(X) ? brlC(e.valor_receber) : '')).join('')}`).join('')}</section>` : ''; })()}

    <section class="bloco"><h2>Contato</h2>
      ${lin('Apelido', esc(p.apelido))}${lin('Celular', zap ? elo(zap, p.celular) : esc(p.celular))}${lin('E-mail', elo('mailto:' + p.email, p.email))}${lin('Instagram', esc(p.instagram))}
      ${lin('Aceita comunicação', p.aceita_comunicacao ? 'Sim' : 'Não informado')}
      ${!p.celular && !p.email ? '<div class="vazio">Sem contato cadastrado.</div>' : ''}
    </section>
    <section class="bloco"><h2>Para emitir</h2>
      ${lin('Nascimento', p.nascimento ? new Date(p.nascimento + 'T12:00:00').toLocaleDateString('pt-BR') + ` (${idade(p.nascimento)} anos)` : falta)}
      ${lin('Sexo', { F: 'Feminino', M: 'Masculino', N: 'Prefere não informar' }[p.sexo] || '')}
      ${verDocs ? `${lin('CPF', doc && doc.cpf ? esc(fmtCpf(doc.cpf)) : falta)}
        ${doc && doc.passaporte ? lin('Passaporte', esc(doc.passaporte) + (doc.passaporte_validade ? ' · vence ' + new Date(doc.passaporte_validade + 'T12:00:00').toLocaleDateString('pt-BR') : '')) : ''}
        ${doc ? lin('Nacionalidade', esc(doc.nacionalidade)) : ''}
        ${doc && doc.visto ? lin('Visto', esc(doc.visto) + (doc.visto_validade ? ' · vence ' + new Date(doc.visto_validade + 'T12:00:00').toLocaleDateString('pt-BR') : '')) : ''}`
      : lin('Documentos', p.tem_documentos ? 'Cadastrados (visíveis para quem emite)' : 'Não cadastrados')}
    </section>
    ${verDocs ? `<section class="bloco"><h2>Kit de emissão</h2>
      <div class="sub" style="margin-top:0">Marque quem vai viajar e copie os dados de todos para colar no site da companhia.</div>
      <div id="kitQuem" style="margin-top:8px">${[{ o: p, t: 'Titular' }, ...vinc.map(x => ({ o: x.o, t: x.v.tipo === 'familia' ? 'Família' : 'Viaja junto' }))].map(({ o, t }) => {
        const d = (D.docs || []).find(x => x.pessoa_id === o.id) || {};
        const falta = [!d.cpf && 'CPF', !o.nascimento && 'nascimento'].filter(Boolean);
        return `<label class="fc" style="align-items:flex-start"><input type="checkbox" value="${o.id}" ${o.id === p.id ? 'checked' : ''}><span>${esc(o.nome)} <small style="color:var(--tinta-3)">· ${t}</small>${falta.length ? `<small style="display:block;color:var(--alerta)">falta ${falta.join(' e ')}</small>` : ''}</span></label>`;
      }).join('')}</div>
      <button class="zap" type="button" id="copiarKit" style="margin-top:10px;width:100%">Copiar dados para emitir</button>
    </section>` : ''}
    <section class="bloco" id="comoChegou"><h2>Como chegou</h2>
      ${temOrigem ? (p.origem_canal ? lin('Origem', esc(X.IND.rotuloOrigem(p))) + (indN ? `<button class="lin" data-p="${indN.id}" style="width:100%"><span>Quem indicou</span><span>${esc(indN.nome)} ›</span></button>` : '') + lin('Marcada', [p.origem_definida_por && X.nomeTime ? esc(X.nomeTime(p.origem_definida_por)) : '', p.origem_definida_em ? new Date(p.origem_definida_em).toLocaleDateString('pt-BR') : ''].filter(Boolean).join(' · ')) : '<div class="lin"><span>Origem</span><span style="color:var(--alerta)">não marcada</span></div>') : ''}
      ${p.origem ? lin(temOrigem ? 'Origem antiga (texto)' : 'Origem', esc(p.origem)) : temOrigem ? '' : lin('Origem', 'Não informado')}
      ${ind && (!indN || ind.id !== indN.id) ? `<button class="lin" data-p="${ind.id}" style="width:100%"><span>${temOrigem ? 'Indicado por (antigo)' : 'Indicado por'}</span><span>${esc(ind.nome)} ›</span></button>` : ''}
      ${indicou.length ? `<div class="lin"><span>Indicou</span><span>${indicou.length} ${indicou.length === 1 ? 'pessoa' : 'pessoas'}</span></div>${indicou.map(x => `<button class="lin" data-p="${x.id}" style="width:100%"><span></span><span>${esc(x.nome)} ›</span></button>`).join('')}` : ''}
      ${X.abrirAfiliado && indicou.length ? '<button class="lin" type="button" id="verAfiliado" style="width:100%"><span>Afiliado</span><span>Ver como afiliado ›</span></button>' : ''}
      ${parc ? lin('Afiliado', `${Number(parc.pct || 0).toLocaleString('pt-BR')}% de repasse${parc.evento ? ' · evento' : ''}${parc.ativo === false ? ' · inativo' : ''}`) + (verDocs && doc && doc.parceiro_pix ? lin('Pix', esc(doc.parceiro_pix)) : '') : ''}
      ${temOrigem && (!p.origem_canal || X.ADMIN) ? `<button class="sec" type="button" id="marcarOrigem" style="width:100%;margin-top:8px">${p.origem_canal ? 'Corrigir origem' : 'Marcar origem'}</button><div id="origemForm"></div>` : ''}
      ${temOrigem && p.origem_canal && !X.ADMIN ? '<div class="sub">A origem fica congelada depois de marcada. Para corrigir, peça a um administrador.</div>' : ''}
      ${temOrigem && X.ADMIN ? '<div id="origemHist"></div>' : ''}
    </section>
    <section class="bloco"><h2>Família e acompanhantes</h2>
      ${vinc.map(({ v, o }) => `<div class="lin"><button data-p="${o.id}" style="text-align:left;color:var(--verde);font-weight:600;background:none;border:0;padding:0;font:inherit;cursor:pointer">${esc(o.nome)} ›</button><span>${v.tipo === 'familia' ? 'Família' : 'Viaja junto'} <button class="mini" data-desv="${v.pessoa_a}|${v.pessoa_b}" aria-label="Remover vínculo" style="margin-left:8px;color:var(--tinta-3);background:none;border:0;font-size:18px;line-height:1;cursor:pointer">×</button></span></div>`).join('') || '<div class="vazio">Ninguém vinculado.</div>'}
      <form id="fVinc" class="form" autocomplete="off" style="margin-top:8px">
        <label class="fl"><span>Vincular pessoa</span><input name="nome" list="dlVinc" placeholder="Digite o nome"></label>
        <datalist id="dlVinc">${(D.pessoas || []).filter(o => o.id !== p.id && !vinc.some(x => x.o.id === o.id)).slice(0, 1500).map(o => `<option value="${esc(o.nome)}">`).join('')}</datalist>
        <div class="seg" id="vTipo" style="margin-top:6px"><button type="button" data-v="familia" class="on">Família</button><button type="button" data-v="viaja_com">Viaja junto</button></div>
        <button class="sec" type="submit" style="margin-top:8px;width:100%">Vincular</button>
        <div class="sub">Se a pessoa ainda não tem ficha, ela é criada como passageira.</div>
      </form>
    </section>
    ${X.fornecedores ? (() => { const L = X.fornecedores.doCliente(p.id); const F = X.fornecedores.lista(); return `<section class="bloco"><h2>Hotéis e serviços que usou</h2>
      ${L.length ? L.map(a => { const f = F.find(x => x.id === a.fornecedor_id) || {}; return `<button class="lin" data-forn="${a.fornecedor_id}" style="width:100%;font-size:16px"><span>${esc(f.nome || 'Fornecedor')}<small style="display:block;color:var(--tinta-3)">${X.fornecedores.TIPOS[f.tipo] || ''}${f.cidade ? ' · ' + esc(f.cidade) : ''}${a.comentario ? ' · ' + esc(String(a.comentario).slice(0, 60)) : ''}</small></span><span>${a.nota ? 'nota ' + a.nota : 'sem nota'}<span class="seta">›</span></span></button>`; }).join('') : '<div class="vazio">Nenhuma avaliação registrada.</div>'}
      <button class="sec" type="button" id="avaliarForn" style="margin-top:10px;width:100%">Registrar hotel ou serviço</button></section>`; })() : ''}
    ${atendimentosHtml(D, X, p)}
    ${p.observacoes ? `<section class="bloco"><h2>Anotações</h2><div style="white-space:pre-wrap;color:var(--tinta-2)">${esc(p.observacoes)}</div></section>` : ''}
    ${ADMIN ? '<button class="sec grande" id="arquivarP" style="margin-top:14px;width:100%">Arquivar ficha</button>' : ''}`;
  organizarFicha(P);
  if ($('irPagarF')) $('irPagarF').onclick = () => X.irPagar();
  $('voltar').onclick = () => ir(X, 'lista');
  $('editarP').onclick = () => ir(X, 'editar', p.id);
  P.querySelectorAll('[data-editar]').forEach(b => b.onclick = () => ir(X, 'editar', p.id));
  if ($('verAfiliado')) $('verAfiliado').onclick = () => X.abrirAfiliado(p.id);
  if ($('marcarOrigem')) $('marcarOrigem').onclick = () => {
    const box = $('origemForm'); $('marcarOrigem').hidden = true;
    // na correção, o seletor já abre com a origem atual marcada
    const ini = p.origem_canal ? { canal: p.origem_canal, detalhe: p.origem_detalhe || '', indicado_por: p.origem_indicado_por || null } : {};
    box.innerHTML = `${p.origem_canal ? '<div class="sub">A correção fica registrada no histórico, com quem corrigiu, quando e qual era a origem anterior.</div>' : ''}${X.IND.htmlSeletor(X, ini)}<button class="zap" type="button" id="confOrigem" style="width:100%;margin-top:10px">${p.origem_canal ? 'Salvar correção' : 'Confirmar origem'}</button><button class="sec" type="button" id="cancOrigem" style="width:100%;margin-top:6px">Cancelar</button><div class="sub" id="msgOrigem"></div>`;
    $('cancOrigem').onclick = () => { box.innerHTML = ''; $('marcarOrigem').hidden = false; };
    const S = X.IND.ligarSeletor(box.querySelector('.ind-sel'), X, { pessoa: p, C: { vendas: D.emissoes || [], parceiros: D.parceirosAdm && D.parceirosAdm.length ? D.parceirosAdm : (D.parc || []) } });
    $('confOrigem').onclick = async () => {
      if (p.origem_canal && !await pergunta(`Corrigir a origem de ${p.nome}?\n\nA origem atual é ${X.IND.rotuloOrigem(p)}.`, { sim: 'Corrigir' })) return;
      $('confOrigem').disabled = true; $('msgOrigem').textContent = 'Salvando...';
      const v = await S.valor();
      if (v.erro) { $('confOrigem').disabled = false; $('msgOrigem').textContent = v.erro; return; }
      const r = await X.IND.gravarOrigem(X, p.id, v, !!p.origem_canal);
      if (r.erro) { $('confOrigem').disabled = false; $('msgOrigem').textContent = r.erro; return; }
      X.IND.limparCache(); MSG = 'Origem salva: ' + esc(X.IND.rotuloOrigem(r.ok)) + '.'; telaCRM(P, X);
    };
  };
  if ($('origemHist')) historicoOrigem(X, p);
  // veio do "Corrigir origem" do formulário de edição: abre o corretor já na tela
  if (ABRIR_ORIGEM && $('marcarOrigem')) { ABRIR_ORIGEM = false; $('marcarOrigem').click(); $('comoChegou').scrollIntoView({ block: 'start' }); }
  ABRIR_ORIGEM = false;
  if ($('avaliarForn')) $('avaliarForn').onclick = () => X.fornecedores.avaliar({ pessoa_id: p.id });
  P.querySelectorAll('[data-forn]').forEach(b => b.onclick = () => X.fornecedores.abrir(b.dataset.forn));
  if ($('copiarKit')) $('copiarKit').onclick = async () => {
    const ids = [...P.querySelectorAll('#kitQuem input:checked')].map(c => c.value);
    if (!ids.length) return X.aviso('Marque pelo menos uma pessoa.');
    const txt = textoEmissao(D, ids);
    try { await navigator.clipboard.writeText(txt); X.aviso(ids.length === 1 ? 'Dados copiados.' : `Dados de ${ids.length} pessoas copiados.`); }
    catch (_) { prompt('Copie os dados:', txt); }
  };
  $('novaCot').onclick = () => X.novaCotacao({ cliente: p.nome, contato: p.celular || p.email || '', pessoa_id: p.id, origem: p.origem || '' });
  $('linkCad').onclick = () => gerarLink(P, X, p);
  if ($('fichaAbas')) $('fichaAbas').onclick = (ev) => { const b = ev.target.closest('[data-fa]'); if (b && b.dataset.fa === 'gestao') X.abrirFicha(p.cliente_id); };
  P.querySelectorAll('[data-p]').forEach(b => b.onclick = () => ir(X, 'ficha', b.dataset.p));
  P.querySelectorAll('[data-at]').forEach(b => b.onclick = () => X.abrirAtendimento(b.dataset.at));
  P.querySelectorAll('[data-dgcp]').forEach(b => b.onclick = () => X.copiarDiag && X.copiarDiag(b.dataset.dgcp));
  P.querySelectorAll('[data-ag]').forEach(b => b.onclick = () => X.abrirReuniao(b.dataset.ag));
  let tipo = 'familia';
  $('vTipo').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; tipo = b.dataset.v; [...$('vTipo').children].forEach(x => x.classList.toggle('on', x === b)); };
  P.querySelectorAll('[data-desv]').forEach(b => b.onclick = async () => {
    if (!await pergunta('Desfazer o vínculo entre essas duas fichas?\n\nAs fichas continuam, só deixam de estar ligadas.', { sim: 'Desfazer o vínculo' })) return;
    const [a, c] = b.dataset.desv.split('|');
    const { error } = await X.sb.from('pessoas_vinculos').delete().eq('pessoa_a', a).eq('pessoa_b', c);
    if (error) return X.aviso('Não removeu: ' + error.message);
    D.vinculos = D.vinculos.filter(v => !(v.pessoa_a === a && v.pessoa_b === c)); telaFicha(P, X);
  });
  $('fVinc').onsubmit = async (ev) => {
    ev.preventDefault();
    const nome = ev.target.elements.nome.value.trim(); if (!nome) return;
    let o = (D.pessoas || []).find(x => x.id !== p.id && norm(x.nome) === norm(nome));
    if (!o) {
      const ins = await X.sb.from('pessoas').insert({ nome, papeis: ['passageiro'] }).select().single();
      if (ins.error) return X.aviso('Não criou a ficha: ' + ins.error.message);
      o = ins.data; D.pessoas.push(o);
    }
    const [a, c] = [p.id, o.id].sort();
    const { data, error } = await X.sb.from('pessoas_vinculos').upsert({ pessoa_a: a, pessoa_b: c, tipo }).select().single();
    if (error) return X.aviso('Não vinculou: ' + error.message);
    D.vinculos = (D.vinculos || []).filter(v => !(v.pessoa_a === a && v.pessoa_b === c)).concat(data);
    X.aviso('Vinculado.'); telaFicha(P, X);
  };
  // arquivar no lugar de excluir: a ficha sai das listas, nada é apagado e as vendas continuam ligadas a ela
  if ($('arquivarP')) $('arquivarP').onclick = async () => {
    if (p.cliente_id || p.parceiro_ref) return X.aviso('Esta ficha tem conta da Gestão ou cadastro de parceiro. Use "juntar fichas" em vez de arquivar.');
    const usos = (D.emissoes || []).filter(e => e.pessoa_id === p.id).length + (D.reunioes || []).filter(r => doCard(r, p.id)).length;
    const ok = await X.confirmarFolha('Arquivar a ficha de ' + p.nome + '?', ['Ela sai das fichas de clientes e das buscas.',
      usos ? `As ${usos} vendas e atendimentos dela continuam no app, ligados a ela.` : 'Nada é apagado.', 'Dá para restaurar em Mais, Arquivados. Se a pessoa voltar com o mesmo telefone, e-mail ou CPF, a ficha volta sozinha.'], 'Arquivar');
    if (!ok) return;
    const { error } = await X.sb.from('pessoas').update({ arquivado_em: new Date().toISOString(), arquivado_por: D.meuId }).eq('id', p.id);
    if (error) return X.aviso('Não arquivou: ' + X.limparTec(error.message));
    D.pessoas = D.pessoas.filter(x => x.id !== p.id); X.aviso('Ficha arquivada.'); ir(X, 'lista');
  };
}

// correções de origem desta ficha (gravadas pelo banco em pessoas_origem_correcoes; só o administrador lê)
async function historicoOrigem(X, p) {
  const el = X.$('origemHist'); if (!el) return;
  const { data, error } = await X.sb.from('pessoas_origem_correcoes').select('antes,depois,corrigido_por,corrigido_em,motivo').eq('pessoa_id', p.id).order('corrigido_em', { ascending: false }).limit(20);
  if (error || !data || !data.length || !X.$('origemHist')) return;
  const txt = (o) => { if (!o || !o.canal) return 'sem origem'; const ind = o.indicado_por ? pessoa(X.D, o.indicado_por) : null; return X.IND.rotuloOrigem({ origem_canal: o.canal, origem_detalhe: o.detalhe }) + (ind ? ', por ' + ind.nome : ''); };
  X.$('origemHist').innerHTML = `<div class="sub" style="margin-top:10px">${data.map(c => `Corrigida em ${new Date(c.corrigido_em).toLocaleDateString('pt-BR')}${c.corrigido_por && X.nomeTime && X.nomeTime(c.corrigido_por) ? ' por ' + X.esc(X.nomeTime(c.corrigido_por)) : ''}${c.motivo === 'junção de fichas' ? ' (junção de fichas)' : ''}. Antes: ${X.esc(txt(c.antes))}. Depois: ${X.esc(txt(c.depois))}.`).join('<br>')}</div>`;
}

async function gerarLink(P, X, p) {
  const { data, error } = await X.sb.rpc('cadastro_link', { p_pessoa: p.id });
  if (error) { X.aviso('Link não gerado: ' + error.message); return; }
  const url = `${location.origin}/cadastro/?c=${data}`;
  const primeiro = String(p.nome).split(' ')[0];
  const texto = `Oi, ${primeiro}! Para deixarmos tudo pronto para a emissão, preencha seus dados neste link seguro. Leva 2 minutos: ${url}`;
  const zap = p.celular ? X.zapLink(p.celular, p.nome, texto) : '';
  MSG = `Link de cadastro pronto, válido por 30 dias.<br>${zap ? `<a class="zap" href="${X.esc(zap)}" target="_blank" rel="noopener" style="margin-top:8px;display:inline-flex">${X.ZAP}Enviar pelo WhatsApp</a> ` : ''}<button class="sec" id="copiarLink" style="margin-top:8px">Copiar link</button>`;
  telaFicha(P, X);
  X.$('copiarLink').onclick = async () => { try { await navigator.clipboard.writeText(texto); X.aviso('Mensagem com o link copiada.'); } catch (_) { prompt('Copie o link:', url); } };
}

function telaForm(P, X) {
  const { D, $, esc, campo, pode } = X;
  const nova = VISTA === 'nova';
  const p = nova ? { nome: BUSCA && !/\d{4}/.test(BUSCA) ? BUSCA : '', celular: /\d{8}/.test(so(BUSCA)) ? BUSCA : '', papeis: [], interesse: [] } : pessoa(D, PID);
  if (!p) return ir(X, 'lista');
  const doc = nova ? {} : ((D.docs || []).find(d => d.pessoa_id === p.id) || {});
  const verDocs = pode('emissoes');
  const parceiros = (D.pessoas || []).filter(o => o.id !== p.id && (o.papeis || []).includes('parceiro'));
  const outros = (D.pessoas || []).filter(o => o.id !== p.id);
  const ind = p.indicado_por ? pessoa(D, p.indicado_por) : null;
  // origem nova (colunas origem_*): congelada depois de marcada. Sem as colunas no banco, o formulário antigo continua igual
  const temCol = (D.pessoas || []).length ? 'origem_canal' in D.pessoas[0] : false;
  const indN = p.origem_indicado_por ? pessoa(D, p.origem_indicado_por) : null;
  // quem não é administrador marca alguém como parceiro, mas não desmarca (o cadastro de parceiro é da administração)
  const trancaTipo = !nova && !X.ADMIN && (p.papeis || []).includes('parceiro');
  P.innerHTML = `
    <button class="voltar" id="voltar">‹ Voltar</button>
    <h1 class="titulo" style="margin-top:6px">${nova ? 'Novo <em>cadastro</em>' : 'Editar <em>ficha</em>'}</h1>
    <form id="fP" class="form" autocomplete="off">
      <div class="grupo">Quem é</div>
      <div class="sub" style="margin:0">Tipo de cadastro</div>
      <div class="seg" id="tipoCad" style="margin:6px 0 10px">${[['cliente', 'Cliente'], ['parceiro', 'Afiliado']].map(([k, l]) => `<button type="button" data-t="${k}" class="${((p.papeis || []).includes('parceiro') ? 'parceiro' : 'cliente') === k ? 'on' : ''}" ${trancaTipo ? 'disabled' : ''}>${l}</button>`).join('')}</div>
      ${trancaTipo ? '<div class="sub" style="margin:-4px 0 8px">Só um administrador tira alguém de parceiro.</div>' : ''}
      ${campo('nome', 'Nome completo, como no documento', p.nome, 'text', 'required')}
      ${campo('celular', 'Celular com DDD', p.celular, 'tel', 'inputmode="tel"')}
      <div class="sub" id="dupAviso" hidden></div>
      <div class="grupo">Contato</div>
      ${campo('email', 'E-mail', p.email, 'email')}
      ${campo('instagram', 'Instagram', p.instagram, 'text', 'placeholder="@perfil"')}
      <label class="fc"><input type="checkbox" name="aceita_comunicacao" ${p.aceita_comunicacao ? 'checked' : ''}><span>Aceita receber novidades e convites da Maktub</span></label>
      <div class="grupo">Para emitir</div>
      ${campo('nascimento', 'Data de nascimento', p.nascimento, 'date')}
      <label class="fl"><span>Sexo</span><select name="sexo"><option value="">-</option>${[['F', 'Feminino'], ['M', 'Masculino'], ['N', 'Prefere não informar']].map(([v, l]) => `<option value="${v}" ${p.sexo === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      ${verDocs ? `${campo('cpf', 'CPF', doc.cpf ? fmtCpf(doc.cpf) : '', 'text', 'inputmode="numeric"')}
        <details ${doc.passaporte || doc.visto ? 'open' : ''} style="margin-top:8px"><summary style="color:var(--verde);font-weight:600;cursor:pointer">Viagem internacional</summary>
          ${campo('passaporte', 'Passaporte', doc.passaporte)}${campo('passaporte_validade', 'Validade do passaporte', doc.passaporte_validade, 'date')}
          ${campo('nacionalidade', 'Nacionalidade', doc.nacionalidade || '', 'text', 'placeholder="Brasileira"')}
          ${campo('visto', 'Visto', doc.visto, 'text', 'placeholder="Ex.: EUA B1/B2"')}${campo('visto_validade', 'Validade do visto', doc.visto_validade, 'date')}
        </details>` : '<div class="sub">CPF e passaporte ficam visíveis só para quem tem a permissão de emissão.</div>'}
      <div class="grupo">Como chegou</div>
      ${temCol ? (p.origem_canal ? `<div class="sub" style="margin-top:0">Origem: <b>${esc(X.IND.rotuloOrigem(p))}</b>${indN ? ' · indicado por ' + esc(indN.nome) : ''}. Fica congelada${X.ADMIN ? '.' : '; para corrigir, peça a um administrador.'}</div>${X.ADMIN ? '<button class="sec" type="button" id="irCorrigirOrigem" style="width:100%;margin-top:6px">Corrigir origem na ficha ›</button>' : ''}`
        : `${X.IND.htmlSeletor(X, {})}<div class="sub" id="dicaOrigem">${(p.papeis || []).includes('parceiro') ? 'Opcional para parceiro.' : nova ? 'Obrigatório para lead e cliente. Passageiro e fornecedor não precisam.' : 'Esta ficha ainda está sem origem. Se souber, marque agora.'}</div>`)
        + (p.origem ? `<div class="sub">Origem antiga (texto): ${esc(p.origem)}${ind ? ' · indicado por ' + esc(ind.nome) : ''}</div>` : '')
        + campo('apelido', 'Apelido (opcional)', p.apelido || '', 'text', 'placeholder="Como a pessoa é chamada"') : `
      <label class="fl"><span>Origem</span><select name="origem"><option value="">-</option>${[...new Set([...ORIGENS, p.origem].filter(Boolean))].map(o => `<option ${norm(o) === norm(p.origem) ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>
      <label class="fl"><span>Indicado por</span><input name="indicado" list="dlInd" value="${esc(ind ? ind.nome : '')}" placeholder="Nome de quem indicou"></label>`}
      <datalist id="dlInd">${[...parceiros.map(o => o.nome), ...(D.parc || []).map(x => x.nome).filter(n => !parceiros.some(o => norm(o.nome) === norm(n))), ...outros.filter(o => !parceiros.includes(o)).map(o => o.nome)].slice(0, 1500).map(n => `<option value="${esc(n)}">`).join('')}</datalist>
      <div class="grupo">Interesse</div>
      <div class="chips" id="interP" style="flex-wrap:wrap">${Object.entries(INTERESSES).map(([k, l]) => `<button type="button" data-k="${k}" class="${(p.interesse || []).includes(k) ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="grupo">Situação</div>
      <div class="chips" id="papeis" style="flex-wrap:wrap">${[['cliente', 'Já comprou antes do app'], ['passageiro', 'Passageiro'], ...(X.ADMIN ? [['fornecedor', 'Fornecedor (compramos dele)'], ['socio', 'Sócio da Maktub'], ['colaborador', 'Colaborador da Maktub']] : [])].map(([k, l]) => `<button type="button" data-k="${k}" class="${(p.papeis || []).includes(k) ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div id="parcCampos" ${(p.papeis || []).includes('parceiro') ? '' : 'hidden'}><div class="duas-col">${X.ADMIN ? campo('parc_pct', 'Remuneração do afiliado (%)', '', 'number', 'placeholder="10"') : ''}${verDocs ? campo('parceiro_pix', 'Chave Pix do afiliado', doc.parceiro_pix) : ''}</div>${X.ADMIN ? '<label class="fc"><input type="checkbox" name="parc_evento"><span>Este afiliado é um evento (quem vier por ele conta como Indicação de afiliado, mesmo com 0%)</span></label><div class="sub" style="margin-top:0">O percentual vale para as próximas vendas que ele indicar. O WhatsApp é o celular da ficha. Para evento, use o nome do evento no cadastro (ex.: Congresso X 2026).</div>' : '<div class="sub" style="margin-top:0">O percentual de repasse do afiliado é definido por um administrador.</div>'}</div>
      <div class="sub">Lead vira cliente sozinho na primeira compra (emissão ou atendimento fechado). Gestão é marcada quando a pessoa entra na Gestão de Milhas.</div>
      <label class="fl"><span>Anotações</span><textarea name="observacoes" rows="3">${esc(p.observacoes || '')}</textarea></label>
      <button class="zap grande" type="submit" id="salvarP" style="margin-top:14px;width:100%">${nova ? 'Cadastrar' : 'Salvar'}</button>
      <div class="sub" id="msgP"></div>
    </form>`;
  const f = $('fP');
  const SO = temCol && !p.origem_canal ? X.IND.ligarSeletor(f.querySelector('.ind-sel'), X, { pessoa: nova ? null : p, C: { vendas: D.emissoes || [], parceiros: D.parceirosAdm && D.parceirosAdm.length ? D.parceirosAdm : (D.parc || []) } }) : null;
  const papeis = new Set(p.papeis || []);
  const inter = new Set(p.interesse || []);
  $('interP').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; const k = b.dataset.k; inter.has(k) ? inter.delete(k) : inter.add(k); b.classList.toggle('on', inter.has(k)); };
  // tipo de cadastro: parceiro não precisa de origem e ganha os campos de parceiro
  const dicaOri = () => { const d = f.querySelector('#dicaOrigem'); if (d) d.textContent = papeis.has('parceiro') ? 'Opcional para parceiro.' : nova ? 'Obrigatório para lead e cliente. Passageiro e fornecedor não precisam.' : 'Esta ficha ainda está sem origem. Se souber, marque agora.'; };
  $('tipoCad').onclick = (e) => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.dataset.t === 'parceiro') papeis.add('parceiro'); else papeis.delete('parceiro');
    $('tipoCad').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    $('parcCampos').hidden = !papeis.has('parceiro'); dicaOri();
  };
  $('papeis').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; const k = b.dataset.k; papeis.has(k) ? papeis.delete(k) : papeis.add(k); b.classList.toggle('on', papeis.has(k)); if (k === 'parceiro') $('parcCampos').hidden = !papeis.has(k); };
  if (X.ADMIN && p.parceiro_ref) X.sb.from('parceiros').select('*').eq('id', p.parceiro_ref).maybeSingle().then(({ data }) => { if (data && f.elements.parc_pct && !f.elements.parc_pct.value) f.elements.parc_pct.value = data.pct ?? ''; if (data && f.elements.parc_evento) { f.elements.parc_evento.checked = !!data.evento; f.elements.parc_evento.dataset.tem = 'evento' in data ? '1' : ''; } });
  $('voltar').onclick = () => nova ? ir(X, 'lista') : ir(X, 'ficha', p.id);
  // o aviso de "sair sem salvar" já vem do ir (X.sairOk)
  if ($('irCorrigirOrigem')) $('irCorrigirOrigem').onclick = () => { ABRIR_ORIGEM = true; ir(X, 'ficha', p.id); if (VISTA !== 'ficha') ABRIR_ORIGEM = false; };
  // avisa na hora se a pessoa já tem ficha
  const checar = () => {
    const t = tel(f.elements.celular.value), em = norm(f.elements.email.value), cp = f.elements.cpf ? so(f.elements.cpf.value) : '';
    const o = (D.pessoas || []).find(x => x.id !== p.id && ((t && tel(x.celular) === t) || (em && norm(x.email) === em) || (cp.length === 11 && (D.docs || []).some(d => d.pessoa_id === x.id && so(d.cpf) === cp))));
    $('dupAviso').hidden = !o;
    if (o) { $('dupAviso').innerHTML = `<span style="color:var(--alerta)">Já existe uma ficha com esse contato: <button type="button" id="abrirDup" style="color:var(--verde);font-weight:600;text-decoration:underline">${esc(o.nome)}</button></span>`; $('abrirDup').onclick = () => ir(X, 'ficha', o.id); }
    return o;
  };
  ['celular', 'email', 'cpf'].forEach(n => { if (f.elements[n]) f.elements[n].onblur = checar; });
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const falhas = []; // o que salvou só em parte: aparece no fim, num aviso que não some sozinho
    const g = (n) => f.elements[n] ? f.elements[n].value.trim() : '';
    if (!g('nome')) return;
    if (nova && checar()) { $('msgP').textContent = 'Essa pessoa já tem ficha. Abra a ficha existente acima.'; return; }
    const cpf = so(g('cpf'));
    if (g('cpf') && cpf.length !== 11) { $('msgP').textContent = 'O CPF precisa ter 11 números.'; return; }
    // origem: obrigatória no cadastro novo de lead ou cliente
    let ori = null;
    if (SO) {
      if (SO.escolhido()) { ori = await SO.valor(); if (ori.erro) { $('msgP').textContent = ori.erro; return; } }
      else if (nova && !['passageiro', 'fornecedor', 'parceiro'].some(k => papeis.has(k))) { $('msgP').textContent = 'Escolha de onde a pessoa veio (Como chegou).'; return; }
    }
    const indNome = norm(g('indicado'));
    let indP = indNome ? (D.pessoas || []).find(o => o.id !== p.id && norm(o.nome) === indNome) : null;
    if (indNome && !indP) {
      const pc = (D.parc || []).find(x => norm(x.nome) === indNome);
      const ins = await X.sb.from('pessoas').insert({ nome: g('indicado').replace(/\s+/g, ' '), papeis: pc ? ['parceiro'] : [], ...(pc ? { parceiro_ref: pc.id } : {}) }).select().single();
      if (ins.error) { $('msgP').textContent = X.limparTec('Não criou a ficha de quem indicou: ' + ins.error.message); return; }
      indP = ins.data; D.pessoas.push(indP); X.aviso(`Ficha de ${indP.nome} criada${pc ? ' como parceira' : ''}.`);
    }
    const row = { nome: g('nome').replace(/\s+/g, ' '), celular: g('celular') || null, email: g('email') || null, instagram: g('instagram') || null,
      aceita_comunicacao: f.elements.aceita_comunicacao.checked, nascimento: g('nascimento') || null, sexo: g('sexo') || null,
      ...(!temCol ? { origem: g('origem') || null, indicado_por: indP ? indP.id : null } : nova ? { origem: ori ? X.IND.ROTULO[ori.origem_canal] : null, indicado_por: ori ? ori.origem_indicado_por : null } : {}),
      ...(temCol ? { apelido: g('apelido') || null, ...(ori || {}) } : {}), observacoes: g('observacoes') || null,
      papeis: [...new Set([...papeis, ...(p.papeis || []).filter(k => k === 'gestao' || (!X.ADMIN && (k === 'parceiro' || k === 'socio' || k === 'colaborador')))])].filter(k => k !== 'lead'), interesse: [...inter] };
    $('salvarP').disabled = true; $('msgP').textContent = 'Salvando...';
    const q = nova ? X.sb.from('pessoas').insert(row).select().single() : X.sb.from('pessoas').update(row).eq('id', p.id).select().single();
    const { data, error } = await q;
    if (error) { $('salvarP').disabled = false; $('msgP').textContent = X.limparTec ? X.limparTec('Não salvou: ' + error.message) : 'Não salvou: ' + error.message; return; }
    if (X.ADMIN) {
      const eraParc = (p.papeis || []).includes('parceiro'), ehParc = papeis.has('parceiro');
      if (ehParc) {
        const prow = { nome: row.nome, whatsapp: row.celular, ativo: true };
        if (g('parc_pct') !== '') prow.pct = Number(String(g('parc_pct')).replace(',', '.')) || 0;
        // evento (76-parceiro-evento.sql): só grava quando muda, para não mexer em cadastro antigo à toa
        if (f.elements.parc_evento && (f.elements.parc_evento.checked || f.elements.parc_evento.dataset.tem)) prow.evento = f.elements.parc_evento.checked;
        const r = data.parceiro_ref ? await X.sb.from('parceiros').update(prow).eq('id', data.parceiro_ref) : await X.sb.from('parceiros').insert({ pct: 0, ...prow }).select().single();
        if (r.error) falhas.push('o cadastro de parceiro não salvou (' + X.limparTec(r.error.message) + ')');
        else if (!data.parceiro_ref && r.data) { const u = await X.sb.from('pessoas').update({ parceiro_ref: r.data.id }).eq('id', data.id).select().single(); if (!u.error) Object.assign(data, u.data); }
      } else if (eraParc && data.parceiro_ref) await X.sb.from('parceiros').update({ ativo: false }).eq('id', data.parceiro_ref);
    }
    if (verDocs) {
      const d = { pessoa_id: data.id, cpf: cpf ? fmtCpf(cpf) : null, passaporte: g('passaporte') || null, passaporte_validade: g('passaporte_validade') || null,
        nacionalidade: g('nacionalidade') || null, visto: g('visto') || null, visto_validade: g('visto_validade') || null };
      if (f.elements.parceiro_pix) d.parceiro_pix = g('parceiro_pix') || null;
      const temAlgo = Object.entries(d).some(([k, v]) => k !== 'pessoa_id' && v);
      if (temAlgo || (D.docs || []).some(x => x.pessoa_id === data.id)) {
        const r2 = await X.sb.from('pessoas_documentos').upsert(d).select().single();
        if (r2.error) falhas.push('os documentos (CPF, passaporte, visto) não salvaram (' + X.limparTec(r2.error.message) + ')');
        else { D.docs = (D.docs || []).filter(x => x.pessoa_id !== data.id).concat(r2.data); data.tem_documentos = !!(r2.data.cpf || r2.data.passaporte); }
      }
    }
    // cliente da Gestão: o nome também mora na carteira (é o que aparece no painel do cliente). Mudou na ficha, muda lá.
    // O e-mail não é copiado: na carteira ele é o login do cliente no painel.
    if (!nova && data.cliente_id && X.pode('gestao') && p.nome !== data.nome) {
      const cg = await X.sb.from('clientes').update({ nome_completo: data.nome }).eq('id', data.cliente_id);
      if (cg.error) falhas.push('o nome na carteira da Gestão não foi atualizado (' + X.limparTec(cg.error.message) + ')');
      else { const cl = (D.clientes || []).find(x => x.id === data.cliente_id); if (cl) cl.nome_completo = data.nome; }
    }
    const i = D.pessoas.findIndex(x => x.id === data.id); if (i >= 0) D.pessoas[i] = data; else D.pessoas.push(data);
    if (falhas.length) alert('A ficha foi salva, mas ' + falhas.join(' e ') + '. Abra a ficha e tente de novo.');
    X.aviso(nova ? 'Contato cadastrado.' : 'Ficha atualizada.');
    BUSCA = ''; ir(X, 'ficha', data.id);
  };
}

function telaDups(P, X) {
  const { D, $, esc, brlC } = X;
  const L = (D.dups || []).map(d => ({ d, a: pessoa(D, d.pessoa_a), b: pessoa(D, d.pessoa_b) })).filter(x => x.a && x.b);
  const usos = (p) => { const r = resumo(D, p.id); const at = (D.reunioes || []).filter(x => doCard(x, p.id)).length; return `${r.n} ${r.n === 1 ? 'emissão' : 'emissões'}${r.n ? ' · ' + brlC(r.total) : ''} · ${at} ${at === 1 ? 'atendimento' : 'atendimentos'}`; };
  const card = (p) => `<div style="flex:1;min-width:0"><b style="color:var(--verde)">${esc(p.nome)}</b><div class="meta" style="color:var(--tinta-2);font-size:16px;margin-top:4px">${esc(p.celular || 'sem celular')}<br>${esc(p.email || 'sem e-mail')}<br>${(p.papeis || []).map(k => PAPEIS[k]).join(', ')}<br>${usos(p)}</div></div>`;
  P.innerHTML = `
    <button class="voltar" id="voltar">‹ Voltar</button>
    <h1 class="titulo" style="margin-top:6px">Fichas <em>duplicadas</em></h1>
    <div class="sub">Mesmo nome, mas com telefone, e-mail ou CPF diferentes. Junte se for a mesma pessoa; se não for, marque como pessoas diferentes.</div>
    <button class="sec grande" id="buscarDups" style="margin-top:12px;width:100%">Procurar mais possíveis duplicadas</button>
    ${L.length ? L.map(({ d, a, b }) => `<section class="bloco">
      <div class="sub" style="margin:0 0 8px">${esc(d.motivo || '')}</div>
      <div style="display:flex;gap:12px">${card(a)}${card(b)}</div>
      <div class="botoes4" style="margin-top:10px"><button class="zap" data-j="${d.id}|${a.id}|${b.id}">Juntar na primeira</button><button class="zap" data-j="${d.id}|${b.id}|${a.id}">Juntar na segunda</button><button class="sec" data-s="${d.id}" style="grid-column:1/-1">São pessoas diferentes</button></div>
    </section>`).join('') : '<div class="vazio" style="margin-top:14px">Nada para confirmar.</div>'}`;
  $('voltar').onclick = () => ir(X, 'lista');
  $('buscarDups').onclick = async () => {
    $('buscarDups').disabled = true; $('buscarDups').textContent = 'Procurando...';
    const { data, error } = await X.sb.rpc('pessoas_buscar_duplicadas');
    if (error) { $('buscarDups').disabled = false; $('buscarDups').textContent = 'Procurar mais possíveis duplicadas'; return X.aviso('Não procurou: ' + error.message); }
    X.aviso(data ? `${data} ${data === 1 ? 'nova para revisar' : 'novas para revisar'}.` : 'Nenhuma nova encontrada.');
    await X.recarregar(); ir(X, 'dups');
  };
  P.querySelectorAll('[data-j]').forEach(btn => btn.onclick = async () => {
    const [dup, manter, remover] = btn.dataset.j.split('|');
    if (!await pergunta('Juntar as duas fichas?\n\nTudo o que está na outra passa para esta. Isso não pode ser desfeito.', { sim: 'Juntar', perigo: true })) return;
    btn.disabled = true;
    const { error } = await X.sb.rpc('pessoas_juntar', { p_manter: manter, p_remover: remover });
    if (error) { btn.disabled = false; return X.aviso('Não juntou: ' + error.message); }
    X.aviso('Fichas juntadas.'); await X.recarregar(); ir(X, 'dups');
  });
  P.querySelectorAll('[data-s]').forEach(btn => btn.onclick = async () => {
    const { error } = await X.sb.rpc('pessoas_separar', { p_dup: btn.dataset.s });
    if (error) return X.aviso('Não salvou: ' + error.message);
    D.dups = D.dups.filter(x => x.id !== btn.dataset.s); telaDups(P, X);
  });
}
