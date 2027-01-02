// Maktub Go: tela curta do Fechou.
// Ao fechar uma venda, o app confere o mínimo (valor e custo de cada serviço, forma de pagamento, comprovante,
// onde comprou ou gestor/conta das milhas, localizador e data e horário de saída de todos os voos).
// Se faltar algo, abre esta folha só com os campos que faltam, já preenchidos com o que veio da cotação.
// No topo, o bloco "Da cotação" mostra o que veio dela (trechos, datas, horários, passageiros, companhia, bagagem, hotéis e valor),
// com "Editar" para corrigir e, quando há mais de uma cotação ou opção, a lista para escolher a que o cliente fechou.
// O resto (passageiros, CPF, nascimento, bagagem, print, companhia) não aparece aqui: vira "Vendas a conferir".
// A folha não grava nada: devolve true quando o mínimo está completo e quem chamou lança a venda.

const nb = (v) => { let x = String(v ?? '').trim(); if (x.includes(',')) x = x.replace(/\./g, '').replace(',', '.'); return x === '' || isNaN(+x) ? null : +x; };
const r2 = (n) => Math.round((+n || 0) * 100) / 100;
const up = (t) => String(t || '').trim().toUpperCase();

// X: { esc, brl2, aviso, fornecedores(), V (venda.js), COT (cotador.js) }
// o: { card, IT, F, cot: { dados, k } | null, cots: { L, ops, esc } (cotador.js, cotacoesDoCard) | null,
//      sel: 'id|k' da opção aplicada | null, aplicada: a cotação já preencheu os serviços, aoTrocar(sel): outra opção foi aplicada aqui }
// valor digitado como 16.200 (ponto de milhar, sem vírgula) vale 16 mil, não 16,20
const numMil = (v) => { v = String(v ?? '').trim(); if (!v) return null; if (!v.includes(',') && /^\d{1,3}(\.\d{3})+$/.test(v)) v = v.replace(/\./g, ''); else if (v.includes(',')) v = v.replace(/\./g, '').replace(',', '.'); return isNaN(+v) ? null : +v; };
export function folhaFechar(X, o) {
  const { V, esc } = X, { IT, F } = o, card = o.card || {};
  const R = o.cots || { L: [], ops: [], esc: null };
  let sel = o.sel || null, aplicada = !!o.aplicada, editando = false;
  // a cotação (e a opção) de onde vem o fechamento: a escolhida aqui ou a que quem chamou aplicou
  const cotAtual = () => { const z = sel && R.ops.find(p => p.sel === sel); return z ? { dados: z.c.dados, k: z.k, nome: z.nome } : o.cot ? { ...o.cot, nome: '' } : null; };
  return new Promise((fim) => {
    // os campos que faltam são decididos uma vez, ao abrir: nada some nem aparece enquanto a pessoa digita
    // (só tocar em outra opção da cotação troca os serviços e refaz a lista de cada serviço)
    const faltas = V.faltasMinimo({ itens: IT, fech: F });
    const pag = new Set(faltas.filter(p => p.i < 0).map(p => p.k));
    // forma de pagamento escolhida aqui: as parcelas e os valores dela entram junto.
    // Com cotação, a forma aparece sempre (já marcada quando a cotação define), para trocar se o cliente pagou de outro jeito.
    const pedeForma = pag.has('forma') || !!cotAtual();
    // ida e volta com fornecedores diferentes: cada bloco mostra companhia, forma de compra, custo, fornecedor, localizador e voo
    const KS_BLOCO = ['cia', 'compra', 'custo', 'onde', 'localizador', 'voos'];
    // chave: o próprio serviço (ligar "ida e volta com fornecedores diferentes" muda a posição dos serviços na lista)
    const porItem = new Map();
    const marcarBlocos = (g) => V.blocosDe(IT, g).forEach(y => { const ks = porItem.get(y) || new Set(); ks.delete('venda'); KS_BLOCO.forEach(k => ks.add(k)); porItem.set(y, ks); });
    const marcarItens = (L) => {
      porItem.clear();
      L.filter(p => p.i >= 0).forEach(p => { const x = IT[p.i]; if (!porItem.has(x)) porItem.set(x, new Set()); porItem.get(x).add(p.k); });
      // custo de voo: quem escolhe "milhas" ou "pagante" aqui vê os campos do jeito escolhido
      // (só quando a forma ainda não foi escolhida no card; escolhida, aparece só o campo que falta)
      porItem.forEach((ks, x) => { if ((ks.has('custo') || ks.has('milhas')) && V.ehVoo(x) && !V.ehCliente(x) && !x.pago_em) ks.add('pago_em'); if (ks.has('fornecedor') || ks.has('gestor') || ks.has('pago_em') || ks.has('fornecedor_vence_em')) ks.add('onde'); });
      IT.forEach(x => { if (x.grupo && porItem.has(x)) marcarBlocos(x.grupo); });
    };
    marcarItens(faltas);
    const podeDividir = (x) => V.ehVoo(x) && !V.ehCliente(x) && !x.grupo && !V.enviado(x) && !x.cancelado_em && (x.tipo_trecho || 'iv') !== 'ida';
    // a parte de cada bloco segue o valor da passagem (dividido pelo custo de cada um)
    const sincGrupos = () => [...new Set(IT.filter(x => x.grupo).map(x => x.grupo))].forEach(g => { const B = V.blocosDe(IT, g); if (!+B[0].grupo_venda) { const t = r2(B.reduce((a, y) => a + (+y.venda || 0), 0)); B.forEach(y => { y.grupo_venda = t || null; }); } V.ratearGrupo(IT, g); });

    const el = document.createElement('div'); el.className = 'folha fch';
    el.innerHTML = '<div class="folha-fundo"></div><div class="folha-caixa" role="dialog" aria-modal="true" aria-labelledby="fchTit"></div>';
    const caixa = el.querySelector('.folha-caixa');
    let fechado = false;
    const sair = (ok) => { if (fechado) return; fechado = true; IT.forEach(x => { if (!ok && x._sugOk) x.custo = null; delete x._sugOk; if (!ok && x._venceSug) x.fornecedor_vence_em = null; delete x._venceSug; }); el.remove(); document.removeEventListener('keydown', esc_); fim(ok); };
    const esc_ = (e) => { if (e.key === 'Escape') sair(false); };
    document.addEventListener('keydown', esc_);
    el.querySelector('.folha-fundo').onclick = () => sair(false);

    // valor da venda pela cotação na forma escolhida (no cartão o cliente paga o total da maquininha; a venda é o líquido)
    const alvo = (forma, n) => { const c = cotAtual(); return c && X.COT ? X.COT.valorDaOpcao(c.dados, c.k, forma, n) : null; };
    const taxa = (n) => X.COT && n ? +X.COT.taxaCartao(n) || 0 : 0;
    const livres = () => IT.filter(x => !V.enviado(x) && !V.ehCliente(x) && !x.cancelado_em);
    const totalVenda = () => r2(livres().reduce((a, x) => a + (+x.venda || 0), 0));
    const aplicarTotal = (v) => {
      const L = livres(); if (!v || !L.length) return;
      const soma = L.reduce((a, x) => a + (+x.venda || 0), 0); let resto = v;
      L.forEach((x, k) => { const nv = k === L.length - 1 ? r2(resto) : r2((soma ? (+x.venda || 0) / soma : 1 / L.length) * v); resto -= nv; x.venda = nv; });
      // blocos de um grupo: o valor da passagem é a soma das partes, e as partes voltam a seguir o custo de cada um
      [...new Set(L.filter(x => x.grupo).map(x => x.grupo))].forEach(g => { const B = V.blocosDe(IT, g), t = r2(B.reduce((a, y) => a + (+y.venda || 0), 0)); B.forEach(y => { y.grupo_venda = t || null; }); V.ratearGrupo(IT, g); });
    };
    const ajustaPag = () => {
      const n = +F.parcelas || 0;
      if (F.forma === 'cartao') { F.taxa_pct = taxa(n); if (!F.bruto_manual) F.bruto = alvo('cartao', n) || F.bruto || null; if (+F.bruto) aplicarTotal(r2(+F.bruto * (100 - (+F.taxa_pct || 0)) / 100)); }
      else if (F.forma === 'pix') { F.bruto = null; F.bruto_manual = false; F.taxa_pct = 0; aplicarTotal(alvo('pix', 0)); }
      else if (F.forma === 'pix_cartao') {
        const tx = taxa(n), l = +F.cartao_liq || 0, p = +F.pix_valor || 0;
        F.taxa_pct = tx; F.bruto = l && tx < 100 ? r2(l / (1 - tx / 100)) : null; F.bruto_manual = false;
        if (p + l > 0) aplicarTotal(r2(p + l));
      }
    };

    const inp = (attrs, rot, v, extra = '') => `<label class="fl"><span>${rot}</span><input ${attrs} value="${esc(v ?? '')}" ${extra}></label>`;
    const seg = (attr, ops, v) => `<div class="seg" style="margin:6px 0 8px">${ops.map(([val, l]) => `<button type="button" ${attr}="${val}" class="${String(v ?? '') === String(val) ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    const titItem = (x) => {
      if (V.ehCliente(x)) return 'Milhas do cliente da Gestão' + (x.origem || x.destino ? ` · ${up(x.origem)} → ${up(x.destino)}` : '');
      // hotel, carro e outros: o nome (a cidade aparece embaixo); voo: a rota
      const rota = !V.ehVoo(x) ? (x.nome || x.destino ? ' · ' + (x.nome || x.destino) : '') : x.origem || x.destino ? ` · ${up(x.origem)} ${x.tipo_trecho === 'iv' ? '⇄' : '→'} ${up(x.destino)}` : x.nome ? ' · ' + x.nome : '';
      return (x.produto === 'Viagem completa / pacote' ? 'Outro' : x.produto) + rota;
    };

    // Pix e cartão que a cotação oferece, para quem fecha conferir antes de marcar a forma
    const txtValores = () => {
      const c = cotAtual(); if (!c || !X.COT || !X.COT.valoresPagamento) return '';
      const v = X.COT.valoresPagamento(c.dados, c.k), p = [];
      if (v.pix) p.push('Pix ' + X.brl2(v.pix)); if (v.cartao) p.push('Cartão ' + X.brl2(v.cartao) + (v.n > 1 ? ' em até ' + v.n + 'x' : ''));
      return p.length ? `<div class="sub" style="margin:-2px 0 8px">Na cotação: ${p.join(' · ')}.${F.forma && F._formaCot ? ' A forma já veio marcada pela cotação.' : ''}</div>` : '';
    };
    function htmlPag() {
      if (!pag.size && !pedeForma && !o.gestao) return '';
      const cartao = F.forma === 'cartao', misto = F.forma === 'pix_cartao';
      const verParc = pag.has('parcelas') || (pedeForma && (cartao || misto));
      const verMisto = pag.has('pix_valor') || pag.has('cartao_liq') || (pedeForma && misto);
      return `<div class="fch-bl"><div class="fch-sec">Pagamento</div>
        ${pedeForma ? seg('data-fp', [['pix', 'Pix'], ['cartao', 'Cartão'], ['pix_cartao', 'Pix + Cartão']], F.forma) + txtValores() : ''}
        ${verMisto ? `<div class="duas-col">${inp('data-f="pix_valor" inputmode="decimal" placeholder="0,00"', 'Recebido no Pix (R$)', F.pix_valor)}${inp('data-f="cartao_liq" inputmode="decimal" placeholder="0,00"', 'Recebido do cartão (R$)', F.cartao_liq)}</div>` : ''}
        ${verParc ? `<div class="duas-col">${inp('data-f="parcelas" inputmode="numeric" placeholder="4"', 'Cartão em quantas vezes', F.parcelas)}<div></div></div>` : ''}
        ${pag.has('comprovante') ? `<div class="emchk fch-comp"><button type="button" data-comp="ver" class="${F.comprovante ? 'ok' : ''}"><span class="cx">${F.comprovante ? '✓' : '+'}</span><span>${F.comprovante ? 'Comprovante anexado' : 'Anexar comprovante'}</span></button>${F.comprovante ? '' : '<button type="button" data-comp="colar"><span class="cx">⎘</span><span>Colar print</span></button>'}</div>${V.htmlMaisComp(X, F, 'fm')}` : ''}
        ${livres().length ? `<div class="lin fch-tot"><span>Entra na conta (vai para a planilha)</span><b>${X.brl2(totalVenda())}</b></div>` : ''}${htmlEco()}</div>`;
    }
    // cliente da Gestão: quanto custaria sem a Maktub (a economia entra sozinha na ficha e no painel dele; index.html, syncEcoVenda)
    const txtEco = () => { const sem = +F.eco_sem || 0, e = r2(sem - totalVenda());
      return !sem ? 'Opcional. Com ele, a economia entra sozinha na ficha da Gestão e no painel do cliente.' : e > 0 ? `Economia para ${esc(o.gestao)}: <b>${X.brl2(e)}</b>. Entra sozinha na ficha da Gestão e no painel do cliente.` : 'Precisa ser maior que o valor da venda para contar como economia.'; };
    const htmlEco = () => o.gestao && livres().length ? `<div class="fch-eco"><div class="fch-sec">Cliente da Gestão</div>${inp('data-feco inputmode="decimal" placeholder="0,00"', 'Quanto custaria sem a Maktub (R$)', F.eco_sem)}<div class="sub" id="fchEcoTxt" style="margin:-4px 0 0">${txtEco()}</div></div>` : '';

    // fase 4: a folha em passos. "serv" = valor, custo e onde comprou; "voo" = localizador, datas e horários
    const KSV = new Set(['localizador', 'voos']);
    const ksDa = (ks, parte) => new Set([...ks].filter(k => parte === 'voo' ? KSV.has(k) : !KSV.has(k)));
    function htmlItem(x, i, ks0, parte = 'serv') {
      const ks = ksDa(ks0, parte); if (!ks.size && !(parte === 'serv' && x.grupo)) return '';
      const milhas = V.usaMilhas(x), voo = V.ehVoo(x), cli = V.ehCliente(x), h = [];
      const sug = x.custo_dia != null && x.custo_dia !== '' ? +x.custo_dia : null;
      if (parte === 'serv' && podeDividir(x)) h.push(`<label class="fc" style="margin:0 0 8px"><input type="checkbox" data-fbl="${i}"><span>Ida e volta com fornecedores diferentes</span></label>${x.sugere_blocos ? '<div class="sub" style="margin:-4px 0 8px">A ida e a volta estão em companhias diferentes. Se cada uma foi comprada com um fornecedor, ligue esta opção.</div>' : ''}`);
      if (ks.has('venda')) h.push(inp(`data-it="${i}" data-k="venda" inputmode="decimal" placeholder="0,00"`, 'Valor de venda (R$)', x.venda));
      if (x.grupo && parte === 'serv') {
        h.push(`<div class="duas-col">${inp(`data-it="${i}" data-k="cia_emissora" autocomplete="off" placeholder="Gol"`, 'Companhia', x.cia_emissora)}<div></div></div>`);
        h.push(`<div class="fch-rot">Forma de compra</div><div class="seg-2x2">${seg(`data-compra="${i}"`, V.COMPRAS.map(([v, l]) => [v, l]), V.compraDe(x))}</div>`);
      }
      if (parte === 'voo') { /* só localizador e voos, abaixo */ } else if (cli) {
        if (ks.has('programa')) h.push(inp(`data-it="${i}" data-k="programa" autocomplete="off"`, 'Programa', x.programa));
        if (ks.has('milhas')) h.push(inp(`data-it="${i}" data-k="milhas" inputmode="numeric"`, 'Milhas usadas', x.milhas));
      } else {
        if (voo && !x.grupo && ks.has('pago_em')) h.push(`<div class="fch-rot">Como foi pago</div>${seg(`data-pago="${i}"`, [['milhas', 'Milhas'], ['pagante', 'Pagante']], x.pago_em || 'milhas')}`);
        if ((ks.has('custo') || ks.has('milhas')) && milhas) {
          h.push(`<div class="fch-3">${inp(`data-it="${i}" data-k="milhas" inputmode="numeric"`, 'Milhas', x.milhas)}${inp(`data-it="${i}" data-k="milheiro" inputmode="decimal"`, 'Milheiro (R$)', x.milheiro)}${inp(`data-it="${i}" data-k="taxas" inputmode="decimal"`, 'Taxas (R$)', x.taxas)}</div>`);
          h.push(`<div class="sub" data-custo="${i}">${V.custoDe(x) ? 'Custo: ' + X.brl2(V.custoDe(x)) : ''}${sug ? `${V.custoDe(x) ? ' · ' : ''}Custo do dia na cotação: ${X.brl2(sug)}` : ''}</div>`);
        } else if (ks.has('custo') || ks.has('milhas')) {
          // custo sugerido: o custo do dia digitado na cotação; quem fecha confirma ou corrige
          if (!+x.custo && sug && !x._sugOk) { x.custo = sug; x._sugOk = true; }
          h.push(inp(`data-it="${i}" data-k="custo" inputmode="decimal" placeholder="0,00"`, 'Custo (R$)', x.custo, x._sugOk ? 'aria-describedby="fchSug' + i + '"' : ''));
          if (x._sugOk) h.push(`<div class="sub" id="fchSug${i}">Sugestão: custo do dia na cotação. Confirme ou corrija.</div>`);
        }
        // bloco com milhas compradas do fornecedor: o fornecedor é quem vendeu as milhas daquele trecho
        if (ks.has('onde') && x.grupo && V.compraDe(x) === 'fornecedor') h.push(`<div class="duas-col">${inp(`data-it="${i}" data-k="fornecedor" list="fchForn" autocomplete="off" placeholder="Buscar ou digitar"`, 'Fornecedor das milhas', x.fornecedor)}${inp(`data-it="${i}" data-k="conta" autocomplete="off"`, 'Conta usada', x.conta)}</div>`);
        else if (ks.has('onde')) h.push(milhas
          ? `<div class="duas-col">${inp(`data-it="${i}" data-k="gestor" autocomplete="off"`, 'Gestor da conta', x.gestor)}${inp(`data-it="${i}" data-k="conta" autocomplete="off"`, 'Conta usada', x.conta)}</div>`
          : inp(`data-it="${i}" data-k="fornecedor" list="fchForn" autocomplete="off" placeholder="Buscar ou digitar"`, 'Onde comprou (fornecedor)', x.fornecedor));
        // fase 6: data para pagar o fornecedor, sugerida pelo prazo usado da última vez com ele (ou hoje)
        if (ks.has('onde') && V.temFornecedor(x)) {
          if (!x.fornecedor_vence_em && x._venceSug === undefined) { x.fornecedor_vence_em = X.sugVence ? X.sugVence(V.fornecedorDe(x)) : new Date().toISOString().slice(0, 10); x._venceSug = true; }
          h.push(inp(`data-it="${i}" data-k="fornecedor_vence_em" type="date"`, 'Data para pagar o fornecedor', x.fornecedor_vence_em));
          if (x._venceSug) h.push(`<div class="sub" data-vsug="${i}">Sugestão pelo último pagamento a esse fornecedor. Confirme ou corrija.</div>`);
        }
      }
      if (ks.has('localizador')) h.push(inp(`data-it="${i}" data-k="localizador" autocomplete="off" style="text-transform:uppercase"`, 'Localizador', x.localizador));
      if (ks.has('voos')) {
        if (cli) {
          const L = V.voosCliente(x);
          if (!L.length) x.voos = [{ o: '', d: '', data: '', hora: '' }];
          h.push(V.voosCliente(x).map((v, k) => `<div class="fch-voo"><div class="fch-rot">Voo ${k + 1}</div><div class="fch-4">${inp(`data-cv="${i}|${k}|o" maxlength="3" style="text-transform:uppercase"`, 'De', v.o)}${inp(`data-cv="${i}|${k}|d" maxlength="3" style="text-transform:uppercase"`, 'Para', v.d)}${inp(`data-cv="${i}|${k}|data" type="date"`, 'Data', v.data)}${inp(`data-cv="${i}|${k}|hora" type="time"`, 'Saída', v.hora)}</div></div>`).join(''));
        } else {
          h.push(V.voosEditaveis(x).map((v, k) => `<div class="fch-voo"><div class="fch-rot">${esc(x.grupo ? 'Voo' + String(v.rot).replace(/^[^(]*/, ' ') : v.rot)}</div><div class="duas-col">${inp(`data-vd="${i}|${k}" type="date"`, 'Data', v.data)}${inp(`data-vh="${i}|${k}" type="time"`, 'Horário de saída', v.hora)}</div></div>`).join(''));
          h.push('<div class="sub">O horário de saída é o local do aeroporto. É dele que sai o aviso de check-in.</div>');
        }
      }
      if (x.grupo && parte === 'serv') h.push(`<div class="sub" data-parte="${i}">${parteTxt(x)}</div>`);
      if (!h.length) return '';
      return `${parte === 'serv' && x.grupo && V.blocosDe(IT, x.grupo)[0] === x ? htmlGrupo(x.grupo) : ''}<div class="fch-bl"><div class="fch-sec">${esc(x.grupo ? (V.PARTES[x.parte] || '') + (x.origem || x.destino ? ` · ${up(x.origem)} → ${up(x.destino)}` : '') : titItem(x))}</div>${h.join('')}</div>`;
    }
    const parteTxt = (x) => `Custo ${X.brl2(V.custoDe(x))} · parte do valor ${X.brl2(+x.venda || 0)}`;
    // topo do grupo: desligar e, quando o valor ainda não veio, o valor de venda da passagem inteira
    function htmlGrupo(g) {
      const B = V.blocosDe(IT, g), tot = +B[0].grupo_venda || 0;
      return `<div class="fch-bl"><label class="fc" style="margin:0 0 6px"><input type="checkbox" data-fblg="${esc(g)}" checked><span>Ida e volta com fornecedores diferentes</span></label>
        ${!tot || B.some(y => porItem.get(y) && porItem.get(y).has('gv')) ? inp(`data-fgv="${esc(g)}" inputmode="decimal" placeholder="0,00"`, 'Valor de venda da passagem (R$)', tot || '') : ''}
        <div class="sub">O cliente paga um valor só. Ele é dividido entre os trechos pelo custo de cada um.</div></div>`;
    }

    // ---------- "Da cotação": o que veio da cotação, para conferir (e corrigir em "Editar") ----------
    const dm = (s) => s ? String(s).slice(8, 10) + '/' + String(s).slice(5, 7) : '';
    const pl = (n, a, b) => n + ' ' + (+n === 1 ? a : b);
    const bagTxt = (b) => b === '' || b == null ? '' : +b === 0 ? 'sem mala despachada' : pl(+b, 'mala despachada', 'malas despachadas');
    const daVenda = () => IT.filter(x => !x.cancelado_em && !V.enviado(x));
    const ehVooVenda = (x) => V.ehVoo(x) && !V.ehCliente(x);
    const nomeVoo = (x, v) => x.grupo ? (V.PARTES[x.parte] || 'Voo') + (v.rot.includes('(') ? ' ' + v.rot.replace(/^[^(]*/, '') : '') : v.rot;
    const linhasItem = (x) => {
      if (ehVooVenda(x)) {
        const vs = V.voosEditaveis(x).map(v => `<div class="fch-lin">${esc(nomeVoo(x, v))}<small>${[dm(v.data), v.hora ? 'saída ' + v.hora : '', v.chegada ? 'chegada ' + v.chegada : ''].filter(Boolean).join(' · ') || 'sem data'}</small></div>`).join('');
        const meta = [+x.passageiros ? pl(+x.passageiros, 'passageiro', 'passageiros') : '', x.cia_emissora, bagTxt(x.bagagem)].filter(Boolean).join(' · ');
        return `<div class="fch-it"><b>${esc(x.grupo ? x.produto : titItem(x))}</b>${vs}${meta ? `<div class="fch-lin fch-meta">${esc(meta)}</div>` : ''}</div>`;
      }
      const dt = [x.destino, x.data_ida ? dm(x.data_ida) + (x.data_volta ? ' a ' + dm(x.data_volta) : '') : ''].filter(Boolean).join(' · ');
      return `<div class="fch-it"><b>${esc(titItem(x))}</b>${dt ? `<div class="fch-lin fch-meta">${esc(dt)}</div>` : ''}</div>`;
    };
    // campos para corrigir o que veio da cotação (o mesmo dado não aparece em dois lugares: datas e horários de quem tem bloco abaixo ficam lá)
    const editaItem = (x) => {
      const i = IT.indexOf(x), h = [];
      if (ehVooVenda(x)) {
        if (!x.grupo && x.tipo_trecho !== 'multi') h.push(`<div class="duas-col">${inp(`data-ce="${i}|origem" autocomplete="off" style="text-transform:uppercase"`, 'De', x.origem)}${inp(`data-ce="${i}|destino" autocomplete="off" style="text-transform:uppercase"`, 'Para', x.destino)}</div>`);
        if (!x.grupo && !(porItem.get(x) || new Set()).has('voos')) h.push(V.voosEditaveis(x).map((v, k) => `<div class="fch-voo"><div class="fch-rot">${esc(v.rot)}</div><div class="fch-3">${inp(`data-vd="${i}|${k}" type="date"`, 'Data', v.data)}${inp(`data-vh="${i}|${k}" type="time"`, 'Saída', v.hora)}${inp(`data-vc="${i}|${k}" type="time"`, 'Chegada', v.chegada)}</div></div>`).join(''));
        h.push(`<div class="duas-col">${inp(`data-ce="${i}|passageiros" inputmode="numeric"`, 'Passageiros', x.passageiros)}${inp(`data-ce="${i}|cia_emissora" autocomplete="off"`, 'Companhia', x.cia_emissora)}</div>`);
      } else {
        h.push(inp(`data-ce="${i}|nome" autocomplete="off"`, x.produto === 'Hotelaria' ? 'Hotel' : 'Nome', x.nome));
        h.push(`<div class="duas-col">${inp(`data-ce="${i}|data_ida" type="date"`, x.produto === 'Hotelaria' ? 'Entrada' : 'Início', x.data_ida)}${inp(`data-ce="${i}|data_volta" type="date"`, x.produto === 'Hotelaria' ? 'Saída' : 'Fim', x.data_volta)}</div>`);
      }
      return `<div class="fch-it"><b>${esc(x.grupo ? (V.PARTES[x.parte] || '') + ' · ' + up(x.origem) + ' → ' + up(x.destino) : titItem(x))}</b>${h.join('')}</div>`;
    };
    function htmlCot() {
      const c = cotAtual(), L = daVenda();
      if (!c && !R.ops.length) return '';
      const trava = IT.some(V.enviado);
      const dv = aplicada && c && X.COT.divergenciaPax ? X.COT.divergenciaPax(c.dados) : null;
      const comDv = dv ? L.filter(x => ehVooVenda(x) && +x.passageiros === dv.voos) : [];
      const ops = !trava && (R.ops.length > 1 || (!aplicada && R.ops.length)) ? `<div class="fch-rot">${R.ops.length > 1 ? 'Qual opção o cliente fechou?' : 'Cotação do card'}</div><div class="fch-ops">${R.ops.map(p => {
        const on = aplicada && p.sel === sel, link = R.esc && R.esc.sel === p.sel;
        return `<button type="button" class="fch-op${on ? ' on' : ''}" data-cop="${esc(p.sel)}" aria-pressed="${on}"><span>${esc(p.c.titulo || 'Cotação')}${p.nome ? ' · ' + esc(p.nome) : ''}<small>${[p.em ? 'Cotação de ' + dm(p.em) : '', link ? 'o cliente escolheu no link' : ''].filter(Boolean).join(' · ')}</small></span><b>${p.valor ? X.brl2(p.valor) : ''}</b></button>`; }).join('')}</div>` : '';
      // valor de venda que já estava digitado no card e não bate com a cotação: aparece para quem fecha decidir
      const opV = (() => { const z = sel && R.ops.find(p => p.sel === sel); return z ? +z.valor || 0 : c ? +(X.COT.opcoesCotacao(c.dados)[c.k] || {}).valor || 0 : 0; })();
      const difV = aplicada && !editando && opV > 0 && totalVenda() > 0 && (!F.forma || F.forma === 'pix') && Math.abs(totalVenda() - opV) >= 0.01;
      const corpo = !aplicada ? `<div class="sub" style="margin:6px 0 0">Os serviços do card já têm dados da emissão, por isso a cotação não foi trazida sozinha.${ops ? ' Para trazer, toque na opção.' : ''}</div>`
        : editando ? L.map(editaItem).join('') + inp('data-ctot inputmode="decimal" placeholder="0,00"', 'Valor total da venda (R$)', totalVenda() || '')
        : L.map(linhasItem).join('');
      return `<div class="fch-bl fch-cot"><div class="fch-sec">${aplicada ? 'Da cotação' : 'Cotação'}${aplicada && c && c.nome ? ' · ' + esc(c.nome) : ''}</div>${ops}${corpo}
        ${difV ? `<div class="fch-aviso">A venda está em ${X.brl2(totalVenda())}, valor que já estava no card. Na cotação: ${X.brl2(opV)}.<button type="button" class="fch-link" data-cval="${opV}">Usar o valor da cotação</button></div>` : ''}
        ${comDv.length ? `<div class="fch-aviso">A cotação diz ${pl(dv.cotacao, 'passageiro', 'passageiros')}, mas os voos dizem ${dv.voos}. Confira antes de fechar.<button type="button" class="fch-link" data-cpax="${dv.cotacao}">Usar ${pl(dv.cotacao, 'passageiro', 'passageiros')}</button></div>` : ''}
        ${aplicada && L.length ? `<button type="button" class="fch-link" id="fchEd">${editando ? 'Pronto' : 'Editar o que veio da cotação'}</button>` : ''}</div>`;
    }

    // fase 4: até três passos (Serviços, Voos e Pagamento), só os que têm algo a preencher
    const ROT_P = { serv: 'Serviços', voo: 'Voos', pag: 'Pagamento' };
    let passo = 0;
    const itensDa = (parte) => IT.filter(x => porItem.has(x)).map(x => htmlItem(x, IT.indexOf(x), porItem.get(x), parte)).join('');
    const partes = () => { const L = [], cot = htmlCot(), sv = itensDa('serv'), vo = itensDa('voo'), pg = htmlPag();
      if (cot || sv) L.push(['serv', cot + sv]); if (vo) L.push(['voo', vo]); if (pg) L.push(['pag', pg]); return L; };
    const parteDaFalta = (p) => p.i < 0 ? 'pag' : KSV.has(p.k) ? 'voo' : 'serv';
    function desenha(msg) {
      const forn = X.fornecedores ? X.fornecedores() : [], P = partes(); if (passo > P.length - 1) passo = Math.max(0, P.length - 1);
      const ult = passo >= P.length - 1, [k, html] = P[passo] || ['serv', ''];
      caixa.innerHTML = `<div class="ac-ftit" id="fchTit">${esc(o.titulo || 'Lançar venda')}${card.cliente ? ' · ' + esc(card.cliente) : ''}</div>
        ${P.length > 1 ? `<div class="fch-passos" aria-label="Passo ${passo + 1} de ${P.length}">${P.map(([q], j) => `<span class="${j === passo ? 'on' : j < passo ? 'feito' : ''}"><i>${j < passo ? '✓' : j + 1}</i>${ROT_P[q]}</span>`).join('')}</div>` : ''}
        ${passo === 0 ? `<p class="ac-fl">${o.intro ? esc(o.intro) : (cotAtual() || R.ops.length ? 'Confira o que veio da cotação e complete o que falta para lançar.' : 'Falta só isto para lançar.') + ' O resto (passageiros, CPF, bagagem, print) dá para completar depois, na conferência.'}</p>` : ''}
        <datalist id="fchForn">${forn.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
        ${html}
        <div class="fch-msg" role="alert">${msg ? esc(msg) : ''}</div>
        <button type="button" class="ac-prim" id="fchOk">${ult ? esc(o.botao || 'Lançar venda') : 'Próximo: ' + ROT_P[P[passo + 1][0]]}</button>
        <button type="button" class="ac-sec" id="fchVolta">${passo > 0 ? 'Voltar' : esc(o.voltar || 'Voltar sem lançar')}</button>`;
      caixa.dataset.parte = k; liga();
      if (msg || passo) caixa.scrollTop = 0;
    }
    // atualiza só o que depende da conta (sem redesenhar: o teclado não fecha e a tela não pula)
    const conta = () => {
      sincGrupos(); caixa.querySelectorAll('[data-parte]').forEach(e => { e.textContent = parteTxt(IT[+e.dataset.parte]); });
      const t = caixa.querySelector('.fch-tot b'); if (t) t.textContent = X.brl2(totalVenda());
      const et = caixa.querySelector('#fchEcoTxt'); if (et) et.innerHTML = txtEco();
      caixa.querySelectorAll('[data-custo]').forEach(e => { const x = IT[+e.dataset.custo], sug = x.custo_dia != null && x.custo_dia !== '' ? +x.custo_dia : null; e.textContent = [V.custoDe(x) ? 'Custo: ' + X.brl2(V.custoDe(x)) : '', sug ? 'Custo do dia na cotação: ' + X.brl2(sug) : ''].filter(Boolean).join(' · '); });
    };
    function liga() {
      // forma tocada aqui é escolha de quem fecha (deixa de ser a que veio da cotação)
      caixa.querySelectorAll('[data-fp]').forEach(b => b.onclick = () => { F.forma = b.dataset.fp; if ('_formaCot' in F) F._formaCot = false; ajustaPag(); desenha(); });
      // outra cotação ou opção: os serviços passam a ser os dela (pergunta antes se algo da emissão já foi digitado)
      caixa.querySelectorAll('[data-cop]').forEach(b => b.onclick = () => {
        const z = R.ops.find(p => p.sel === b.dataset.cop); if (!z || (aplicada && z.sel === sel) || IT.some(V.enviado)) return;
        const digitou = X.COT.temEmissao(IT.map(x => x._sugOk ? { ...x, custo: null } : x), V.enviado);
        if (digitou && !confirm(`Trazer ${z.nome || z.c.titulo || 'esta cotação'}? Os serviços voltam a ser os da cotação. O que foi digitado nos serviços (custo, fornecedor, localizador) será descartado.`)) return;
        X.COT.aplicarCotacao(IT, F, z.c.dados, z.k);
        sel = z.sel; aplicada = true; editando = false;
        V.paxPelosTrechos(IT);
        if (F.forma && !F._formaCot) ajustaPag();
        marcarItens(V.faltasMinimo({ itens: IT, fech: F }));
        if (o.aoTrocar) o.aoTrocar(sel);
        desenha();
      });
      caixa.querySelectorAll('[data-cval]').forEach(b => b.onclick = () => { aplicarTotal(+b.dataset.cval); desenha(); });
      const ed = caixa.querySelector('#fchEd'); if (ed) ed.onclick = () => { editando = !editando; desenha(); };
      caixa.querySelectorAll('[data-cpax]').forEach(b => b.onclick = () => {
        const n = +b.dataset.cpax, dv = X.COT.divergenciaPax(cotAtual().dados);
        daVenda().forEach(x => { if (ehVooVenda(x) && dv && +x.passageiros === dv.voos) { x.passageiros = n; if (Array.isArray(x.ct)) x.ct.forEach(l => { l.pax = String(n); }); } });
        desenha();
      });
      caixa.querySelectorAll('input[data-ce]').forEach(e => {
        const [i, k] = e.dataset.ce.split('|'), x = IT[+i];
        e.oninput = () => {
          if (k === 'passageiros') { const n = parseInt(e.value, 10) || null; x.passageiros = n; if (n && Array.isArray(x.ct)) x.ct.forEach(l => { l.pax = String(n); }); }
          else if (k === 'origem' || k === 'destino') x[k] = up(e.value);
          else if (e.type === 'date') { if (e.value && +e.value.slice(0, 4) < 1990) return; x[k] = e.value || null; }
          else x[k] = e.value.trim();
        };
      });
      caixa.querySelectorAll('input[data-feco]').forEach(e => { e.oninput = () => { F.eco_sem = numMil(e.value); conta(); }; });
      caixa.querySelectorAll('input[data-ctot]').forEach(e => { e.onchange = () => { const v = nb(e.value); if (v) { aplicarTotal(v); conta(); } }; });
      caixa.querySelectorAll('input[data-f]').forEach(e => {
        e.oninput = () => { const k = e.dataset.f; if (k === 'parcelas') { const v = parseInt(e.value, 10); F.parcelas = v ? Math.min(Math.max(v, 1), 12) : null; } else F[k] = nb(e.value); };
        e.onchange = () => { ajustaPag(); conta(); };
      });
      caixa.querySelectorAll('[data-comp]').forEach(b => b.onclick = () => {
        const depois = () => desenha();
        if (b.dataset.comp === 'colar') return V.colar(X, 'comprovante', F, depois);
        return F.comprovante ? V.verArquivo(X, F.comprovante) : V.anexar(X, 'comprovante', F, depois);
      });
      V.ligarMaisComp(X, caixa, F, () => desenha(), 'fm');
      // "Como foi pago": o atributo guarda o item; o primeiro botão é Milhas, o segundo é Pagante
      caixa.querySelectorAll('.seg').forEach(s => {
        const bs = [...s.querySelectorAll('button[data-pago]')]; if (!bs.length) return;
        bs.forEach((b, j) => b.onclick = () => { const x = IT[+b.dataset.pago]; x.pago_em = j === 0 ? 'milhas' : 'pagante'; desenha(); });
      });
      // liga: cada trecho vira um bloco com os seus dados
      caixa.querySelectorAll('[data-fbl]').forEach(e => e.onchange = () => {
        if (!e.checked) return; const x = IT[+e.dataset.fbl], ks = porItem.get(x), semValor = !+x.venda;
        V.dividirEmBlocos(IT, IT.indexOf(x)); marcarBlocos(x.grupo); if (semValor || (ks && ks.has('venda'))) porItem.get(x).add('gv');
        desenha();
      });
      // desliga: volta a ser uma emissão só, com os dados do primeiro trecho
      caixa.querySelectorAll('[data-fblg]').forEach(e => e.onchange = () => {
        if (e.checked) return; const g = e.dataset.fblg, B = V.blocosDe(IT, g);
        if (V.grupoTemDados(IT, g) && !confirm('Voltar para um fornecedor só? Ficam os dados do primeiro trecho. O que foi preenchido nos outros será descartado.')) { e.checked = true; return; }
        B.slice(1).forEach(y => porItem.delete(y)); V.juntarBlocos(IT, g); desenha();
      });
      caixa.querySelectorAll('input[data-fgv]').forEach(e => e.oninput = () => { const B = V.blocosDe(IT, e.dataset.fgv), v = nb(e.value); B.forEach(y => { y.grupo_venda = v; delete y.venda_fixa; }); V.ratearGrupo(IT, e.dataset.fgv); conta(); });
      caixa.querySelectorAll('.seg').forEach(s => {
        const bs = [...s.querySelectorAll('button[data-compra]')]; if (!bs.length) return;
        bs.forEach((b, j) => b.onclick = () => { const x = IT[+b.dataset.compra], c = V.COMPRAS[j]; x.compra = c[0]; x.pago_em = c[2]; desenha(); });
      });
      caixa.querySelectorAll('input[data-it]').forEach(e => {
        const x = IT[+e.dataset.it], k = e.dataset.k;
        e.oninput = () => {
          const num = ['venda', 'custo', 'milhas', 'milheiro', 'taxas'].includes(k);
          x[k] = num ? nb(e.value) : k === 'localizador' ? up(e.value) : e.value.trim();
          if (k === 'custo') x._sugOk = false;
          if (k === 'fornecedor_vence_em') { x._venceSug = false; const s = caixa.querySelector(`[data-vsug="${e.dataset.it}"]`); if (s) s.remove(); }
          // trocou o fornecedor: a data sugerida acompanha
          if ((k === 'fornecedor' || k === 'gestor') && x._venceSug && X.sugVence) { x.fornecedor_vence_em = X.sugVence(V.fornecedorDe(x)); const d = caixa.querySelector(`input[data-it="${e.dataset.it}"][data-k="fornecedor_vence_em"]`); if (d) d.value = x.fornecedor_vence_em; }
          conta();
        };
      });
      caixa.querySelectorAll('input[data-vd],input[data-vh],input[data-vc]').forEach(e => {
        const [i, k] = (e.dataset.vd || e.dataset.vh || e.dataset.vc).split('|').map(Number);
        e.oninput = () => { const v = V.voosEditaveis(IT[i])[k]; if (!v) return; if (e.dataset.vd !== undefined) { if (e.value && +e.value.slice(0, 4) < 1990) return; v.setData(e.value); } else if (e.dataset.vc !== undefined) v.setChegada(e.value); else v.setHora(e.value); };
      });
      caixa.querySelectorAll('input[data-cv]').forEach(e => {
        const [i, k, c] = e.dataset.cv.split('|');
        e.oninput = () => { const v = IT[+i].voos[+k]; v[c] = c === 'o' || c === 'd' ? up(e.value) : e.value; };
      });
      caixa.querySelector('#fchVolta').onclick = () => { if (passo > 0) { passo--; desenha(); } else sair(false); };
      caixa.querySelector('#fchOk').onclick = () => {
        const P = partes();
        if (passo < P.length - 1) { passo++; desenha(); return; }
        const f = V.pendenciasMinimo({ itens: IT, fech: F });
        if (f.length) {
          // leva ao primeiro passo que ainda tem falta
          const FM = V.faltasMinimo({ itens: IT, fech: F });
          // o que falta passa a aparecer no passo (ex.: a data do fornecedor, depois de trocar a forma de compra)
          FM.filter(p => p.i >= 0).forEach(p => { const x = IT[p.i]; if (!porItem.has(x)) porItem.set(x, new Set()); porItem.get(x).add(p.k); if (['fornecedor', 'gestor', 'fornecedor_vence_em'].includes(p.k)) porItem.get(x).add('onde'); });
          const pf = FM.map(parteDaFalta), P2 = partes(), j = P2.findIndex(([q]) => pf.includes(q)); if (j >= 0) passo = j;
          desenha('Ainda falta: ' + f.join('; ') + '.'); const m = caixa.querySelector('.fch-msg'); if (m) m.scrollIntoView({ block: 'center' }); return;
        }
        sair(true);
      };
    }
    desenha();
    document.body.appendChild(el);
    const pri = caixa.querySelector('input,button'); if (pri && matchMedia('(pointer:fine)').matches) pri.focus();
  });
}
