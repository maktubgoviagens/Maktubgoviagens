// Maktub Go: números digitados do jeito brasileiro.
// Antes, 120.000 digitado num campo de número era lido como 120 (iPhone) ou como vazio (Android), e 50.000 milhas viravam 50.
// Aqui o ponto de milhar e a vírgula valem como a pessoa escreve: 120.000 = cento e vinte mil; 1.234,56 = mil duzentos e trinta e quatro e cinquenta e seis.
// Nenhuma conta muda: quem lê o campo continua recebendo o número no formato de sempre (120000, 1234.56).
// Só o que a PESSOA digita passa pela regra; valor que o app preenche fica exatamente como veio.

const D = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
const MILHAR = /^-?\d{1,3}(\.\d{3})+$/;
const ler = (t) => {
  let x = String(t ?? '').replace(/\s|R\$/g, '');
  if (x.includes(',')) x = x.replace(/\./g, '').replace(',', '.'); else if (MILHAR.test(x)) x = x.replace(/\./g, '');
  x = x.replace(/\.$/, '').replace(/^(-?)\./, '$10.');
  return /^-?\d+(\.\d+)?$/.test(x) ? x : '';
};
const mostrar = (c, seco) => {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(c ?? '')); if (!m) return String(c ?? '');
  return m[1] + (seco ? m[2] : m[2].replace(/\B(?=(\d{3})+$)/g, '.')) + (m[3] ? ',' + m[3] : '');
};

// campo de número (type=number): vira texto com teclado de número e mostra 120.000
function campoNumero(el) {
  if (el._mkNum) return; el._mkNum = 1;
  let certo = D.get.call(el), digitando = false;
  const seco = /(^|_)ano(s)?($|_)/.test(el.name || ''), min = el.min === '' ? null : +el.min, max = el.max === '' ? null : +el.max;
  const poe = (v) => D.set.call(el, mostrar(v, seco));
  el.type = 'text'; if (!el.inputMode) el.inputMode = 'decimal'; if (!el.autocomplete) el.autocomplete = 'off';
  Object.defineProperty(el, 'value', { configurable: true, enumerable: true,
    get: () => digitando ? ler(D.get.call(el)) : certo,
    set: (v) => { certo = v === null || v === undefined ? '' : String(v); if (certo.includes(',')) certo = ler(certo); digitando = false; poe(certo); confere(); } });
  const confere = () => {
    const cru = D.get.call(el).trim(), v = el.value;
    el.setCustomValidity(cru && v === '' ? 'Digite só números. Ex.: 1.234,56' : v !== '' && min !== null && +v < min ? `O mínimo é ${mostrar(String(min))}.` : v !== '' && max !== null && +v > max ? `O máximo é ${mostrar(String(max))}.` : '');
  };
  const fixa = () => { if (!digitando) return; const v = ler(D.get.call(el)); confere(); if (v === '' && D.get.call(el).trim()) return; certo = v; digitando = false; poe(v); };
  el._mkDig = () => { digitando = true; confere(); };
  el.addEventListener('blur', fixa);
  if (el.form) el.form.addEventListener('reset', () => setTimeout(() => { digitando = false; certo = ler(el.defaultValue) || el.defaultValue; poe(certo); confere(); }));
  poe(certo); confere();
}
// campo de texto que recebe milhas ou dinheiro (serviços da venda, lançar, link de pagamento): só o ponto de milhar digitado é corrigido na leitura.
// CPF, telefone e datas usam outro teclado (numeric) e ficam de fora
const TEXTO = 'input[inputmode="decimal"],input[data-k="milhas"]';
function campoTexto(el) {
  if (el._mkNum || el.type !== 'text' || !/^(numeric|decimal)$/.test(el.inputMode)) return; el._mkNum = 1;
  let digitou = false;
  Object.defineProperty(el, 'value', { configurable: true, enumerable: true,
    get: () => { const t = D.get.call(el); return digitou && MILHAR.test(t.trim()) ? t.trim().replace(/\./g, '') : t; },
    set: (v) => { digitou = false; D.set.call(el, v); } });
  el._mkDig = () => { digitou = true; };
}
const arruma = (n) => {
  if (n.nodeType !== 1) return;
  if (n.matches('input')) { if (n.type === 'number') campoNumero(n); else if (n.matches(TEXTO)) campoTexto(n); return; }
  n.querySelectorAll('input[type="number"]').forEach(campoNumero); n.querySelectorAll(TEXTO).forEach(campoTexto);
};
export function ligar() {
  // antes de qualquer outra rotina do app ler o campo
  window.addEventListener('input', (e) => { if (e.isTrusted && e.target && e.target._mkDig) e.target._mkDig(); }, true);
  arruma(document.body);
  new MutationObserver((L) => L.forEach(m => m.addedNodes.forEach(arruma))).observe(document.body, { childList: true, subtree: true });
}
