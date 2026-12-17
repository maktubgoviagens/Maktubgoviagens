// Maktub Go: nota fiscal da venda (NFS-e Nacional pela função nota-fiscal do Supabase).
// Precisa do 98-notas-fiscais.sql. Enquanto ele não roda, este módulo não mostra nada.
// Em simulação, só a administração vê o botão e nenhuma nota sai de verdade.
const brl = (x) => (+x || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const br = (s) => String(s || '').slice(0, 10).split('-').reverse().join('/');
let NOTAS = null, MODO = null, PEDIDO = null; // NOTAS: emissao_id -> nota mais recente

export function carregar(sb) {
  return PEDIDO = PEDIDO || (async () => {
    const [c, n] = await Promise.all([sb.from('nota_config').select('modo').eq('id', 1).maybeSingle(), sb.from('notas_fiscais').select('*').order('criado_em')]);
    if (c.error || n.error || !c.data) return false;
    MODO = c.data.modo; NOTAS = {}; n.data.forEach(x => { NOTAS[x.emissao_id] = x; });
    return true;
  })();
}

const rotulo = (n) => ({ enviando: 'Nota a confirmar: atualizar', queued: 'Nota sendo emitida: atualizar', processing: 'Nota sendo emitida: atualizar', cancelling: 'Cancelamento em análise: atualizar' }[n.status]);

// botão no cartão da venda
export function botao(e, { esc, admin, deveForn }) {
  if (!NOTAS || (MODO === 'simulacao' && !admin)) return '';
  const n = NOTAS[e.id], b = (acao, cx, txt, cls = '') => `<button type="button" data-nf="${acao}" data-nf-id="${e.id}" class="${cls}"><span class="cx">${cx}</span><span>${txt}</span></button>`;
  if (n && rotulo(n)) return b('status', '…', rotulo(n));
  const teste = n && n.ambiente === 'homologacao';
  if (n && n.status === 'issued' && !teste) return (n.arquivo_pdf ? '' : b('status', '↓', 'Buscar o PDF da nota')) + (admin ? b('cancelar', '×', `Cancelar a nota ${esc(n.numero || '')}`) : '');
  const cancelada = n && n.status === 'cancelled' && !teste;
  if (cancelada && !admin) return '';
  if ((e.nota_gerada && !cancelada) || !e.pago || (deveForn && !e.pago_fornecedor)) return '';
  if (MODO === 'simulacao') return b('emitir', '+', 'Simular nota fiscal');
  return b('emitir', n && n.status === 'error' ? '!' : '+', n && n.status === 'error' ? 'Nota recusada: corrigir' : cancelada ? 'Emitir nota nova' : teste ? 'Emitir de novo (a anterior foi teste)' : 'Emitir nota fiscal', n && n.status === 'error' ? 'conf' : '');
}

async function chamar(sb, body) {
  const { data, error } = await sb.functions.invoke('nota-fiscal', { body });
  if (error) { let m = error.message; try { m = (await error.context.json()).erro || m; } catch (_) {} throw new Error(m); }
  if (data && data.erro) throw new Error(data.erro);
  return data;
}
const espera = (ms) => new Promise(ok => setTimeout(ok, ms));

export const descricaoDe = (e) => /gest[aã]o/i.test(e.servico || '') ? ''
  : [e.origem && e.destino ? `Passagem: ${e.origem} x ${e.destino}` : (e.produto && !/@/.test(e.produto) ? `${e.servico}: ${e.produto}` : e.servico), e.localizador ? 'Localizador: ' + e.localizador : ''].filter(Boolean).join(' ');

// folha: confere os dados, valida na Notaas e só então emite
function folha(e, pagoEm, ctx) {
  const { sb, esc } = ctx, n = NOTAS[e.id], gestao = /gest[aã]o/i.test(e.servico || ''), custo = gestao ? 0 : +e.custo || 0, sim = MODO === 'simulacao';
  return new Promise((ok) => {
    const el = document.createElement('div'); el.className = 'folha';
    const cp = (nome, txt, v, extra = '') => `<label class="fl"><span>${txt}</span><input name="${nome}" value="${esc(v || '')}" required ${extra}></label>`;
    el.innerHTML = `<div class="folha-fundo"></div><div class="folha-caixa" role="dialog" aria-label="Nota fiscal"><div class="ac-ftit">${sim ? 'Simular nota fiscal' : 'Emitir nota fiscal'}</div>
      ${sim ? '<p class="ac-fl">Modo de simulação: a Notaas confere os dados e nenhuma nota é emitida.</p>' : ''}
      ${n && n.status === 'error' ? `<p class="ac-fl"><span class="menos">Recusada antes: ${esc(n.erro || 'sem detalhe')}</span></p>` : ''}
      <p class="ac-fl">Venda ${brl(e.valor_receber)} · custo ${brl(custo)} · <b>base da nota ${brl((+e.valor_receber || 0) - custo)}</b></p>
      <form autocomplete="off">
        ${cp('documento', 'CPF ou CNPJ de quem recebe a nota', n ? n.tomador_doc : e.cpf_nf, 'maxlength="18"')}
        ${cp('nome', 'Nome completo ou razão social', n ? n.tomador_nome : e.comprador, 'maxlength="150"')}
        ${cp('competencia', 'Dia em que o cliente pagou', n ? n.competencia : pagoEm, 'type="date"')}
        ${cp('descricao', 'Descrição na nota', n ? (n.corpo.servico || {}).descricao : descricaoDe(e), 'maxlength="500"')}
        <p class="ac-fl" data-res role="status"></p>
        <button type="submit" class="ac-prim">Conferir</button><button type="button" class="ac-sec">Fechar</button></form></div>`;
    const f = el.querySelector('form'), res = el.querySelector('[data-res]'), ir = f.querySelector('.ac-prim');
    let conferido = false, ocupado = false;
    const fim = (v) => { if (ocupado) return; el.remove(); ok(v); };
    el.querySelector('.folha-fundo').onclick = () => fim(null); f.querySelector('.ac-sec').onclick = () => fim(null);
    f.oninput = () => { conferido = false; ir.textContent = 'Conferir'; res.textContent = ''; };
    f.onsubmit = async (ev) => {
      ev.preventDefault(); if (ocupado) return;
      const d = Object.fromEntries(new FormData(f)); ocupado = true; ir.disabled = true; [...f.elements].forEach(x => x.readOnly = true);
      res.textContent = conferido ? 'Emitindo...' : 'Conferindo na Notaas...';
      try {
        const r = await chamar(sb, { acao: conferido ? 'emitir' : 'previa', emissao_id: e.id, ...d });
        ocupado = false;
        if (conferido) return fim(r.nota);
        if (r.modo === 'emitir') { conferido = true; ir.textContent = 'Emitir a nota'; }
        res.innerHTML = `<b>Dados aceitos.</b> Valor ${brl(r.total)}, dedução ${brl(r.deducao)}, base ${brl(r.base)}, competência ${br(d.competencia)}.${r.modo === 'emitir' ? ' Confira e toque em Emitir a nota.' : ' Foi só uma simulação: nenhuma nota saiu.'}`;
      } catch (x) { ocupado = false; if (conferido) { PEDIDO = null; await carregar(sb); } conferido = false; ir.textContent = 'Conferir'; res.innerHTML = `<span class="menos">${esc(x.message)}</span>`; }
      ir.disabled = false; [...f.elements].forEach(x => x.readOnly = false);
    };
    document.body.appendChild(el);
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
  const { sb, esc, aviso, D, redesenhar } = ctx;
  P.querySelectorAll('[data-nf]').forEach(b => b.onclick = async () => {
    const e = D.emissoes.find(x => x.id === b.dataset.nfId); if (!e) return;
    const guardar = async (n) => {
      NOTAS[e.id] = n;
      const { data } = await sb.from('emissoes').select('nota_gerada,nota_arquivo').eq('id', e.id).maybeSingle(); if (data) Object.assign(e, data);
    };
    try {
      let n = null;
      if (b.dataset.nf === 'emitir') {
        const datas = await ctx.recebidos(e);
        n = await folha(e, datas.sort().pop() || '', ctx);
        if (!n) { redesenhar(); return; }
        await guardar(n); redesenhar(); aviso('Nota enviada. Aguardando a autorização...');
      } else if (b.dataset.nf === 'cancelar') {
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
  });
}
