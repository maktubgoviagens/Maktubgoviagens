// Maktub Go: nota fiscal da venda (NFS-e Nacional pela função nota-fiscal do Supabase).
// Precisa do 98-notas-fiscais.sql. Enquanto ele não roda, este módulo não mostra nada.
// Em simulação, só a administração vê o botão e nenhuma nota sai de verdade.
const brl = (x) => (+x || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const br = (s) => String(s || '').slice(0, 10).split('-').reverse().join('/');
let NOTAS = null, MODO = null, AUTO = null, FILA = {}, PEDIDO = null; // NOTAS: emissao_id -> nota mais recente

export function carregar(sb) {
  return PEDIDO = PEDIDO || (async () => {
    const [c, n, q] = await Promise.all([sb.from('nota_config').select('*').eq('id', 1).maybeSingle(), sb.from('notas_fiscais').select('*').order('criado_em'), sb.from('nota_fila').select('*')]);
    if (c.error || n.error || !c.data) return false;
    MODO = c.data.modo; AUTO = c.data.auto_desde || null; FILA = {}; (q.data || []).forEach(x => { FILA[x.emissao_id] = x; }); NOTAS = {}; n.data.forEach(x => { NOTAS[x.emissao_id] = x; (x.emissoes_extra || []).forEach(id => { NOTAS[id] = x; }); }); // nota única do card: as outras vendas apontam para ela
    return true;
  })();
}

const rotulo = (n) => ({ enviando: 'Nota a confirmar: atualizar', queued: 'Nota sendo emitida: atualizar', processing: 'Nota sendo emitida: atualizar', cancelling: 'Cancelamento em análise: atualizar' }[n.status]);

// venda com nota em andamento ou emitida (dela ou da nota única do card)
export const temNota = (id) => { const n = NOTAS && NOTAS[id]; return !!n && !['error', 'cancelled'].includes(n.status) && n.ambiente !== 'homologacao'; };
// itens do card que entram na mesma nota: todos precisam estar recebidos e com o fornecedor pago
const pronto = (x) => x.pago && (/gest[aã]o/i.test(x.servico || '') || !(+x.custo > 0) || x.pago_fornecedor);
// a descrição da nota única: cada item na ordem da viagem
const descricaoG = (G) => [...G].sort((a, b) => String(a.data_ida || '9').localeCompare(String(b.data_ida || '9'))).map(descricaoDe).filter(Boolean).join('; ');

// botão no cartão da venda. grupo: as outras vendas do mesmo card que saem na mesma nota
export function botao(e, { esc, admin, deveForn, grupo = [] }) {
  if (!NOTAS || (MODO === 'simulacao' && !admin)) return '';
  const n = NOTAS[e.id], b = (acao, cx, txt, cls = '') => `<button type="button" data-nf="${acao}" data-nf-id="${e.id}" class="${cls}"><span class="cx">${cx}</span><span>${txt}</span></button>`;
  if (n && rotulo(n)) return b('status', '…', rotulo(n));
  const teste = n && n.ambiente === 'homologacao';
  if (n && n.status === 'issued' && !teste) return (n.arquivo_pdf ? '' : b('status', '↓', 'Buscar o PDF da nota')) + (admin ? b('cancelar', '×', `Cancelar a nota ${esc(n.numero || '')}`) : '');
  const cancelada = n && n.status === 'cancelled' && !teste;
  if (cancelada && !admin) return '';
  if ((e.nota_gerada && !cancelada) || !e.pago || (deveForn && !e.pago_fornecedor) || !grupo.every(pronto)) return '';
  const juntos = grupo.length ? ` (${grupo.length + 1} itens do card juntos)` : '';
  if (MODO === 'simulacao') return b('emitir', '+', 'Simular nota fiscal');
  if (AUTO && (!n || teste) && String(e.data_negociacao || '') >= AUTO) { // sem o 99-nota-automatica.sql, AUTO é vazio
    const m = (FILA[e.id] || {}).motivo;
    return m ? b('emitir', '!', 'Nota parada: ' + esc(m), 'conf') : b('emitir', '+', 'Nota sai sozinha em minutos · emitir agora');
  }
  return b('emitir', n && n.status === 'error' ? '!' : '+', n && n.status === 'error' ? 'Nota recusada: corrigir' : cancelada ? 'Emitir nota nova' : teste ? 'Emitir de novo (a anterior foi teste)' : 'Emitir nota fiscal' + juntos, n && n.status === 'error' ? 'conf' : '');
}

// situação da nota para as etiquetas do card: 'emitindo', 'parada' ou null (sem nota em andamento)
export function situacao(e) {
  if (!NOTAS || MODO === 'simulacao') return null;
  const n = NOTAS[e.id];
  if (n && rotulo(n) && n.status !== 'cancelling') return 'emitindo';
  return e.pago && !e.nota_gerada && ((n && n.status === 'error') || ((FILA[e.id] || {}).motivo && !(n && rotulo(n)))) ? 'parada' : null;
}

// vendas cuja nota devia ter saído e parou: a emissão automática deu um motivo ou a prefeitura recusou
export const paradas = (L) => !NOTAS || MODO === 'simulacao' ? [] : (L || []).filter(e => e.pago && !e.nota_gerada).map(e => {
  const n = NOTAS[e.id], m = (FILA[e.id] || {}).motivo;
  return n && n.status === 'error' ? { e, motivo: 'Recusada: ' + (n.erro || 'sem detalhe') } : m && !(n && rotulo(n)) ? { e, motivo: m } : null;
}).filter(Boolean);

async function chamar(sb, body) {
  const { data, error } = await sb.functions.invoke('nota-fiscal', { body });
  if (error) { let m = error.message; try { m = (await error.context.json()).erro || m; } catch (_) {} throw new Error(m); }
  if (data && data.erro) throw new Error(data.erro);
  return data;
}
const espera = (ms) => new Promise(ok => setTimeout(ok, ms));

export const descricaoDe = (e) => /gest[aã]o/i.test(e.servico || '') ? ''
  : [e.origem && e.destino ? `Passagem: ${e.origem} x ${e.destino}` : (e.produto && !/@/.test(e.produto) ? `${e.servico}: ${e.produto}` : e.servico), e.localizador ? 'Localizador: ' + e.localizador : ''].filter(Boolean).join(' ');

const dig = (x) => String(x || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
const fmtDoc = (x) => { const d = dig(x); return d.length === 11 ? d.replace(/(...)(...)(...)(..)/, '$1.$2.$3-$4') : d.length === 14 ? d.replace(/(..)(...)(...)(....)(..)/, '$1.$2.$3/$4-$5') : d; };
const hoje = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

// de quem pode ser a nota: ficha do cliente, documento da venda, passageiros e quem já recebeu nota deste cliente (inclusive empresa)
export function sugestoes(e, D, notas = Object.values(NOTAS || {})) {
  const L = [], docs = D.docs || [], pes = new Map((D.pessoas || []).map(p => [p.id, p])), docDe = (id) => dig((docs.find(d => d.pessoa_id === id) || {}).cpf);
  const por = (doc, nome, de) => { doc = dig(doc); if ((doc.length === 11 || doc.length === 14) && nome && !L.some(x => x.doc === doc)) L.push({ doc, nome, de }); };
  const dono = (doc) => { const d = docs.find(x => dig(x.cpf) === dig(doc)); return d && (pes.get(d.pessoa_id) || {}).nome; };
  const vendasDele = new Set(e.pessoa_id ? D.emissoes.filter(x => x.pessoa_id === e.pessoa_id).map(x => x.id) : []);
  por(e.cpf_nf, dono(e.cpf_nf) || e.comprador, 'da venda');
  por(docDe(e.pessoa_id), (pes.get(e.pessoa_id) || {}).nome, 'da ficha');
  (D.passageiros || []).filter(x => x.emissao_id === e.id).forEach(x => por(docDe(x.pessoa_id), (pes.get(x.pessoa_id) || {}).nome, 'passageiro'));
  notas.filter(n => vendasDele.has(n.emissao_id)).forEach(n => por(n.tomador_doc, n.tomador_nome, dig(n.tomador_doc).length === 14 ? 'empresa' : 'nota anterior'));
  return L;
}

// nome de ficha que não é o do documento: anotação, apelido entre parênteses ou um nome só
export const nomeRuim = (nome, doc) => dig(doc).length !== 14 && (/[\/()\d#@]/.test(nome || '') || /(^|\s)(espos[ao]|marido|filh[ao]|irm[ãa]o?|sr|sra)\.?(\s|$)/i.test(nome || '') || String(nome || '').trim().split(/\s+/).length < 2);
const curto = (nome) => { const p = String(nome || '').trim().split(/\s+/); return p.length > 2 ? p[0] + ' ' + p[p.length - 1] : p.join(' '); };
// razão social pelo CNPJ, na base pública (sem resposta, a pessoa digita)
async function razaoSocial(cnpj) {
  try { const r = await fetch('https://brasilapi.com.br/api/cnpj/v1/' + cnpj, { signal: AbortSignal.timeout(8000) }); return r.ok ? String((await r.json()).razao_social || '') : ''; } catch (_) { return ''; }
}

// folha: confere os dados, valida na Notaas e só então emite
function folha(e, pagoEm, ctx) {
  const { sb, esc, D, aviso } = ctx, n = NOTAS[e.id], S = sugestoes(e, D), donoDe = (doc) => { const d = dig(doc) && (D.docs || []).find(x => dig(x.cpf) === dig(doc)); return d ? (D.pessoas || []).find(p => p.id === d.pessoa_id) : null; }, s0 = n ? { doc: n.tomador_doc, nome: (donoDe(n.tomador_doc) || {}).nome || n.tomador_nome } : S[0] || { doc: '', nome: ((D.pessoas || []).find(p => p.id === e.pessoa_id) || {}).nome || e.comprador };
  // o CPF digitado vai para a ficha do cliente quando ela ainda não tem nenhum
  const semCpf = e.pessoa_id && !(D.docs || []).some(d => d.pessoa_id === e.pessoa_id && dig(d.cpf));
  // a data do pagamento, se foi neste mês; senão, hoje
  const data0 = pagoEm && pagoEm.slice(0, 7) === hoje().slice(0, 7) ? pagoEm : hoje();
  const G = [e, ...(ctx.grupo ? ctx.grupo(e) : [])]; // nota única do card
  const gestao = /gest[aã]o/i.test(e.servico || ''), venda = G.reduce((t, x) => t + (+x.valor_receber || 0), 0), custo = gestao ? 0 : G.reduce((t, x) => t + (+x.custo || 0), 0), sim = MODO === 'simulacao';
  return new Promise((ok) => {
    const el = document.createElement('div'); el.className = 'folha';
    const cp = (nome, txt, v, extra = '') => `<label class="fl"><span>${txt}</span><input name="${nome}" value="${esc(v || '')}" required ${extra}></label>`;
    el.innerHTML = `<div class="folha-fundo"></div><div class="folha-caixa" role="dialog" aria-label="Nota fiscal"><div class="ac-ftit">${sim ? 'Simular nota fiscal' : 'Emitir nota fiscal'}</div>
      ${sim ? '<p class="ac-fl">Modo de simulação: a Notaas confere os dados e nenhuma nota é emitida.</p>' : ''}
      ${n && n.status === 'error' ? `<p class="ac-fl"><span class="menos">Recusada antes: ${esc(n.erro || 'sem detalhe')}</span></p>` : ''}
      ${G.length > 1 ? `<p class="ac-fl"><b>Nota única do card:</b> ${G.length} itens juntos (${G.map(x => esc(x.localizador || x.servico || 'item')).join(', ')}).</p>` : ''}
      <p class="ac-fl">Venda ${brl(venda)} · custo ${brl(custo)} · <b>base da nota ${brl(venda - custo)}</b></p>
      <form autocomplete="off">
        <div class="sub" style="margin-top:10px">Nota para</div>
        <div class="chips" data-sug style="flex-wrap:wrap;margin-top:6px">${S.map((x, i) => `<button type="button" data-i="${i}" class="${x.doc === dig(s0.doc) ? 'on' : ''}">${esc(curto(x.nome))} · ${x.doc.length === 14 ? 'CNPJ' : 'CPF'} ${x.de}</button>`).join('')}<button type="button" data-i="outro" class="${s0.doc ? '' : 'on'}">Outro CPF ou CNPJ</button></div>
        ${S.length ? '' : '<p class="ac-fl"><span class="menos">A ficha deste cliente está sem CPF.</span> Digite uma vez e ele fica guardado.</p>'}
        ${cp('documento', 'CPF ou CNPJ', fmtDoc(s0.doc), 'maxlength="18"')}
        ${cp('nome', 'Nome (vem do CPF ou CNPJ)', nomeRuim(s0.nome, s0.doc) ? '' : s0.nome, 'maxlength="150" list="nfPes"')}
        <p class="ac-fl" data-nome></p>
        <label class="fc" data-corrigir hidden><input type="checkbox" name="corrigir" checked><span>Corrigir também o nome na ficha</span></label>
        <datalist id="nfPes">${(D.pessoas || []).filter(p => (D.docs || []).some(d => d.pessoa_id === p.id && dig(d.cpf))).map(p => `<option value="${esc(p.nome)}">`).join('')}</datalist>
        ${semCpf ? `<label class="fc" data-guardar><input type="checkbox" name="guardar" checked><span>Guardar este CPF na ficha de ${esc(((D.pessoas || []).find(p => p.id === e.pessoa_id) || {}).nome || e.comprador)}</span></label>` : ''}
        ${cp('competencia', 'Data da nota', n ? n.competencia : data0, `type="date" max="${hoje()}"`)}
        ${cp('descricao', 'Descrição na nota', n ? (n.corpo.servico || {}).descricao : descricaoG(G), 'maxlength="1000"')}
        <p class="ac-fl" data-res role="status"></p>
        <button type="submit" class="ac-prim">Conferir</button><button type="button" class="ac-sec">Fechar</button></form></div>`;
    const f = el.querySelector('form'), res = el.querySelector('[data-res]'), ir = f.querySelector('.ac-prim');
    let conferido = false, ocupado = false;
    const fim = (v) => { if (ocupado) return; el.remove(); ok(v); };
    el.querySelector('.folha-fundo').onclick = () => fim(null); f.querySelector('.ac-sec').onclick = () => fim(null);
    const marcar = () => { const d = dig(f.elements.documento.value); let achou = false; el.querySelectorAll('[data-sug] button').forEach(b => { const on = b.dataset.i === 'outro' ? !achou : S[+b.dataset.i].doc === d; if (on) achou = true; b.classList.toggle('on', on); }); const g = el.querySelector('[data-guardar]'); if (g) g.hidden = d.length === 14 || (D.docs || []).some(x => dig(x.cpf) === d && d); };
    const dica = el.querySelector('[data-nome]'), corr = el.querySelector('[data-corrigir]');
    // o documento manda: CPF de ficha traz o nome dela; CNPJ traz a razão social
    const avisarNome = () => {
      const p = donoDe(f.elements.documento.value), v = f.elements.nome.value.trim().replace(/\s+/g, ' ');
      corr.hidden = !(p && v && v !== p.nome);
      dica.innerHTML = p && !v && nomeRuim(p.nome, f.elements.documento.value) ? `<span class="menos">Na ficha está "${esc(p.nome)}".</span> Digite o nome completo, como no documento.` : '';
    };
    let ultimo = dig(s0.doc);
    const trazerNome = async () => {
      const d = dig(f.elements.documento.value), antes = ultimo; if (d === ultimo || (d.length !== 11 && d.length !== 14)) return; ultimo = d;
      const s = S.find(x => x.doc === d), p = donoDe(d), nome = (p && p.nome) || (s && s.nome) || (d.length === 11 && !antes ? f.elements.nome.value : ''); // cliente sem CPF na ficha: o nome dele fica
      f.elements.nome.value = nomeRuim(nome, d) ? '' : nome; avisarNome();
      if (d.length === 14 && !nome) { dica.textContent = 'Buscando a razão social...'; const r = await razaoSocial(d); if (ultimo !== d) return; if (r && !f.elements.nome.value) f.elements.nome.value = r; dica.textContent = r ? '' : 'Não achei a razão social. Digite como está no cartão CNPJ.'; }
    };
    marcar(); avisarNome();
    el.querySelector('[data-sug]').onclick = (ev) => {
      const b = ev.target.closest('button'); if (!b || ocupado) return;
      const x = S[+b.dataset.i] || { doc: '', nome: '' }; f.elements.documento.value = fmtDoc(x.doc); f.elements.nome.value = ''; ultimo = ''; f.oninput(); if (!x.doc) f.elements.documento.focus();
    };
    // escolheu outra pessoa cadastrada pelo nome: o CPF dela entra sozinho
    f.elements.nome.onchange = () => { const p = (D.pessoas || []).filter(o => o.nome === f.elements.nome.value), d = p.length === 1 && (D.docs || []).find(o => o.pessoa_id === p[0].id && dig(o.cpf)); if (d && dig(f.elements.documento.value).length !== 14) { f.elements.documento.value = fmtDoc(d.cpf); ultimo = dig(d.cpf); f.oninput(); } };
    f.oninput = () => { marcar(); trazerNome(); avisarNome(); conferido = false; ir.textContent = 'Conferir'; res.textContent = ''; };
    f.onsubmit = async (ev) => {
      ev.preventDefault(); if (ocupado) return;
      const d = Object.fromEntries(new FormData(f)); d.nome = d.nome.trim().replace(/\s+/g, ' ');
      if (nomeRuim(d.nome, d.documento)) { res.innerHTML = '<span class="menos">Use o nome completo, como no documento, sem apelido nem anotação.</span>'; f.elements.nome.focus(); return; }
      ocupado = true; ir.disabled = true; [...f.elements].forEach(x => x.readOnly = true);
      res.textContent = conferido ? 'Emitindo...' : 'Conferindo na Notaas...';
      try {
        const r = await chamar(sb, { acao: conferido ? 'emitir' : 'previa', emissao_id: e.id, ...d });
        const cpf = dig(d.documento), g = el.querySelector('[data-guardar]');
        if (g && !g.hidden && d.guardar && cpf.length === 11) {
          const u = await sb.from('pessoas_documentos').upsert({ pessoa_id: e.pessoa_id, cpf: fmtDoc(cpf) }).select().single();
          if (u.error) aviso('A nota foi conferida, mas o CPF não ficou guardado na ficha.'); else { D.docs = (D.docs || []).filter(o => o.pessoa_id !== e.pessoa_id).concat(u.data); g.hidden = true; }
        }
        const dono = donoDe(cpf);
        if (!corr.hidden && d.corrigir && dono && dono.nome !== d.nome) {
          const u = await sb.from('pessoas').update({ nome: d.nome }).eq('id', dono.id).select().single();
          if (u.error) aviso('Os dados foram conferidos, mas o nome não mudou na ficha.'); else { Object.assign(dono, u.data); corr.hidden = true; }
        }
        ocupado = false;
        if (conferido) return fim(r.nota);
        if (r.modo === 'emitir') { conferido = true; ir.textContent = 'Emitir a nota'; }
        res.innerHTML = `<b>Dados aceitos.</b> Valor ${brl(r.total)}, dedução ${brl(r.deducao)}, base ${brl(r.base)}, competência ${br(d.competencia)}.${r.modo === 'emitir' ? ' Confira e toque em Emitir a nota.' : ' Foi só uma simulação: nenhuma nota saiu.'}`;
        ir.scrollIntoView({ block: 'nearest' }); // o botão de emitir fica à vista
      } catch (x) { ocupado = false; if (conferido) { PEDIDO = null; await carregar(sb); } conferido = false; ir.textContent = 'Conferir'; res.innerHTML = `<span class="menos">${esc(x.message)}</span>`; }
      ir.disabled = false; [...f.elements].forEach(x => x.readOnly = false);
    };
    document.body.appendChild(el);
    // com documento e nome completo já sugeridos, confere sozinha: a folha abre pronta para emitir
    if (!(n && n.status === 'error') && [11, 14].includes(dig(s0.doc).length) && !nomeRuim(s0.nome, s0.doc) && f.elements.nome.value) f.requestSubmit();
  });
}

function motivo(n, esc) {
  return new Promise((ok) => {
    const el = document.createElement('div'); el.className = 'folha';
    el.innerHTML = `<div class="folha-fundo"></div><div class="folha-caixa" role="dialog" aria-label="Cancelar nota"><div class="ac-ftit">Cancelar a nota ${esc(n.numero || '')}</div>
      <p class="ac-fl">${esc(n.tomador_nome)} · ${brl(n.valor)}. O cancelamento vai para a prefeitura e não dá para desfazer.</p>
      <form><label class="fl"><span>Motivo (mínimo de 15 letras)</span><textarea name="motivo" rows="3" minlength="15" maxlength="255" required></textarea></label>
      <button type="submit" class="ac-prim">Cancelar a nota</button><button type="button" class="ac-sec">Voltar</button></form></div>`;
    const f = el.querySelector('form'), fim = (v) => { el.remove(); ok(v); };
    el.querySelector('.folha-fundo').onclick = () => fim(null); f.querySelector('.ac-sec').onclick = () => fim(null);
    f.onsubmit = (ev) => { ev.preventDefault(); fim(f.elements.motivo.value.trim()); };
    document.body.appendChild(el);
  });
}

// ctx: { sb, esc, aviso, D, recebidos(e) -> datas, redesenhar() }
export function ligar(P, ctx) {
  P.querySelectorAll('[data-nf]').forEach(b => b.onclick = () => { const e = ctx.D.emissoes.find(x => x.id === b.dataset.nfId); if (e) acao(e, b.dataset.nf, ctx, b); });
}

// emitir de fora da lista de Emissões (lista "Notas fiscais a emitir")
export async function emitir(e, ctx) {
  if (!NOTAS && !(await carregar(ctx.sb))) { ctx.aviso('Não deu para abrir a nota agora. Tente de novo.'); return; }
  return acao(e, 'emitir', ctx, null);
}

async function acao(e, tipo, ctx, b) {
  const { sb, esc, aviso, redesenhar } = ctx;
  b = b || { disabled: false };
  {
    const guardar = async (n) => {
      const ids = [n.emissao_id || e.id, ...(n.emissoes_extra || [])]; if (!ids.includes(e.id)) ids.push(e.id);
      ids.forEach(id => { NOTAS[id] = n; });
      const { data } = await sb.from('emissoes').select('id,nota_gerada,nota_arquivo').in('id', ids);
      (data || []).forEach(x => { const y = id => id.id === x.id; const v = (ctx.D.emissoes || []).find(y) || (x.id === e.id ? e : null); if (v) Object.assign(v, { nota_gerada: x.nota_gerada, nota_arquivo: x.nota_arquivo }); });
    };
    try {
      let n = null;
      if (tipo === 'emitir') {
        const datas = await ctx.recebidos(e);
        n = await folha(e, datas.sort().pop() || '', ctx);
        if (!n) { redesenhar(); return; }
        await guardar(n); redesenhar(); aviso('Nota enviada. Aguardando a autorização...');
      } else if (tipo === 'cancelar') {
        const m = await motivo(NOTAS[e.id], esc); if (!m) return;
        b.disabled = true; n = (await chamar(sb, { acao: 'cancelar', emissao_id: e.id, motivo: m })).nota;
        await guardar(n); redesenhar(); aviso('Cancelamento enviado.');
      } else { b.disabled = true; aviso('Consultando a nota...'); }
      for (let k = 0; k < 8; k++) {
        if (k || n) await espera(4000);
        n = (await chamar(sb, { acao: 'status', emissao_id: e.id })).nota;
        if (!rotulo(n)) break;
      }
      await guardar(n); redesenhar();
      aviso(n.status === 'issued' ? (n.erro || (n.ambiente === 'homologacao' ? 'Nota de teste autorizada. Ela não tem valor fiscal.' : `Nota ${n.numero || ''} emitida${n.arquivo_pdf ? ' e guardada na venda' : ''}.`)) : n.status === 'error' ? 'Nota recusada: ' + (n.erro || '') : n.status === 'cancelled' ? 'Nota cancelada. Desmarque também na planilha.' : 'Ainda em processamento. Toque em atualizar daqui a pouco.');
    } catch (x) { b.disabled = false; aviso(x.message); }
  }
}
