// Maktub Go: DRE da empresa (só administradores).
const hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// DRE geral do mês ou do ano, e cada linha abre o detalhe do que compõe o valor.
// Regime de competência: venda, custo, imposto e comissão contam no mês da venda.
// Quando cada valor sai do caixa fica em Compromissos a pagar.

import * as CX from './caixa.js?v=10';
import * as PN from './dre-painel.js?v=3';
const pergunta = (t, o) => window.pergunta(t, o); // folha de confirmação do app (index.html)

let MODO = 'mes', CONF = null, ABERTOS = new Set(), ROLAR = null;
// aberto por um número de outra tela (Financeiro das vendas): já no modo certo, com a linha aberta
export function abrir(modo, linha) { MODO = modo === 'ano' ? 'ano' : 'mes'; if (linha) { ABERTOS.add(linha); ROLAR = linha; } }
const rolarAte = (el) => { if (el) el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); };

const brlS = (brl2, v) => v < 0 ? '− ' + brl2(-v) : brl2(v);
const nomeEm = (e) => [e.comprador, e.sobrenome].filter(Boolean).join(' ') || e.produto || e.servico || 'Venda';
const servEm = (e) => e.servico_app || e.servico || 'Outro';
const diaMes = (d) => String(d || '').slice(8, 10) + '/' + String(d || '').slice(5, 7);
const mk = (s) => String(s || '').slice(0, 7);

export async function tela(P, ctx) {
  const { D, sb, $, esc, aviso, brl2, pct, campo, ir, mesNome, nomeTime, CAT_DESP } = ctx, brl = (v) => brlS(ctx.brl, v);
  const mes = ctx.mes(), ano = mes.slice(0, 4), mesModo = MODO === 'mes';
  // data do celular (fuso de quem usa), não UTC: depois das 21h o UTC já é o dia seguinte
  const hojeK = mk(hojeISO());
  const fimAno = ano === hojeK.slice(0, 4) ? hojeK : ano + '-12';
  const ini = mesModo ? mes : ano + '-01', fim = mesModo ? mes : fimAno;
  const cab = `<button class="voltar" id="voltar">‹ Voltar</button><h1 class="titulo" style="margin-top:6px">Resultado da <em>empresa</em></h1>
    <div class="seg" id="dreModo"><button data-m="mes" class="${mesModo ? 'on' : ''}">Mês</button><button data-m="ano" class="${mesModo ? '' : 'on'}">Ano</button></div>
    ${mesModo ? ctx.seletorMes('dreMes') : `<div class="mesnav" id="dreMes"><button data-n="-12">‹</button><span>${ano}${ano === hojeK.slice(0, 4) ? ' até ' + mesNome(hojeK).split(' ')[0].toLowerCase() : ''}</span><button data-n="12">›</button></div>`}`;
  P.innerHTML = cab + '<div class="vazio">Calculando...</div>';
  const ligarTopo = () => {
    $('voltar').onclick = () => ir('mais');
    $('dreModo').onclick = (e) => { const b = e.target.closest('[data-m]'); if (b && b.dataset.m !== MODO) { MODO = b.dataset.m; tela(P, ctx); } };
    ctx.ligarMes('dreMes', () => tela(P, ctx));
  };
  ligarTopo();
  const [cu, dv, fx, pg, ca] = await Promise.all([
    sb.rpc('dre_custos', { p_ini: ini + '-01', p_fim: fim + '-01' }),
    sb.from('despesas').select('*').gte('mes', ini + '-01').lte('mes', fim + '-01').order('mes', { ascending: false }),
    sb.from('despesas_fixas').select('*'),
    sb.from('pagamentos_feitos').select('*').eq('tipo', 'avulsa'),
    // cobranças da InfinitePay fora de um card, pagas e marcadas como receita (sql/007): "Outras receitas"
    sb.from('cobrancas_avulsas').select('id,tipo,descricao,entrou,pago_em,status,entra_resultado').eq('status', 'paga').eq('entra_resultado', true).order('pago_em').limit(2000),
    CX.pronto() ? null : CX.carregar(sb)
  ]);
  if (ctx.aba() !== 'dre' || ctx.mes() !== mes || (MODO === 'mes') !== mesModo) return;
  if (cu.error) { P.innerHTML = cab + '<div class="vazio">' + (window.msgTec || (x => x))('O DRE é ativado pelo 27-dre-e-salarios.sql no Supabase.') + '</div>'; ligarTopo(); return; }

  // ---------- números ----------
  const E = D.emissoes.filter(e => { const k = mk(e.data_negociacao); return k >= ini && k <= fim; });
  const s = (arr, c) => arr.reduce((t, e) => t + (Number(e[c]) || 0), 0);
  const C = cu.data || [], avul = dv.error ? [] : (dv.data || []), fixas = fx.error ? [] : (fx.data || []), pagos = pg.error ? [] : (pg.data || []);
  const rec = s(E, 'valor_receber'), cus = s(E, 'custo'), lb = s(E, 'lucro_bruto'), imp = s(E, 'imposto'), com = s(E, 'comissao'), rep = s(E, 'repasse');
  const margem = lb - imp - rep;
  // outras receitas: no mês do pagamento, pela data do celular
  const diaPg = (x) => new Date(x.pago_em).toLocaleDateString('en-CA');
  const OR = (ca && !ca.error ? ca.data || [] : []).filter(x => { if (x.status !== 'paga' || !x.entra_resultado || !x.pago_em) return false; const k = mk(diaPg(x)); return k >= ini && k <= fim; });
  const ore = OR.reduce((t, x) => t + (+x.entrou || 0), 0);
  const TIPO_OR = { indicacao: 'Comissão de indicação', servico: 'Serviço avulso', reembolso: 'Reembolso', outro: 'Outra receita' };
  // Time: a partir de outubro/2026, o que foi pago no mês (fechamento do mês anterior). Antes disso, salário + comissão do próprio mês.
  const meses = C.map(r => mk(r.mes)), TM = {};
  // com o id da venda, a linha vira botão e abre a emissão
  const item = (t, sub, v, id) => `<${id ? `button type="button" data-dreem="${esc(id)}"` : 'div'} class="lin" style="font-size:16px"><span>${t}${sub ? `<small style="display:block;color:var(--tinta-3);font-size:16px">${sub}</small>` : ''}</span><span>${brl2(v)}${id ? '<b class="seta">›</b>' : ''}</span></${id ? 'button' : 'div'}>`;
  const grupo = (arr, fn, col) => { const g = {}; arr.forEach(e => { const k = fn(e); g[k] = g[k] || { n: 0, v: 0 }; g[k].n++; g[k].v += Number(e[col]) || 0; }); return Object.entries(g).sort((a, b) => b[1].v - a[1].v); };
  for (const k of meses) {
    const r = C.find(x => mk(x.mes) === k) || {};
    if (k >= ctx.mesCaixa) {
      const F = await ctx.folha(k) || [];
      const pg = (x) => x.pago ? +x.pago.valor || 0 : x.valor, quando = (x) => x.pago ? 'pago em ' + diaMes(x.pago.pago_em) : 'a pagar em ' + String(x.venc.getDate()).padStart(2, '0') + '/' + String(x.venc.getMonth() + 1).padStart(2, '0'), fech = (x) => 'fechamento de ' + mesNome(x.comp).split(' ')[0].toLowerCase();
      TM[k] = { sal: F.reduce((t, x) => t + Math.min(x.fixo, pg(x)), 0), com: F.reduce((t, x) => t + pg(x) - Math.min(x.fixo, pg(x)), 0),
        iSal: F.filter(x => x.fixo).map(x => ({ nome: x.titulo, sub: 'salário fixo, ' + fech(x) + ' · ' + quando(x), v: Math.min(x.fixo, pg(x)) })),
        iCom: F.filter(x => pg(x) - Math.min(x.fixo, pg(x))).map(x => ({ nome: x.titulo, sub: 'comissões 50/50, ' + fech(x) + ' · ' + quando(x), v: pg(x) - Math.min(x.fixo, pg(x)) })) };
    } else {
      const Em = E.filter(e => mk(e.data_negociacao) === k), cm = s(Em, 'comissao');
      TM[k] = { sal: +r.salarios || 0, com: cm, iSal: (r.por_pessoa || []).map(p => ({ nome: p.nome, sub: 'salário fixo do mês', v: +p.fixo || 0 })),
        iCom: grupo(Em.filter(e => Number(e.comissao)), e => nomeTime(e.vendedor_id) || 'Sem vendedor', 'comissao').map(([n, x]) => ({ nome: n, sub: 'comissão das vendas do mês (regra antiga)', v: x.v })) };
    }
  }
  if (ctx.aba() !== 'dre' || ctx.mes() !== mes) return;
  const sal = meses.reduce((t, k) => t + TM[k].sal, 0), comPg = meses.reduce((t, k) => t + TM[k].com, 0), fix = C.reduce((t, r) => t + (+r.fixas || 0), 0), avu = avul.reduce((t, d) => t + (+d.valor || 0), 0);
  // Juros dos empréstimos para o caixa: só a parte acima do valor recebido, no mês de cada parcela.
  const JU = CX.jurosPeriodo(ini, fim), jur = JU.reduce((t, x) => t + x.juros, 0);
  const res = margem + ore - sal - comPg - fix - avu - jur;
  void com;

  // ---------- detalhes ----------
  const porEmissao = (col, extra) => {
    const L = E.filter(e => Number(e[col])).sort((a, b) => String(a.data_negociacao).localeCompare(String(b.data_negociacao)));
    if (!mesModo) return grupo(L, e => mesNome(mk(e.data_negociacao)), col).map(([k, x]) => item(k, x.n + (x.n === 1 ? ' venda' : ' vendas'), x.v)).join('') || '<div class="vazio">Nada no período.</div>';
    return L.map(e => item(esc(nomeEm(e)), diaMes(e.data_negociacao) + ' · ' + esc(servEm(e)) + (extra ? ' · ' + extra(e) : ''), e[col], e.id)).join('') || '<div class="vazio">Nada no período.</div>';
  };
  const lista = (campo, vazio) => { const g = {}; meses.forEach(k => TM[k][campo].forEach(x => { const key = mesModo ? x.nome + '|' + x.sub : x.nome; g[key] = g[key] || { nome: x.nome, sub: mesModo ? x.sub : 'somado no período', v: 0 }; g[key].v += x.v; })); const L2 = Object.values(g); return L2.length ? L2.map(x => item(esc(x.nome), esc(x.sub), x.v)).join('') : `<div class="vazio">${vazio}</div>`; };
  const comDet = `${grupo(E.filter(e => Number(e.comissao)), e => nomeTime(e.vendedor_id) || 'Sem vendedor', 'comissao').map(([k, x]) => item(esc(k), x.n + (x.n === 1 ? ' venda' : ' vendas'), x.v)).join('') || '<div class="vazio">Nenhuma comissão no período.</div>'}${mesModo ? `<div class="sub" style="margin:8px 0 4px">Venda a venda</div>${porEmissao('comissao', e => esc(nomeTime(e.vendedor_id)))}` : ''}`;
  const det = {
    rec: `<div class="sub" style="margin:4px 0">Por serviço</div>${grupo(E, servEm, 'valor_receber').map(([k, x]) => item(esc(k), x.n + (x.n === 1 ? ' venda' : ' vendas'), x.v)).join('')}<div class="sub" style="margin:8px 0 4px">${mesModo ? 'Venda a venda' : 'Por mês'}</div>${porEmissao('valor_receber')}`,
    cus: porEmissao('custo', e => esc(e.fornecedor || e.cia || 'sem fornecedor')),
    imp: `<div class="sub" style="margin:4px 0">${pct(D.cfg ? D.cfg.imposto_pct : 6)} sobre o lucro de cada venda.</div>${porEmissao('imposto')}`,
    com: comDet,
    rep: porEmissao('repasse'),
    ore: (mesModo ? OR.map(x => item(esc(x.descricao), diaMes(diaPg(x)) + ' · ' + (TIPO_OR[x.tipo] || 'Outra receita'), +x.entrou || 0)).join('')
      : grupo(OR, x => TIPO_OR[x.tipo] || 'Outra receita', 'entrou').map(([k, x]) => item(esc(k), x.n + (x.n === 1 ? ' cobrança' : ' cobranças'), x.v)).join(''))
      + '<div class="sub" style="margin:8px 0 4px">Cobranças da InfinitePay feitas em Contas a receber, fora de um card, e marcadas como receita. Entra o que caiu na conta, no mês do pagamento.</div>',
    sal: lista('iSal', 'Nenhum salário fixo neste período. Cadastre o salário de cada pessoa, com o mês em que começou a valer, em Salários e despesas fixas.'),
    cpg: lista('iCom', 'Nenhuma comissão paga neste período.') + '<div class="sub" style="margin:8px 0 4px">Comissões geradas pelas vendas deste período, por vendedor. Informativo, não entra na conta acima.</div>' + comDet,
    fix: (() => { const meses = C.map(r => mk(r.mes)); const L = fixas.map(x => ({ x, n: meses.filter(k => mk(x.desde) <= k && (!x.ate || mk(x.ate) >= k)).length })).filter(o => o.n); return L.length ? L.map(({ x, n }) => item(esc(x.descricao), esc(x.categoria) + (mesModo ? '' : ' · ' + n + (n === 1 ? ' mês' : ' meses')), (+x.valor || 0) * n)).join('') : '<div class="vazio">Nenhuma despesa fixa no período.</div>'; })(),
    jur: JU.length ? (mesModo ? JU.map(x => item(esc(x.emp.descricao), 'parcela ' + x.n + ' de ' + x.emp.parcelas + ' · ' + brl2(x.valor) + (x.pago ? ', paga' : ', a pagar'), x.juros)).join('')
      : grupo(JU.map(x => ({ d: x.emp.descricao, v: x.juros })), x => x.d, 'v').map(([k, x]) => item(esc(k), x.n + (x.n === 1 ? ' parcela' : ' parcelas'), x.v)).join(''))
      + '<div class="sub" style="margin:8px 0 4px">O valor que entrou e a parte principal das parcelas ficam fora do resultado. Detalhes em Investimentos e caixa.</div>' : '<div class="vazio">Nenhuma parcela de empréstimo no período.</div>',
    avu: avul.length ? (mesModo ? avul.map(d => item(esc(d.descricao), esc(d.categoria), d.valor)).join('') : grupo(avul, d => d.categoria || 'Outros', 'valor').map(([k, x]) => item(esc(k), x.n + (x.n === 1 ? ' lançamento' : ' lançamentos'), x.v)).join('')) : '<div class="vazio">Nenhuma despesa avulsa no período.</div>'
  };
  const linha = (k, t, v) => `<details class="dreDet" data-k="${k}" ${ABERTOS.has(k) ? 'open' : ''}><summary class="lin" style="cursor:pointer;list-style:none"><span>${t} <b class="seta" style="font-size:16px">▾</b></span><span>${brlS(brl2, v)}</span></summary><div style="padding:2px 0 10px 10px;border-left:2px solid var(--linha, #ddd);margin:0 0 6px 4px">${det[k]}</div></details>`;
  const tot = (t, v) => `<div class="lin sub"><span>${t}</span><span>${brlS(brl2, v)}</span></div>`;

  // ---------- resultado por mês (ano) ----------
  let porMes = '';
  if (!mesModo) porMes = `<section class="bloco"><h2>Lucro da empresa por mês</h2>${C.map(r => {
    const k = mk(r.mes), Em = E.filter(e => mk(e.data_negociacao) === k), av = avul.filter(d => mk(d.mes) === k).reduce((t, d) => t + (+d.valor || 0), 0);
    const ju = JU.filter(x => x.comp === k).reduce((t, x) => t + x.juros, 0);
    const om = OR.filter(x => mk(diaPg(x)) === k).reduce((t, x) => t + (+x.entrou || 0), 0);
    const rr = s(Em, 'lucro_bruto') - s(Em, 'imposto') - s(Em, 'repasse') + om - TM[k].sal - TM[k].com - (+r.fixas || 0) - av - ju;
    return Em.length || +r.salarios || +r.fixas || av || om ? `<button class="lin" data-mesdre="${k}"><span>${mesNome(k)}<small style="display:block;color:var(--tinta-3);font-size:16px">vendas ${brl2(s(Em, 'valor_receber'))}</small></span><span style="color:${rr < 0 ? 'var(--alerta)' : 'var(--verde)'}">${brlS(brl2, rr)}<b class="seta">›</b></span></button>` : '';
  }).join('') || '<div class="vazio">Sem movimento no ano.</div>'}</section>`;

  // ---------- despesas avulsas do mês ----------
  const pagoDe = (d) => pagos.find(p => p.ref === d.id);
  const avulsas = !mesModo ? '' : `<div class="secao">Despesas avulsas do mês <button id="abrirDesp">+ Lançar</button></div>
    <form class="bloco form" id="fDesp" hidden style="margin-top:0">
      <div class="duas-col">${campo('descricao', 'Descrição', '', 'text', 'required placeholder="Ex.: tráfego pago, bônus, cartório"')}${campo('valor', 'Valor (R$)', '', 'number', 'required step="0.01"')}</div>
      <div class="duas-col"><label class="fl"><span>Categoria</span><select name="categoria">${CAT_DESP.map(c => `<option>${c}</option>`).join('')}</select></label>${campo('vencimento', 'Vence em', hojeISO(), 'date', 'required')}</div>
      <label class="fl" style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" name="paga" style="width:auto"> <span>Já está paga</span></label>
      <button class="zap" type="submit" style="margin-top:8px;width:100%">Lançar em ${mesNome(mes).toLowerCase()}</button>
    </form>
    <div class="bloco" style="margin-top:0">${avul.length ? avul.map(d => { const p = pagoDe(d); return `<div class="lin"><span>${esc(d.descricao)} · ${esc(d.categoria)}<small style="display:block;color:var(--tinta-3);font-size:16px">${p ? 'paga em ' + diaMes(p.pago_em) : d.vencimento ? 'a pagar, vence ' + diaMes(d.vencimento) : 'a pagar'}</small></span><span>${brl2(d.valor)} ${p ? '<span class="tag">paga</span>' : `<button class="mini" data-pgdesp="${d.id}">marcar paga</button>`} <button class="mini" data-rmdesp="${d.id}">${CONF === 'rm' + d.id ? 'confirmar' : 'excluir'}</button></span></div>`; }).join('') : '<div class="vazio">Nenhuma despesa avulsa neste mês.</div>'}
      <div class="sub">Salários e despesas que se repetem todo mês ficam em <a href="#custos" id="irCustos">Salários e despesas fixas</a>. O que falta pagar aparece em <a href="#pagar" id="irComp">Contas, na aba A pagar</a>.</div></div>`;

  const SERIE = PN.serieAno(D.emissoes, ano, hojeISO());
  P.innerHTML = cab + `
    <div class="rs">
      ${PN.topo({ brl, lb, rec, res, quando: mesModo ? mesNome(mes).split(' ')[0].toLowerCase() : ano, n: E.length, comp: mesModo ? PN.comparar(D.emissoes, mes, hojeISO()) : null, verReceber: ctx.verReceber, verPagar: ctx.verPagar })}
      ${PN.grafico(SERIE)}
      ${PN.liquido({ brl, lb, res, itens: [['Equipe', sal + comPg, 'sal'], ['Despesas fixas e avulsas', fix + avu, 'fix'], ['Imposto', imp, 'imp'], ['Parceiros', rep, 'rep'], ['Juros de empréstimos', jur, 'jur'], ['Outras receitas', -ore, 'ore']] })}
      ${mesModo ? PN.movCaixa(mes) : ''}
    </div>
    <details class="gsec" id="dreCompleto" ${ABERTOS.size || ROLAR ? 'open' : ''} style="margin-top:14px"><summary><span>DRE completo<small>Linha a linha, com o detalhe de cada valor</small></span></summary>
    <section class="dre" id="dreTab"><h2>DRE ${mesModo ? 'de ' + mesNome(mes).toLowerCase() : 'de ' + ano}</h2>
      <div class="sub" style="margin:-4px 0 6px">Toque em cada linha para ver o detalhe.</div>
      ${linha('rec', 'Receita das vendas', rec)}${linha('cus', '(−) Custo das emissões', -cus)}${tot('= Lucro bruto', lb)}
      ${linha('imp', '(−) Imposto', -imp)}${linha('rep', '(−) Parceiros', -rep)}${tot('= Depois de imposto e parceiros', margem)}
      ${ore ? linha('ore', '(+) Outras receitas', ore) : ''}${linha('sal', '(−) Salários fixos', -sal)}${linha('cpg', '(−) Comissões do time', -comPg)}${linha('fix', '(−) Despesas fixas', -fix)}${linha('avu', '(−) Despesas avulsas', -avu)}${jur ? linha('jur', '(−) Juros de empréstimos', -jur) : ''}
      <div class="lin forte"><span>= Lucro da empresa</span><span style="color:${res < 0 ? 'var(--alerta)' : 'var(--verde)'}">${brlS(brl2, res)}</span></div>
      <div class="sub" style="margin-top:8px">Vendas, custos e impostos contam no mês da venda. O time entra pelo que é pago no mês: o fechamento do mês anterior (salário fixo + comissões 50/50), pago no dia 5. Até setembro/2026, o DRE mostra salário e comissão do próprio mês.</div>
    </section></details>
    ${porMes}${avulsas}`;
  ligarTopo();
  // meta, a receber, a pagar e movimentações chegam depois, cada um no seu lugar, sem redesenhar a tela
  const naTela = () => ctx.aba() === 'dre' && ctx.mes() === mes && (MODO === 'mes') === mesModo && P.contains(RS);
  const RS = P.querySelector('.rs');
  async function completar() {
    if (mesModo && ctx.meta) ctx.meta(mes).then(emp => {
      const m = emp && PN.alvoMeta(emp, lb), h = naTela() && RS.querySelector('.rs-hero');
      if (m && h) h.insertAdjacentHTML('beforeend', PN.barraMeta(m, lb, brl));
    }).catch(() => {});
    const K = await ctx.contas().catch(() => ({})); if (!naTela()) return;
    const q = (n, a, b) => n + ' ' + (n === 1 ? a : b);
    PN.preencher($('rsReceber'), K.receber ? brl(K.receber.valor) : null, K.receber ? q(K.receber.n, 'item em aberto', 'itens em aberto') : 'abra Contas para ver');
    PN.preencher($('rsPagar'), K.pagar ? brl(K.pagar.valor) : null, !K.pagar ? 'abra Contas para ver' : K.pagar.atrasado ? 'Atrasado ' + brl(K.pagar.atrasado) : K.pagar.semana ? q(K.pagar.semana, 'conta vence', 'contas vencem') + ' em 7 dias' : 'nada vence em 7 dias', K.pagar && K.pagar.atrasado);
    PN.frase($('rsFrase'), { brl, rec, res, receber: K.receber ? K.receber.valor : null, pagar: K.pagar ? K.pagar.valor : null });
    if (!mesModo) return;
    const { data } = await sb.from('recebimentos_cliente').select('emissao_id,valor,recebido_em,forma').is('arquivado_em', null).limit(5000);
    if (naTela()) PN.desenharMov($('rsMov'), PN.movimentos({ emissoes: D.emissoes, recebimentos: data || [], pagos: K.pagos || [], mes }), brl2, esc);
  }
  PN.ligarGrafico(P, SERIE, mesModo ? +mes.slice(5, 7) - 1 : null, brl, (k) => { MODO = 'mes'; ctx.setMes(k); tela(P, ctx); scrollTo(0, 0); });
  // tocar num desconto abre o DRE completo na linha dele
  const abrirLinha = (k) => { const d = P.querySelector(`details.dreDet[data-k="${k}"]`); $('dreCompleto').open = true; if (d) { d.open = true; ABERTOS.add(k); rolarAte(d); } };
  P.querySelectorAll('[data-rsk]').forEach(b => b.onclick = () => abrirLinha(b.dataset.rsk));
  P.querySelectorAll('[data-dreem]').forEach(b => b.onclick = () => { location.hash = '#emissoes/' + b.dataset.dreem; setTimeout(() => scrollTo(0, 0), 60); });
  if ($('rsReceber')) $('rsReceber').onclick = () => ir('receber');
  if ($('rsPagar')) $('rsPagar').onclick = () => ir('pagar');
  // vendas do mês: a lista de emissões; no ano, a receita aberta mês a mês
  $('dreVendas').onclick = () => { if (mesModo && ctx.irVendas) { ctx.irVendas(); return; } abrirLinha('rec'); };
  if (ROLAR) { const d = P.querySelector(`details.dreDet[data-k="${ROLAR}"]`); ROLAR = null; if (d) setTimeout(() => rolarAte(d), 60); }
  P.querySelectorAll('details.dreDet').forEach(d => d.ontoggle = () => { if (d.open) ABERTOS.add(d.dataset.k); else ABERTOS.delete(d.dataset.k); });
  P.querySelectorAll('[data-mesdre]').forEach(b => b.onclick = () => { MODO = 'mes'; ctx.setMes(b.dataset.mesdre); tela(P, ctx); scrollTo(0, 0); });
  completar();
  if ($('irCustos')) $('irCustos').onclick = (e) => { e.preventDefault(); ir('custos'); };
  if ($('irComp')) $('irComp').onclick = (e) => { e.preventDefault(); ir('pagar'); };
  if ($('abrirDesp')) $('abrirDesp').onclick = () => { $('fDesp').hidden = !$('fDesp').hidden; };
  if ($('fDesp')) $('fDesp').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target;
    const valor = Number(String(f.elements.valor.value).replace(',', '.'));
    const { data, error } = await sb.from('despesas').insert({ mes: mes + '-01', descricao: f.elements.descricao.value.trim(), categoria: f.elements.categoria.value, valor, vencimento: f.elements.vencimento.value || null }).select().single();
    if (error) { aviso('Não salvou: ' + error.message); return; }
    if (f.elements.paga.checked) {
      const r = await sb.from('pagamentos_feitos').insert({ tipo: 'avulsa', ref: data.id, competencia: mes + '-01', valor });
      if (r.error) { aviso('Lançada, mas não marcou como paga: ' + r.error.message); tela(P, ctx); return; }
    }
    aviso(f.elements.paga.checked ? 'Despesa lançada e marcada como paga.' : 'Despesa lançada. Ela aparece em Contas, na aba A pagar, até você marcar como paga.'); tela(P, ctx);
  };
  P.querySelectorAll('[data-pgdesp]').forEach(b => b.onclick = async () => {
    const d = avul.find(x => x.id === b.dataset.pgdesp); if (!d) return;
    const { error } = await sb.from('pagamentos_feitos').insert({ tipo: 'avulsa', ref: d.id, competencia: mk(d.mes) + '-01', valor: +d.valor || 0 });
    if (error) { aviso('Não salvou: ' + error.message); return; }
    aviso('Marcada como paga.'); tela(P, ctx);
  });
  P.querySelectorAll('[data-rmdesp]').forEach(b => b.onclick = async () => {
    if (!await pergunta('Excluir esta despesa?\n\nEla sai do DRE. Não dá para desfazer.', { sim: 'Excluir', perigo: true })) return;
    CONF = null;
    await sb.from('pagamentos_feitos').delete().eq('tipo', 'avulsa').eq('ref', b.dataset.rmdesp);
    const { error } = await sb.from('despesas').delete().eq('id', b.dataset.rmdesp);
    if (error) { aviso('Não excluiu: ' + error.message); return; }
    aviso('Despesa excluída.'); tela(P, ctx);
  });
}
