// Peças visuais do app (cara nova, janeiro de 2027): arco da meta, bolinhas por etapa, barras, rodas de clientes e ícones.
// Só desenha o que recebe: nenhuma conta, nenhuma leitura do banco. Cores da marca: claro é feito, dourado é atenção calma, alerta é atraso.
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const lim = (x) => Math.min(1, Math.max(0, +x || 0));

/* ---------- arco da meta (sobre fundo verde): quanto já foi feito e onde o período deveria estar hoje ---------- */
export function arco({ feito, hoje = null, centro, sub, ini = '', fim = '', aria = '' }) {
  const pt = (f, r) => { const a = Math.PI * (1 - f); return [+(170 + r * Math.cos(a)).toFixed(1), +(160 - r * Math.sin(a)).toFixed(1)]; };
  const tr = (a, b, cor) => { const [x, y] = pt(a, 130), [u, v] = pt(b, 130); return `<path d="M${x} ${y}A130 130 0 0 1 ${u} ${v}" fill="none" stroke="${cor}" stroke-width="24" stroke-linecap="round"/>`; };
  const f = lim(feito), h = hoje === null ? null : lim(hoje);
  let m = '';
  if (h !== null) { const [x, y] = pt(h, 113), [u, v] = pt(h, 147), dir = h > .5; const [tx, ty, an] = h < .14 ? [x + 8, y + 2, 'start'] : h > .86 ? [x - 8, y + 2, 'end'] : [u + (dir ? 5 : -5), Math.max(16, v - 5), dir ? 'start' : 'end']; m = `<line x1="${x}" y1="${y}" x2="${u}" y2="${v}" stroke="#ffb27a" stroke-width="4" stroke-linecap="round"/><text x="${tx}" y="${ty}" text-anchor="${an}" class="vz-h">hoje</text>`; }
  return `<svg class="vz-arco" viewBox="0 0 340 192" role="img" aria-label="${esc(aria)}">${tr(0, 1, '#31513d')}${f > 0 ? tr(0, f, '#F7F3EA') : ''}${m}
    <text x="170" y="124" text-anchor="middle" class="vz-n">${esc(centro)}</text><text x="170" y="150" text-anchor="middle" class="vz-s">${esc(sub)}</text>
    <text x="40" y="188" text-anchor="middle" class="vz-s">${esc(ini)}</text><text x="300" y="188" text-anchor="middle" class="vz-s cb-valor">${esc(fim)}</text></svg>`;
}

/* ---------- bolinhas: cada uma é uma pessoa (ou uma coisa a fazer). cols: [{t, n, al, c}] ---------- */
// com muita gente, cada bolinha passa a valer mais de uma; a legenda diz quanto
export const escalaBolas = (cols, max) => Math.max(1, Math.ceil(Math.max(0, ...cols.map((c) => c.n)) / max));
const pontos = (c, k) => { const q = Math.ceil(c.n / k), a = Math.min(q, Math.ceil((c.al || 0) / k)); return Array.from({ length: q }, (_, i) => `<i class="${i < a ? 'al' : c.c || ''}"></i>`).join(''); };
export function bolas(cols, { mini = false, max = mini ? 8 : 12 } = {}) {
  const k = escalaBolas(cols, max), m = cols.find((c) => c.n > 0);
  return `<span class="vz-bolas${mini ? ' vz-m' : ''}" role="img" aria-label="${esc(cols.map((c) => c.t + ': ' + c.n).join(', '))}">${cols.map((c) => `<span class="vz-col"><span class="vz-p">${pontos(c, k) || '<i class="v"></i>'}</span>${mini ? '' : `<b>${c.n}</b><small>${esc(c.t)}</small>`}</span>`).join('')}</span>${!mini && k > 1 && m ? `<span class="vz-leg">Cada bolinha vale ${k}.</span>` : ''}`;
}
// uma fila só de bolinhas, para caber num quadro pequeno
export const fila = (n, al, max = 7) => `<span class="vz-fila" aria-hidden="true">${pontos({ n: Math.min(n, max), al: Math.min(al || 0, max) }, 1)}${n > max ? '<em>+</em>' : ''}</span>`;

/* ---------- barra dividida em partes. partes: [{v, c}] e total é o que enche a barra ---------- */
export const partes = (P, total) => { const t = total || P.reduce((s, x) => s + x.v, 0) || 1; return `<span class="vz-partes">${P.filter((x) => x.v > 0).map((x) => `<i class="${x.c || ''}" style="width:${Math.max(1.5, x.v / t * 100).toFixed(1)}%"></i>`).join('')}</span>`; };
// barras com nome e valor. linhas: [{t, v, r, d, c}]
export const barras = (L) => { const mx = Math.max(1, ...L.map((x) => x.v)); return L.map((x) => `<div class="vz-lin"><div><span>${esc(x.t)}</span><b class="cb-valor">${esc(x.r)}</b></div><span class="vz-partes">${x.p ? x.p.filter((y) => y.v > 0).map((y) => `<i class="${y.c || ''}" style="width:${Math.max(1, y.v / mx * 100).toFixed(1)}%"></i>`).join('') : `<i class="${x.c || ''}" style="width:${x.v > 0 ? Math.max(1.5, x.v / mx * 100).toFixed(1) : 0}%"></i>`}</span>${x.d ? `<small>${esc(x.d)}</small>` : ''}</div>`).join(''); };
export const barrasMini = (L) => { const mx = Math.max(1, ...L.map((x) => x.v)); return `<span class="vz-bm" aria-hidden="true">${L.map((x) => `<span class="vz-partes">${(x.p || [x]).filter((y) => y.v > 0).map((y) => `<i class="${y.c || ''}" style="width:${Math.max(2, y.v / mx * 100).toFixed(1)}%"></i>`).join('')}</span>`).join('')}</span>`; };

/* ---------- rodas: um cliente por roda. L: [{n: nome, s: 'ok' | 'al' | 'ouro' | 'cz'}] ---------- */
export const rodas = (L, { mini = false, max = mini ? 8 : 40 } = {}) => `<span class="vz-rodas${mini ? ' vz-m' : ''}"${mini ? ' aria-hidden="true"' : ''}>${L.slice(0, max).map((x) => `<span class="${x.s}"><i>${esc(String(x.n || '?').trim()[0] || '?')}</i>${mini ? '' : `<em>${esc(String(x.n || '').split(' ')[0])}</em>`}</span>`).join('')}${L.length > max ? `<span class="cz"><i>+${L.length - max}</i></span>` : ''}</span>`;

/* ---------- ícones de linha, um por tela e por tipo de tarefa ---------- */
const P = {
  dre: 'M4 20V4M4 20h16M8 16v-4M12 16V8M16 16v-6M20 16V6', financeiro: 'M3 7h18v10H3zM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5M6 10v4M18 10v4', contas: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  caixa: 'M4 9l8-5 8 5M5 9v9M9.5 9v9M14.5 9v9M19 9v9M3 20h18', opmilhas: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17M8 14l2-5 2 4 2-4 2 5', custos: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M2.5 20c.6-3.6 3.3-6 6.5-6s5.9 2.4 6.5 6M17 8h5M17 12h5',
  comissoes: 'M6 18L18 6M8 9.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4M16 18.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4', afiliados: 'M12 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5M6 20a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5M18 20a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5M11 8l-4 7M13 8l4 7', indicacoes: 'M4 12h11M11 8l4 4-4 4M15 4h5v16h-5',
  empresa: 'M4 15a8 8 0 0 1 16 0M12 15l4-5M4 19h16', metas: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8M12 12h.01', atividades: 'M4 7l2 2 3-4M4 16l2 2 3-4M12 7h8M12 16h8', site: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17M3.5 12h17M12 3.5c5 5 5 12 0 17M12 3.5c-5 5-5 12 0 17', resultados: 'M4 18l5-6 4 3 7-9M15 6h5v5',
  crm: 'M12 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M5 20c.7-3.7 3.5-6 7-6s6.3 2.3 7 6', origens: 'M12 21c5-5.5 7-8.5 7-11.5a7 7 0 1 0-14 0c0 3 2 6 7 11.5M12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5', aniversarios: 'M4 21h16M5 21v-8h14v8M3 13h18M12 13V9M12 6.5c-1-1-1-2.5 0-3.5 1 1 1 2.5 0 3.5Z',
  fornecedores: 'M4 20V5h10v15M14 10h6v10M2.5 20h19M7.5 9h3M7.5 13h3', acervo: 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14', marketing: 'M4 10v4h3l8 4V6l-8 4zM18.5 9.5a4 4 0 0 1 0 5', acessos: 'M7.5 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8M11.5 12H21v3M17 12v3', avisos: 'M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15ZM10 20a2 2 0 0 0 4 0',
  arquivados: 'M3 5h18v4H3zM5 9v11h14V9M10 13h4', leads: 'M4 5h16v11H9l-5 4z', cotador: 'M6 3h9l4 4v14H6zM15 3v4h4M9 12h7M9 16h5', emissoes: 'M3 8h18v3a2 2 0 0 0 0 4v3H3v-3a2 2 0 0 0 0-4zM14 8v10', agenda: 'M4 6h16v14H4zM4 10h16M8 3.5v4M16 3.5v4',
  clientes: 'M3 7h18v12H3zM3 11h18M16 15h2', reunioes: 'M4 5h16v11H9l-5 4z', cartoesbase: 'M3 6h18v12H3zM3 10h18M7 15h4', comissao: 'M6 18L18 6M8 9.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4M16 18.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4', talentos: 'M4 8h16v11H4zM9 8V5h6v3M4 13h16',
  link: 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1', voo: 'M2 16l20-6-3-2-7 2-5-5H5l3 6-4 1-2-2H1l1 6Z', novo: 'M12 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M5 20c.7-3.7 3.5-6 7-6M17 14v7M13.5 17.5h7', retorno: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1.5 1.5 0 0 1-1.5 1.5A15 15 0 0 1 3.5 5.5 1.5 1.5 0 0 1 5 4',
  reuniao: 'M3 7h12v11H3zM15 11l6-3v9l-6-3', tarefa: 'M4 4h16v16H4zM8 12l3 3 5-6', venda: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6', gestao: 'M3 7h18v12H3zM3 11h18M16 15h2', relogio: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17M12 7v5l3.5 2', renovar: 'M19 9a7.5 7.5 0 0 0-13.5-2L4 9M4 4v5h5M5 15a7.5 7.5 0 0 0 13.5 2L20 15M20 20v-5h-5', saldo: 'M4 20V10M10 20V4M16 20v-7M21 20H2.5',
  outro: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17M12 8v5M12 16h.01', funil: 'M3 5h18l-7 8v6l-4 2v-8z', ferramentas: 'M14 6a4 4 0 0 1 5-1l-3 3 1 2 2 1 3-3a4 4 0 0 1-6 5l-8 8-3-3 8-8a4 4 0 0 1 1-4'
};
const IGUAL = { receber: 'contas', pagar: 'contas', compromissos: 'contas', conferir: 'contas', calccartoes: 'cartoesbase', admin: 'acessos', painel: 'crm' };
export const ic = (k) => `<svg class="vz-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${P[k] || P[IGUAL[k]] || P.outro}"/></svg>`;
