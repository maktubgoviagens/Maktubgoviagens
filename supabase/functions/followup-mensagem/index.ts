// Função followup-mensagem (Supabase Edge Function)
// Escreve a mensagem de WhatsApp do próximo retorno de um card do Comercial (retorno da cotação, follow-up ou lembrete),
// com o Claude Haiku 5.5, a partir só do que está no card. Nada é gravado: o texto volta para a tela e a pessoa revisa antes de enviar.
// Corpo: { atendimento_id: string, anterior?: string }
//   anterior: o texto já sugerido, quando a pessoa toca em "Gerar outra"
// Lê com o login de quem chamou (mesmas permissões do app): quem não abre o card no app não recebe mensagem.
// Segredo usado: ANTHROPIC_API_KEY (o mesmo das funções ler-print e resposta-avaliacao).
import Anthropic from 'npm:@anthropic-ai/sdk';
import { createClient } from 'npm:@supabase/supabase-js@2';

const MODELO = 'claude-haiku-5-5';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const resp = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

/* ---------- dados do card ---------- */
let AEROPORTOS: Record<string, [string, string]> | null = null;
async function cidade(cod: string) {
  const c = String(cod || '').trim();
  if (!/^[A-Z]{3}$/i.test(c)) return c;
  try {
    if (!AEROPORTOS) AEROPORTOS = await (await fetch('https://www.maktubgo.com.br/admin/app/aeroportos.json')).json();
    const a = AEROPORTOS![c.toUpperCase()];
    return a ? a[0] : c;
  } catch (_) { return c; }
}
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const dataTxt = (iso: string) => { const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${+m[3]} de ${MESES[+m[2] - 1]}` : ''; };
const PASSOS: Record<string, string> = {
  retorno_cotacao: 'Retorno da cotação: a proposta já foi enviada e é hora de saber o que o cliente achou, tirar dúvidas e oferecer ajuste.',
  follow_up: 'Follow-up: o cliente ainda não decidiu. Retome a conversa de forma leve, a partir do que ficou combinado, se houver.',
  aguardando: 'Aguardando o cliente: ele ficou de dar uma resposta. Um lembrete leve e gentil, sem pressão.',
};

// deno-lint-ignore no-explicit-any
async function dadosCard(sb: any, id: string) {
  const { data: r, error } = await sb.from('atendimentos').select('*').eq('id', id).maybeSingle();
  if (error || !r) return null;
  const [{ data: notas }, { data: props }] = await Promise.all([
    sb.from('atendimento_anotacoes').select('texto,criado_em').eq('atendimento_id', id).order('criado_em', { ascending: false }).limit(3),
    sb.from('propostas').select('titulo,slug:dados->>link_slug').eq('dados->>reuniao_id', id).is('arquivado_em', null).limit(10),
  ]);
  const slugs = (props || []).map((p: { slug: string | null }) => p.slug).filter(Boolean);
  let aberturas = 0;
  if (slugs.length) {
    const { data: L } = await sb.from('cotacoes_link').select('acessos').in('slug', slugs);
    aberturas = (L || []).reduce((a: number, x: { acessos: number }) => a + (+x.acessos || 0), 0);
  }
  const v = r.viagem && typeof r.viagem === 'object' ? r.viagem : null;
  const origem = v ? await cidade(v.origem_cod || v.origem) : '';
  const destino = v ? await cidade(v.destino_cod || v.destino) : '';
  // datas: ida e volta do bloco Viagem; multitrecho tem a data em cada trecho; card antigo usa data_viagem
  const tr = v && Array.isArray(v.trechos) ? v.trechos.filter((t: { data?: string }) => t && t.data) : [];
  const ida = dataTxt((v && v.ida) || (tr[0] && tr[0].data) || r.data_viagem || '');
  const volta = dataTxt((v && v.volta) || (tr.length > 1 ? tr[tr.length - 1].data : '') || '');
  const tipo = v ? (v.tipo === 'ida' ? 'só ida' : v.tipo === 'multi' ? 'vários trechos' : 'ida e volta') : '';
  const fup = ((r.marcos || {})['Follow-up'] || {}).nota || '';
  // card sem passagem (só hotel, seguro, passeio...): não há ida, volta nem passageiro; o pedido vai descrito pelos serviços
  // deno-lint-ignore no-explicit-any
  const itens = (Array.isArray(r.itens) ? r.itens : []).filter((x: any) => x && !x.cancelado_em);
  // deno-lint-ignore no-explicit-any
  const semVoo = itens.length > 0 && !itens.some((x: any) => ['Passagens', 'Maktub Corporativo'].includes(x.produto));
  // deno-lint-ignore no-explicit-any
  const servicos = itens.map((x: any) => [x.produto === 'Hotelaria' ? 'hospedagem' : x.produto, x.nome, x.destino, [dataTxt(x.data_ida), dataTxt(x.data_volta)].filter(Boolean).join(' a '), +x.passageiros > 0 ? `${+x.passageiros} ${+x.passageiros === 1 ? 'pessoa' : 'pessoas'}` : ''].filter(Boolean).join(', ')).join('; ');
  return {
    nome: String(r.cliente || '').trim().split(/\s+/)[0] || '',
    etapa: r.etapa || '',
    passo: r.proximo_passo_tipo || (r.etapa === 'Cotação enviada' ? 'retorno_cotacao' : r.etapa === 'Follow-up' ? 'follow_up' : ''),
    passo_texto: r.proximo_passo || '',
    produto: r.produto || '',
    viagem: semVoo ? servicos + ' (sem passagem aérea)' : v ? [origem && destino ? `${origem} para ${destino}` : destino || origem, tipo, ida ? 'ida em ' + ida : '', volta ? 'volta em ' + volta : '', +v.pax > 0 ? `${+v.pax} ${+v.pax === 1 ? 'passageiro' : 'passageiros'}` : ''].filter(Boolean).join(', ') : String(r.trecho || ''),
    combinado: String(fup || ''),
    notas: (notas || []).map((n: { texto: string }) => String(n.texto || '').trim()).filter(Boolean),
    propostas: (props || []).map((p: { titulo: string }) => p.titulo).filter(Boolean),
    aberturas,
  };
}

/* ---------- regras do texto ---------- */
const SISTEMA = `Você escreve, para alguém da equipe da Maktub Go mandar pelo WhatsApp, a mensagem do próximo retorno a um cliente que pediu uma viagem.
A Maktub Go é uma alfaiataria de viagens: planeja viagens sob medida.

Como escrever:
- De 2 a 4 frases curtas, num tom humano, caloroso e simples, como uma pessoa da equipe escrevendo de verdade no WhatsApp.
- Comece pelo primeiro nome do cliente (ex.: "Oi, Paula!"). Escreva em português do Brasil.
- Siga o objetivo do passo que vier nos dados. Termine com uma pergunta simples que facilite a resposta.
- No máximo uma exclamação além da saudação. No máximo um emoji, e só se couber. Sem hashtags. Sem assinatura.

Proibido:
- Travessão (os sinais — e –). Use vírgula, ponto ou dois-pontos.
- Preço, valor, desconto, parcela, prazo de pagamento ou qualquer número de dinheiro.
- Dizer ou insinuar que você viu o cliente abrir a proposta ou o link.
- Pressionar ("última chance", "corre", "as vagas estão acabando") ou inventar urgência.
- "Exclusivo", "único", "o melhor", e qualquer comparação com outras empresas.
- Prometer atendimento 24 horas.
- Dizer "seu gestor" ou "gestor dedicado". Quem cuida do cliente é "a equipe" ou "nossa equipe".
- Falar de senhas ou acesso a contas, ou tratar milhas como investimento ou dinheiro.
- Frases genéricas de robô ("espero que esteja bem", "estou à disposição para qualquer dúvida", "fico no aguardo do seu retorno").

Fatos:
- Use só o que está nos dados do card. Nunca invente destino, data, hotel, voo, serviço, nome de alguém da equipe ou detalhe da viagem.
- Se faltar dado, escreva sem ele, de forma natural.
- As anotações e o combinado são da equipe, para você entender o contexto: nunca copie o texto delas, use só a ideia.

Devolva só o texto da mensagem, sem aspas e sem comentários.`;

const PROIBIDAS: [RegExp, string][] = [
  [/R\$|\breais\b|\d+\s*(x|vezes)\s*(sem juros|de)/i, 'preço ou valor'],
  [/\babriu\b|\babrir a proposta\b|\bvisualiz/i, 'dizer que o cliente abriu a proposta'],
  [/24\s*(h\b|horas)|24\/7/i, 'atendimento 24 horas'],
  [/gestor dedicado|seu gestor/i, '"gestor"'],
  [/(?<!\p{L})(exclusiv[oa]s?|únic[oa]s?|o melhor do mercado)(?!\p{L})/iu, 'frase de exclusividade'],
  [/espero que (esteja|estejam) bem|fico no aguardo|à disposição para qualquer d[uú]vida/i, 'frase genérica'],
  [/última chance|corre(\s|!|,)|vagas? (estão )?acabando/i, 'pressão ou urgência'],
];
function limpar(t: string) {
  return String(t || '').trim().replace(/^["“]|["”]$/g, '').replace(/\s*[—–]\s*/g, ', ').replace(/,\s*,/g, ',').trim();
}
function problemas(t: string, nome: string) {
  const L: string[] = [];
  PROIBIDAS.forEach(([re, n]) => { if (re.test(t)) L.push(`não use ${n}`); });
  const frases = t.split(/(?<=[.!?])\s+/).filter((f) => f.trim().length > 2).length;
  if (frases < 2 || frases > 5) L.push(`escreva de 2 a 4 frases curtas (saíram ${frases})`);
  if (nome && !t.toLowerCase().includes(nome.toLowerCase())) L.push(`comece pelo primeiro nome do cliente (${nome})`);
  return L;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const { atendimento_id, anterior } = await req.json().catch(() => ({}));
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') || '' } } });
  try {
    if (!atendimento_id) return resp({ erro: 'Faltou o card.' }, 400);
    const c = await dadosCard(sb, String(atendimento_id));
    if (!c) return resp({ erro: 'Não encontrei este card, ou você não tem acesso a ele.' }, 403);

    const dados = [
      `Primeiro nome do cliente: ${c.nome || '(sem nome no card)'}`,
      `Objetivo desta mensagem: ${PASSOS[c.passo] || PASSOS.follow_up}`,
      `Etapa do card: ${c.etapa || '-'}${c.passo_texto ? ` · próximo passo anotado: ${c.passo_texto}` : ''}`,
      `Serviço: ${c.produto || '-'}`,
      `Viagem: ${c.viagem || '(sem detalhes no card)'}`,
      c.propostas.length ? `Proposta enviada: ${c.propostas.join('; ')}` : 'Proposta: nenhuma ligada ao card',
      c.combinado ? `O que ficou combinado no último contato: ${c.combinado}` : '',
      c.notas.length ? `Anotações recentes da equipe (só contexto, não copie):\n- ${c.notas.join('\n- ')}` : '',
      c.aberturas ? `O cliente já abriu o link da proposta ${c.aberturas} vez(es). Isso é só para você saber que há interesse: nunca mencione.` : '',
      anterior ? `Já sugerimos esta mensagem, que a equipe quer trocar. Escreva outra bem diferente, com outra abertura e outra pergunta:\n${String(anterior).slice(0, 1500)}` : '',
    ].filter(Boolean).join('\n\n');

    const claude = new Anthropic({ apiKey: Deno.env.get('ANTHROPIC_API_KEY')! });
    const mensagens: Anthropic.MessageParam[] = [{ role: 'user', content: dados }];
    let texto = '', falhas: string[] = [];
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      const r = await claude.messages.create({ model: MODELO, max_tokens: 2000, output_config: { effort: 'low' }, system: SISTEMA, messages: mensagens });
      if (r.stop_reason === 'refusal') throw new Error('A IA não quis escrever esta mensagem.');
      const bruto = r.content.map((b) => (b.type === 'text' ? b.text : '')).join('').trim();
      if (!bruto) continue;
      texto = limpar(bruto);
      falhas = problemas(texto, c.nome);
      if (!falhas.length) break;
      mensagens.push({ role: 'assistant', content: bruto }, { role: 'user', content: 'Reescreva corrigindo: ' + falhas.join('; ') + '.' });
    }
    if (!texto) throw new Error('A IA voltou sem texto.');
    return resp({ ok: true, texto, confira: falhas.length ? 'Confira antes de enviar: ' + falhas.join('; ') : null });
  } catch (e) {
    return resp({ erro: e instanceof Error ? e.message : String(e) }, 500);
  }
});
