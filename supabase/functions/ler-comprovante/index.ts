// Função ler-comprovante (Supabase Edge Function)
// Lê os comprovantes de pagamento de uma venda com o Claude Haiku 5.5 e compara com a venda: valor (somando todos
// os pagamentos), recebedor, data e situação (Pix agendado não é pagamento). Quem marca "Conferido" continua sendo
// a pessoa, depois de olhar o extrato: a IA não vê o banco. Nada é gravado: o resultado só volta para a tela.
// Corpo: { atendimento_id: string, compra_id?: string }
//   sem compra_id: comprovantes do fechamento (fech.comprovante + fech.comprovantes_mais)
//   com compra_id: comprovantes de uma compra adicionada depois (itens[].fech_compra)
//   arquivos (opcional): os caminhos que estão na tela, quando a pessoa acabou de anexar um pagamento e ainda não salvou
// Lê com o login de quem chamou (mesmas permissões do app) e só responde para a equipe (is_time).
// Segredo usado: ANTHROPIC_API_KEY (o mesmo das funções ler-print, ler-emissao e resposta-avaliacao).
import Anthropic from 'npm:@anthropic-ai/sdk@^1.6.0';
import { zodOutputFormat } from 'npm:@anthropic-ai/sdk@^1.6.0/helpers/zod';
import { z } from 'npm:zod@^4';
import { createClient } from 'npm:@supabase/supabase-js@2';

const MODELO = 'claude-haiku-5-5';
const MAX_ARQUIVOS = 4;
const TOLERANCIA = 1; // R$ de diferença aceita no valor
const CNPJ_MAKTUB = '64284471000151'; // Maktub Go Agência de Viagens Ltda (rodapé do site)

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const resp = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

/* ---------- o que a IA devolve de cada arquivo ---------- */
const Comprovante = z.object({
  e_comprovante: z.boolean().describe('true se o arquivo é um comprovante de pagamento (Pix, transferência, cartão ou boleto); false se for outra coisa'),
  tipo: z.enum(['pix', 'transferencia', 'cartao', 'boleto', 'outro']).nullable(),
  situacao: z.enum(['concluido', 'agendado', 'processando', 'recusado', 'nao_aparece']).describe('concluido quando o pagamento aparece como feito, pago ou aprovado; agendado quando é um agendamento para data futura'),
  valor: z.number().nullable().describe('Valor pago em reais, só o número (ex.: 1457.21)'),
  data: z.string().nullable().describe('Data do pagamento, AAAA-MM-DD'),
  hora: z.string().nullable().describe('Hora do pagamento, HH:MM'),
  recebedor_nome: z.string().nullable().describe('Nome de quem recebeu (destino, favorecido, estabelecimento)'),
  recebedor_documento: z.string().nullable().describe('CPF ou CNPJ de quem recebeu, como aparece (pode estar mascarado)'),
  recebedor_chave: z.string().nullable().describe('Chave Pix de destino, se aparecer'),
  pagador_nome: z.string().nullable().describe('Nome de quem pagou (origem)'),
  codigo: z.string().nullable().describe('Código da transação, ID ou autenticação'),
  parcelas: z.number().int().nullable().describe('Número de parcelas no cartão, se aparecer'),
});
type Lido = z.infer<typeof Comprovante>;

const INSTRUCAO = `Você recebe um comprovante de pagamento (print do banco, PDF ou recibo de maquininha ou link de pagamento).
Extraia os dados exatamente como aparecem. Regras:
- Nunca invente nem deduza um valor que não está visível: use null.
- Valor em reais, só o número, com ponto nos centavos (ex.: 1457.21).
- Data no formato AAAA-MM-DD e hora em HH:MM.
- Recebedor é quem recebeu o dinheiro (destino, favorecido, estabelecimento). Pagador é quem pagou (origem).
- Se for um agendamento para data futura, situacao = agendado. Se o pagamento aparece como feito, pago ou aprovado, situacao = concluido.
- Se o arquivo não for um comprovante de pagamento, e_comprovante = false.`;

/* ---------- arquivos do bucket "vendas" ---------- */
function base64(buf: ArrayBuffer) {
  const b = new Uint8Array(buf); let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
const TIPOS: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', pdf: 'application/pdf' };
// deno-lint-ignore no-explicit-any
async function blocoArquivo(sb: any, path: string): Promise<Anthropic.ContentBlockParam | null> {
  const { data, error } = await sb.storage.from('vendas').download(path);
  if (error || !data) return null;
  const ext = String(path).split('.').pop()!.toLowerCase();
  const tipo = (data.type && data.type !== 'application/octet-stream' ? data.type : TIPOS[ext]) || '';
  const b64 = base64(await data.arrayBuffer());
  if (tipo === 'application/pdf') return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64 } };
  if (/^image\/(jpeg|png|webp|gif)$/.test(tipo)) return { type: 'image', source: { type: 'base64', media_type: tipo as 'image/jpeg', data: b64 } };
  return null;
}

/* ---------- textos ---------- */
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dataBR = (iso: string | null) => { const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
const TIPO_TXT: Record<string, string> = { pix: 'Pix', transferencia: 'Transferência', cartao: 'Cartão', boleto: 'Boleto', outro: 'Pagamento' };
function resumo(l: Lido) {
  if (!l.e_comprovante) return 'Não parece um comprovante de pagamento.';
  return [
    `${TIPO_TXT[l.tipo || 'outro'] || 'Pagamento'}${l.valor != null ? ' de ' + brl(l.valor) : ''}${l.parcelas ? ' em ' + l.parcelas + 'x' : ''}`,
    l.data ? `em ${dataBR(l.data)}${l.hora ? ' às ' + l.hora : ''}` : '',
    l.recebedor_nome ? `para ${l.recebedor_nome}` : '',
    l.pagador_nome ? `pago por ${l.pagador_nome}` : '',
  ].filter(Boolean).join(', ') + '.';
}
const so = (t: string | null) => String(t || '').replace(/\D/g, '');
const ehMaktub = (l: Lido) => /maktub/i.test(`${l.recebedor_nome || ''} ${l.recebedor_chave || ''}`)
  // CNPJ inteiro ou mascarado (ex.: **.284.471/0001-**): o miolo basta
  || [l.recebedor_documento, l.recebedor_chave].some((t) => so(t).includes(CNPJ_MAKTUB) || so(t).includes(CNPJ_MAKTUB.slice(2, 12)));
const somaDias = (iso: string, n: number) => { const d = new Date(iso.slice(0, 10) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const hojeBR = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);

/* ---------- valor esperado (o mesmo cálculo do app) ---------- */
// deno-lint-ignore no-explicit-any
type Item = Record<string, any>;
const ehCliente = (x: Item) => x && x.pago_em === 'cliente_gestao';
const vendaDe = (x: Item) => (ehCliente(x) ? 0 : +x.venda || 0);
// valor do comprovante do fechamento: as compras adicionadas depois têm comprovante próprio e ficam de fora (valCard no app)
const valCard = (r: Item) => (+r.valor_fechado || (r.itens || []).reduce((t: number, x: Item) => t + (+x.venda || 0), 0))
  - (r.itens || []).filter((x: Item) => x.compra_id && !x.cancelado_em).reduce((t: number, x: Item) => t + vendaDe(x), 0);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return resp({ ok: false, erro: 'Método não permitido.' }, 405);
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') || '' } } });
  const { data: time, error: erroTime } = await sb.rpc('is_time');
  if (erroTime || time !== true) return resp({ ok: false, erro: 'Acesso só para a equipe.' }, 403);

  const { atendimento_id, compra_id, arquivos: daTela } = await req.json().catch(() => ({}));
  if (!atendimento_id) return resp({ ok: false, erro: 'Faltou a venda.' }, 400);
  const { data: r } = await sb.from('atendimentos').select('id,valor_fechado,itens,fech,fechado_em').eq('id', String(atendimento_id)).maybeSingle();
  if (!r) return resp({ ok: false, erro: 'Não encontrei esta venda, ou você não tem acesso a ela.' }, 403);

  // de onde vêm os comprovantes e quanto deveria ter sido pago
  const IT: Item[] = Array.isArray(r.itens) ? r.itens : [];
  const F: Item = r.fech || {};
  let G: Item = F, esperado: { tipo: 'exato' | 'minimo'; alvos: { v: number; de: string; tol?: number }[] }, extrato = '';
  if (compra_id) {
    const doGrupo = IT.filter((x) => x.compra_id === compra_id && !x.cancelado_em);
    G = (doGrupo.find((x) => x.fech_compra) || {}).fech_compra || {};
    esperado = { tipo: 'exato', alvos: [{ v: doGrupo.reduce((t, x) => t + vendaDe(x), 0), de: 'desta compra' }] };
  } else {
    const v = valCard(r);
    if (F.forma === 'cartao') {
      // no link do cartão o comprovante mostra o que o cliente pagou; na conta cai o líquido (a venda), sem a taxa da InfinitePay
      const tx = +F.taxa_pct || 0;
      const bruto = +F.bruto > 0 ? +F.bruto : tx > 0 && tx < 100 ? Math.round(v / (1 - tx / 100) * 100) / 100 : 0;
      esperado = bruto ? { tipo: 'exato', alvos: [{ v: bruto, de: 'que o cliente pagou no cartão', tol: +F.bruto > 0 ? TOLERANCIA : Math.max(TOLERANCIA, bruto * 0.005) }] } : { tipo: 'minimo', alvos: [{ v, de: 'da venda' }] };
      extrato = `No extrato deve cair cerca de ${brl(v)}${tx ? `, que é o valor pago menos a taxa de ${String(tx).replace('.', ',')}% da InfinitePay` : ''}.`;
    } else if (F.forma === 'pix_cartao') {
      if (+F.pix_valor > 0 || +F.cartao_liq > 0) extrato = `No extrato: ${brl(+F.pix_valor || 0)} do Pix e cerca de ${brl(+F.cartao_liq || 0)} do cartão, que já desconta a taxa da InfinitePay.`;
      esperado = { tipo: 'exato', alvos: [
      ...(+F.pix_valor > 0 && +F.bruto > 0 ? [{ v: +F.pix_valor + +F.bruto, de: 'do Pix mais o cartão' }] : []),
      ...(+F.pix_valor > 0 ? [{ v: +F.pix_valor, de: 'do Pix' }] : []),
      { v, de: 'da venda' },
    ] };
    } else esperado = { tipo: 'exato', alvos: [{ v, de: 'da venda' }] };
  }
  // os arquivos vêm do bucket com o login de quem chamou; só caminhos de comprovante
  const daVenda = [G.comprovante, ...(Array.isArray(G.comprovantes_mais) ? G.comprovantes_mais : [])];
  const arquivos = (Array.isArray(daTela) && daTela.length ? daTela.filter((p: unknown) => typeof p === 'string' && /^comprovante\//.test(p)) : daVenda)
    .filter(Boolean).slice(0, MAX_ARQUIVOS) as string[];
  if (!arquivos.length) return resp({ ok: false, erro: 'Esta venda não tem comprovante anexado.' }, 400);

  const claude = new Anthropic({ apiKey: Deno.env.get('ANTHROPIC_API_KEY')! });
  try {
    // um pedido por arquivo, todos ao mesmo tempo
    const lidos = await Promise.all(arquivos.map(async (path) => {
      const bloco = await blocoArquivo(sb, path);
      if (!bloco) return null;
      const m = await claude.messages.parse({
        model: MODELO, max_tokens: 4000,
        output_config: { effort: 'low', format: zodOutputFormat(Comprovante) },
        messages: [{ role: 'user', content: [bloco, { type: 'text', text: INSTRUCAO }] }],
      });
      return m.stop_reason === 'refusal' ? null : m.parsed_output;
    }));

    const ch: { ok: boolean | null; texto: string }[] = [];
    const n = arquivos.length, nome = (k: number) => (n > 1 ? `o comprovante ${k + 1}` : 'o comprovante');
    lidos.forEach((l, k) => {
      if (!l) ch.push({ ok: null, texto: `Não consegui ler ${nome(k)}. Confira à mão.` });
      else if (!l.e_comprovante) ch.push({ ok: false, texto: `${n > 1 ? 'O arquivo ' + (k + 1) : 'O arquivo'} não parece um comprovante de pagamento.` });
    });
    const bons = lidos.filter((l): l is Lido => !!l && l.e_comprovante);

    // valor: soma de todos os pagamentos da venda
    if (bons.length && bons.length === lidos.length && bons.every((l) => l.valor != null)) {
      const total = Math.round(bons.reduce((t, l) => t + (l.valor || 0), 0) * 100) / 100;
      const soma = n > 1 ? `${n} pagamentos: ${bons.map((l) => brl(l.valor!)).join(' + ')} = ${brl(total)}` : brl(total);
      if (esperado.tipo === 'minimo') {
        const a = esperado.alvos[0];
        if (total >= a.v - TOLERANCIA) ch.push({ ok: true, texto: total > a.v + TOLERANCIA ? `${soma} no cartão. A venda é ${brl(a.v)}: a diferença deve ser dos juros do parcelamento.` : `${soma}, bate com o valor da venda.` });
        else ch.push({ ok: false, texto: `Valor menor que a venda: ${soma}, e a venda é ${brl(a.v)}.` });
      } else {
        const a = esperado.alvos.find((x) => Math.abs(total - x.v) <= (x.tol ?? TOLERANCIA));
        if (a) ch.push({ ok: true, texto: `${soma}, bate com o valor ${a.de}.` });
        else ch.push({ ok: false, texto: `Valor diferente: ${soma}, e o valor ${esperado.alvos[0].de} é ${brl(esperado.alvos[0].v)}.` });
      }
    } else if (bons.some((l) => l.valor == null)) ch.push({ ok: null, texto: 'Não consegui ler o valor de um dos comprovantes. Confira à mão.' });

    // recebedor (no cartão quem recebe é a maquininha ou o link de pagamento: só mostra)
    bons.forEach((l) => {
      if (l.tipo === 'cartao') return;
      const k = lidos.indexOf(l);
      if (ehMaktub(l)) ch.push({ ok: true, texto: `${n > 1 ? `Comprovante ${k + 1}: r` : 'R'}ecebedor é a Maktub.` });
      else ch.push({ ok: null, texto: `${n > 1 ? `Comprovante ${k + 1}: r` : 'R'}ecebedor não parece ser a Maktub${l.recebedor_nome ? ' (' + l.recebedor_nome + ')' : ''}. Confira.` });
    });

    // situação: Pix agendado ou em processamento ainda não é dinheiro na conta
    bons.forEach((l) => {
      const k = lidos.indexOf(l), q = n > 1 ? `O comprovante ${k + 1}` : 'O comprovante';
      if (l.situacao === 'agendado') ch.push({ ok: false, texto: `${q} é um agendamento${l.data ? ' para ' + dataBR(l.data) : ''}, ainda não é pagamento.` });
      else if (l.situacao === 'processando') ch.push({ ok: null, texto: `${q} mostra o pagamento em processamento.` });
      else if (l.situacao === 'recusado') ch.push({ ok: false, texto: `${q} mostra o pagamento recusado.` });
    });

    // data: perto do fechamento e nunca no futuro
    const fech = String(r.fechado_em || '').slice(0, 10), hoje = hojeBR();
    bons.forEach((l) => {
      if (!l.data || l.situacao === 'agendado') return;
      const k = lidos.indexOf(l), q = n > 1 ? `Comprovante ${k + 1}` : 'Comprovante';
      if (l.data > hoje) ch.push({ ok: false, texto: `${q} com data futura (${dataBR(l.data)}).` });
      else if (fech && (l.data < somaDias(fech, -30) || l.data > somaDias(fech, 7))) ch.push({ ok: null, texto: `${q} de ${dataBR(l.data)}, longe do fechamento da venda (${dataBR(fech)}). Confira.` });
    });

    // o mesmo comprovante anexado duas vezes
    const cods = bons.map((l) => String(l.codigo || '').trim()).filter(Boolean);
    if (new Set(cods).size < cods.length) ch.push({ ok: false, texto: 'O mesmo comprovante foi anexado mais de uma vez.' });

    return resp({ ok: true, lidos: lidos.map((l, k) => ({ n: k + 1, resumo: l ? resumo(l) : 'Não consegui ler.' })), checagens: ch, extrato: extrato || null });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return resp({ ok: false, erro: 'A IA está ocupada. Tente de novo em um minuto.' }, 429);
    if (e instanceof Anthropic.APIError) return resp({ ok: false, erro: 'A IA não respondeu (' + e.status + '). Confira à mão.' }, 502);
    return resp({ ok: false, erro: 'Não consegui ler o comprovante. Confira à mão.' }, 500);
  }
});
