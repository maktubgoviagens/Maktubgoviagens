// Maktub Go: aba Marketing.
// Administradores (Isadora e Matheus): painel de controle, aprovação, calendário, produção e estratégia.
// Equipe de marketing: "Estúdio", visão mais visual da semana, produção, ideias e estratégia.
// Sem mídia no app: os arquivos de cada post ficam numa pasta do Google Drive e aqui entra só o link da pasta.
// Visão geral em três colunas (Planejado, Em andamento, Publicado), em Kanban e em Calendário.

const pergunta = (t, o) => window.pergunta(t, o); // folha de confirmação do app (index.html)
const FMT = { reels: ['Vídeo', '#8a6520'], carrossel: ['Carrossel', '#2f6b4a'], feed: ['Foto', '#a0561f'], stories: ['Stories', '#2e5e6e'] };
const ST = { ideia: 'Ideia', producao: 'Roteiro', gravacao: 'Gravar', edicao: 'Edição', aprovacao: 'Aprovação', agendado: 'Agendado', publicado: 'Publicado' };
/* dois caminhos: vídeo (roteiro, gravação, edição) e arte (criação direto para aprovação) */
const ETAPAS_VIDEO = ['ideia', 'producao', 'gravacao', 'edicao', 'aprovacao', 'agendado', 'publicado'];
const ETAPAS_ARTE = ['ideia', 'producao', 'aprovacao', 'agendado', 'publicado'];
const ehVideo = (p) => p.video === true || p.video === false ? p.video : p.formato === 'reels';
const stNome = (p, s = p.status) => s === 'producao' ? (ehVideo(p) ? 'Roteiro' : 'Criação') : ST[s] || s;
const EM_PRODUCAO = ['producao', 'gravacao', 'edicao'];
/* visão geral: três grupos. As etapas detalhadas continuam dentro de Em andamento */
const GRUPOS = [['planejado', 'Ideias'], ['andamento', 'Em andamento'], ['publicado', 'Publicado']];
const grupo = (p) => p.status === 'ideia' ? 'planejado' : p.status === 'publicado' ? 'publicado' : 'andamento';
/* Kanban: uma coluna por etapa, cada etapa com um dono. Publicado sai do Kanban (fica no Calendário).
   Criação: quem faz o roteiro ou a arte. Gravação: quem grava (com prazo). Edição: quem edita.
   Aprovação: sempre os sócios. Agendado: quem posta, na data do app. */
const COLS = [['producao', 'Criação'], ['gravacao', 'Gravação'], ['edicao', 'Edição'], ['aprovacao', 'Aprovação'], ['agendado', 'Agendado']];
const colNome = (k) => (COLS.find(c => c[0] === k) || [k, ST[k] || k])[1];
// vídeo já gravado (o "Já gravei" do Início) conta como Edição; ideia com data já conta como Criação
// vídeo em gravação sem roteiro volta a contar como Criação: só chega para quem grava quando as falas estão escritas (o status no banco não muda)
const etapa = (p) => p.status === 'ideia' ? (p.data_prevista ? 'producao' : 'ideia') : p.status === 'gravacao' && p.gravado_em ? 'edicao' : faltaRoteiro(p) ? 'producao' : p.status;
const faltaRoteiro = (p) => p.status === 'gravacao' && !p.gravado_em && ehVideo(p) && !temRoteiro(p);
const caminho = (p) => [...(ehVideo(p) ? ['producao', 'gravacao', 'edicao'] : ['producao']), ...(exigir() ? ['aprovacao'] : []), 'agendado', 'publicado'];
const proxima = (p) => { const c = caminho(p), i = c.indexOf(etapa(p)); return i < 0 ? 'producao' : c[i + 1] || null; };
const donos = (p, k = etapa(p)) => (k === 'producao' || k === 'ideia' ? [p.responsavel_id] : k === 'gravacao' ? equipeG(p) : k === 'edicao' ? [p.edicao_por || p.responsavel_id] : k === 'agendado' ? [p.postagem_por || p.responsavel_id] : []).filter(Boolean);
const donoTxt = (p) => etapa(p) === 'aprovacao' ? 'os sócios' : donos(p).map(id => primeiro(nomeT(id))).filter(Boolean).join(' e ');
const possoMexer = (p) => etapa(p) === 'aprovacao' ? !!X.ADMIN : !!X.DELEGA || donos(p).includes(X.meuId);
const prazoGrav = (p) => p.gravacao_data || null;
/* duas contas no Instagram e collab com os sócios */
const CONTAS = [['maktub', 'Maktub Go', '#1b4332', 'rgba(27,67,50,.05)'], ['bragas', 'Os Bragas', '#c96a28', 'rgba(201,106,40,.09)']];
const contaDe = (p) => p.conta || 'maktub';
/* "quem edita" depende da coluna edicao_por (marketing-tarefas.sql). Antes dela, o campo não aparece e nada quebra */
const TEM_EDICAO = () => !!LISTA && LISTA.some(p => 'edicao_por' in p);
const contaX = (p) => CONTAS.find(c => c[0] === contaDe(p)) || CONTAS[0];
const contaN = (p) => contaX(p)[1];
const contaCor = (p) => contaX(p)[2];
const contaFundo = (p) => contaX(p)[3];
/* quem grava pode ser mais de uma pessoa */
const equipeG = (p) => Array.isArray(p.gravacao_equipe) && p.gravacao_equipe.length ? p.gravacao_equipe : p.gravacao_por ? [p.gravacao_por] : [];
const nomesG = (p) => equipeG(p).map(id => primeiro(nomeT(id))).filter(Boolean).join(', ');
const COLLAB = [['isadora', 'Isadora'], ['matheus', 'Matheus']];
const collabN = (p) => { const L = COLLAB.filter(c => (p.collab || []).includes(c[0])).map(c => c[1]); return L.length ? 'Collab: ' + L.join(' e ') : ''; };
const vis = () => LISTA.filter(p => !FCONTA || contaDe(p) === FCONTA);
const filtroConta = () => `<div class="mk-fmts" id="mkConta" style="margin-top:12px">${[['', 'Todas', 'var(--verde)'], ...CONTAS].map(([k, n, c]) => `<label style="--c:${c}"><input type="radio" name="fconta" value="${k}" ${FCONTA === k ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div>`;
const GR_TAG = { planejado: '', andamento: 'ouro', publicado: 'ok' };
const grNome = (p) => grupo(p) === 'andamento' ? 'Em andamento · ' + stNome(p) : grupo(p) === 'planejado' ? 'Ideia' : 'Publicado';
const voltaAjuste = (p) => ehVideo(p) ? 'edicao' : 'producao';
const CORES = ['#1a3826', '#8a6520', '#a0561f', '#2e5e6e', '#6b3a4a', '#5f6b2f', '#7a6a55'];
const DOCS = [
  ['doc-posicionamento', 'Posicionamento', 'Como a Maktub quer ser vista e o que a diferencia.'],
  ['doc-publico', 'Público', 'Para quem falamos: perfil, desejos e objeções.'],
  ['doc-tom', 'Tom de voz', 'Como escrevemos: palavras que usamos e que evitamos.'],
  ['doc-regras', 'Regras da marca', 'O que sempre e o que nunca aparece nos posts.'],
  ['doc-referencias', 'Hashtags e referências', 'Hashtags, perfis de referência e links úteis.']
];
const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
/* link colado de qualquer jeito (sem https, com texto antes, com espaço no fim): vira um endereço que abre.
   Sem isso, "drive.google.com/..." virava um endereço dentro do próprio site e o "Abrir pasta" dava erro. */
export const urlOk = (s) => { s = String(s || '').trim(); if (!s) return ''; const m = s.match(/https?:\/\/\S+/i); if (m) return m[0]; return /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(s) ? 'https://' + s : ''; }; // o que não vira http(s) não vira link (nada de javascript:)
const pareceLink = (s) => /^https?:\/\/[^\s/]+\.[^\s]+$/i.test(s);
/* campos de link do post: nome, rótulo na mensagem e aba onde ficam */
const LINKS = [['link_referencia', 'O link do post de referência', 'briefing'], ['link_bruto', 'O link do material bruto', 'briefing'], ['link_arquivo', 'O link da pasta de arquivos', 'arquivos'], ['link_post', 'O link do post no Instagram', 'arquivos']];
/* rascunho do post guardado no próprio celular enquanto a pessoa digita: se o app fechar
   (por exemplo, foi ao Drive copiar o link e o celular recarregou o app), o que foi digitado volta */
const RASC = (id) => 'mk_rasc_' + (id || 'nova');
const lerRasc = (id) => { try { return JSON.parse(localStorage.getItem(RASC(id)) || 'null'); } catch (_) { return null; } };
let T_RASC = null;
const apagarRasc = (id) => { clearTimeout(T_RASC); try { localStorage.removeItem(RASC(id)); } catch (_) {} };
const carimbo = (b) => b.atualizado_em || JSON.stringify(b);
// a pessoa confirmou que quer sair sem salvar: o rascunho vai junto
addEventListener('app:descartar', () => { if (ED) apagarRasc(ED === 'nova' ? null : ED); });

let LISTA = null, EST = [], TIME = [], ERRO = null, X = null;
let FCONTA = '', SO_FALTA = false;
let VIEW = null, ED = null, PRE = null, ED_EST = null, MES = null, DIA = null, AJ = null, CONF = null, ID_FMT = 'reels';

/* ---------- datas ---------- */
const isoDe = (d) => new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const hoje = () => isoDe(new Date());
const maisDias = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return isoDe(d); };
const dm = (s) => s ? `${s.slice(8, 10)}/${s.slice(5, 7)}` : '';
const hhmm = (s) => String(s || '').slice(0, 5); // o banco devolve 18:00:00
const mesK = (s) => String(s || '').slice(0, 7);
const mesNome = (k) => { const [y, m] = k.split('-').map(Number); const s = new Date(y, m - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }); return s.charAt(0).toUpperCase() + s.slice(1); };
const mesMais = (k, n) => { const [y, m] = k.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const diaPost = (p) => p.status === 'publicado' ? (p.publicado_em || p.data_prevista) : p.data_prevista;

/* ---------- dados ---------- */
export async function carregar(sb) {
  const [p, e, t] = await Promise.all([
    sb.from('marketing_posts').select('*').order('data_prevista', { ascending: true, nullsFirst: false }).limit(3000),
    sb.from('marketing_estrategia').select('*').order('ordem').order('criado_em'),
    sb.rpc('time_nomes')
  ]);
  if (p.error || e.error) { ERRO = (p.error || e.error).message; LISTA = null; return; }
  ERRO = null; LISTA = p.data || []; EST = e.data || []; TIME = t.data || [];
}
// com o id da pessoa, conta só o atraso que é dela
export function pend(eu) {
  if (!LISTA) return {};
  return {
    aprovacao: LISTA.filter(p => p.status === 'aprovacao').length,
    atrasados: eu ? meus(eu).filter(p => venceu(p)).length : LISTA.filter(atrasado).length
  };
}
// para o bloco de gravações do Início: vídeo sem roteiro ainda não é de quem grava
export const prontoGravar = (id) => { const p = LISTA && LISTA.find(x => String(x.id) === String(id)); return !p || etapa(p) === 'gravacao'; };
/* o que depende da pessoa agora, do prazo mais antigo para o mais novo */
const prazoMeu = (p) => (etapa(p) === 'gravacao' && p.gravacao_data) || p.data_prevista || null;
const venceu = (p) => { const d = prazoMeu(p); return !!d && d < hoje(); };
const meus = (eu) => LISTA.filter(p => ['producao', 'gravacao', 'edicao', 'agendado'].includes(etapa(p)) && donos(p).includes(eu)).sort((a, b) => String(prazoMeu(a) || '9999').localeCompare(String(prazoMeu(b) || '9999')));
// endereço: #marketing/<visão>, #marketing/<visão>/post/<id> ou #marketing/<visão>/nova (o voltar do celular não sai do app)
export function rota(h) { VIEW = h[1] || null; ED = h[2] === 'post' && h[3] ? h[3] : h[2] === 'nova' ? (ED === 'nova' ? 'nova' : null) : null; ED_EST = null; if (!ED) PRE = null; CONF = null; }
const endereco = () => '#marketing/' + VIEW + (ED ? (ED === 'nova' ? '/nova' : '/post/' + ED) : '');
// abre um post (ou um novo) criando uma entrada no histórico; fechar volta no histórico
function abrirPost(id, pre) { ED = id; PRE = pre || null; history.pushState(null, '', endereco()); rerender(); scrollTo(0, 0); }
function fecharPost() { if (X.sairOk && !X.sairOk()) return; const h = location.hash; ED = null; PRE = null; if (/\/(post|nova)/.test(h)) history.back(); else rerender(); scrollTo(0, 0); }
// tarefas da pessoa no marketing, para o sino: gravar, ajustes, editar, criar, postar (e aprovar, para a coordenação)
export function minhasTarefas(eu, coord) {
  if (!LISTA) return [];
  const T = [], ja = new Set();
  const add = (p, oQue, quando) => { if (ja.has(p.id)) return; ja.add(p.id); T.push({ id: p.id, titulo: p.titulo, desc: oQue + (quando ? (/até$/.test(oQue) ? ' ' : ' · ') + dm(quando) : ''), atrasado: !!(quando && quando < hoje()) }); };
  // cada pessoa vê o que está com ela na etapa atual (aprovação fica com os sócios, nos avisos deles)
  LISTA.filter(p => etapa(p) === 'gravacao' && equipeG(p).includes(eu)).forEach(p => add(p, 'Gravar até', p.gravacao_data || p.data_prevista));
  LISTA.filter(p => p.ajuste && ['producao', 'edicao'].includes(etapa(p)) && donos(p).includes(eu)).forEach(p => add(p, 'Ajuste pedido', p.data_prevista));
  LISTA.filter(p => etapa(p) === 'edicao' && donos(p).includes(eu)).forEach(p => add(p, 'Editar', p.data_prevista));
  LISTA.filter(p => etapa(p) === 'producao' && p.responsavel_id === eu).forEach(p => add(p, ehVideo(p) ? 'Fazer o roteiro' : 'Criar a arte', p.data_prevista));
  LISTA.filter(p => etapa(p) === 'agendado' && donos(p).includes(eu)).forEach(p => add(p, 'Postar', p.data_prevista));
  return T;
}
// abre um post direto (vindo do sino)
export function editar(id) { ED = String(id); PRE = null; ED_EST = null; CONF = null; }
export function postar(id) { ED = String(id); PRE = { status: 'publicado' }; ED_EST = null; CONF = null; }
export function abrir(v) { VIEW = v; ED = null; ED_EST = null; PRE = null; CONF = null; }

const fmtN = (p) => (FMT[p.formato] || FMT.feed)[0] + (p.formato === 'reels' && p.reels_teste ? ' teste' : '');

/* ---------- falas do roteiro (para quem grava) ----------
   O roteiro vem do Notion e fica na Descrição do card (obs). Aqui só se lê: nada é gravado no banco.
   Formato esperado, cena por cena:
     CENA 1 (0 a 3s), descrição da cena
     Texto na tela: ...            (fica de fora)
     Fala: "texto"   ou   Narração: "texto"   ou   Matheus: "texto"   ou   Fala (Isadora): "texto"
   Quem fala, quando a linha diz só "Fala:", vem do cabeçalho "Quem fala: Matheus".
   Qualquer coisa que não dê para ler com segurança (aspas sem fechar, fala sem dono, roteiro sem cenas)
   devolve ok:false, e a tela mostra o aviso com o roteiro completo. Nunca sai fala pela metade. */
const ehNotion = (s) => /https?:\/\/(?:[\w-]+\.)*notion\.(?:so|site|com)\//i.test(String(s || ''));
export const temRoteiroNotion = (p) => !!p && ehVideo(p) && !!String(p.obs || '').trim() && (ehNotion(p.link_referencia) || /roteiro no notion\s*:\s*https?:\/\/\S*notion\./i.test(p.instrucoes_post || ''));
// tem roteiro quem veio do Notion ou tem as falas escritas no formato do app (CENA 1, Matheus: "fala"). Guarda a resposta por post
const ROT_OK = new WeakMap();
const temRoteiro = (p) => { if (!ROT_OK.has(p)) ROT_OK.set(p, temRoteiroNotion(p) || lerFalas(p.obs).ok); return ROT_OK.get(p); };
const MODELO_ROTEIRO = 'Quem fala: Matheus\n\nCENA 1, olhando para a câmera\nTexto na tela: \nMatheus: ""\n\nCENA 2\nMatheus: ""\n\nCENA 3, fechamento\nMatheus: ""\n\nIDEIA\n';
const ABRE = '"“', FECHA = '"”';
const nomeFala = (s) => {
  s = String(s || '').replace(/\(.*?\)/g, '').trim();
  if (/^narra[çc][aã]o\b/i.test(s)) return 'Narração';
  return /^[A-Za-zÀ-ÿ]{2,20}$/.test(s) ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : null;
};
export function lerFalas(txt) {
  // título com # (cópia direta do Notion) vira título em maiúsculas, para encerrar as cenas como LEGENDA encerra
  const L = String(txt || '').replace(/\r\n?/g, '\n').split('\n').map(l => { l = l.replace(/\*\*|__/g, '').trim(); return /^#+\s/.test(l) ? l.replace(/^#+\s*/, '').replace(/:/g, '').toUpperCase() : l; });
  const ruim = { ok: false, falas: [], pessoas: [] };
  const cab = L.find(l => /^quem fala\s*:/i.test(l));
  const doCab = cab ? [...new Set(cab.replace(/^quem fala\s*:/i, '').split('|')[0].split(/,|\s+e\s+/i).map(nomeFala).filter(Boolean))] : [];
  const rotulo = /^(fala|narra[çc][aã]o|[A-Za-zÀ-ÿ]{2,20})(?:\s*\(([^)]*)\))?\s*:\s*(.*)$/i;
  const titulo = (l) => !!l && !/:/.test(l) && /[A-ZÀ-Ý]{3}/.test(l) && l === l.toUpperCase() && !/^cena\s+\d/i.test(l);
  const falas = []; let cena = null, viuCena = false, i = 0;
  while (i < L.length) {
    const l = L[i];
    const c = l.match(/^cena\s+(\d+)\b/i);
    if (c) { cena = +c[1]; viuCena = true; i++; continue; }
    if (titulo(l)) { cena = null; i++; continue; } // LEGENDA, SUGESTÕES...: acabaram as cenas
    if (cena === null) { i++; continue; }
    const m = l.match(rotulo);
    let quem = null;
    if (m) {
      const r = m[1].toLowerCase();
      if (r === 'fala') quem = m[2] ? nomeFala(m[2]) : (doCab.length === 1 ? doCab[0] : null);
      else if (/^narra/.test(r)) quem = 'Narração';
      else if (doCab.includes(nomeFala(m[1])) || ['Matheus', 'Isadora'].includes(nomeFala(m[1]))) quem = nomeFala(m[1]);
      else { i++; continue; } // "Texto:", "Obs:" e parecidos não são fala
      if (!quem) return ruim; // fala sem dono
      let v = m[3].trim(), texto = null;
      if (!v) return ruim;
      if (ABRE.includes(v[0])) {
        let resto = v.slice(1), partes = [];
        // procura a aspa que fecha, na mesma linha ou nas seguintes (sem pular linha em branco nem outra cena)
        for (;;) {
          const k = Math.max(...[...FECHA].map(q => resto.lastIndexOf(q)));
          if (k >= 0) {
            const depois = resto.slice(k + 1).trim();
            if (depois && !/^\(.*\)$/.test(depois)) return ruim;
            partes.push(resto.slice(0, k)); break;
          }
          partes.push(resto); i++;
          const prox = L[i];
          if (prox === undefined || !prox || /^cena\s+\d/i.test(prox) || rotulo.test(prox) || titulo(prox)) return ruim; // aspas sem fechar
          resto = prox;
        }
        texto = partes.join('\n').trim();
      } else {
        // fala sem aspas: vale a linha inteira; se a linha seguinte parecer continuação, não dá para saber onde acaba
        texto = v;
        const prox = L[i + 1];
        if (prox && !/^cena\s+\d/i.test(prox) && !rotulo.test(prox) && !titulo(prox) && !/^\(.*\)$/.test(prox)) return ruim;
      }
      if (!texto) return ruim;
      falas.push({ cena, quem, texto });
      i++; continue;
    }
    // "(Versão curta, se ...: "texto")": alternativa da fala de cima
    const alt = l.match(/^\((.*?):\s*["“](.+)["”]\s*\)$/);
    if (alt && falas.length && falas[falas.length - 1].cena === cena) {
      const ult = falas[falas.length - 1];
      if (!ult.alt) ult.alt = { rotulo: alt[1].split(',')[0].trim() || 'Outra versão', texto: alt[2].trim() };
    }
    i++;
  }
  if (!viuCena || !falas.length) return ruim;
  return { ok: true, falas, pessoas: [...new Set(falas.map(f => f.quem))] };
}
// post com data que passou e não foi publicado, inclusive o que ficou em Planejado (antes sumia sem aviso)
const atrasado = (p) => p.status !== 'publicado' && p.data_prevista && p.data_prevista < hoje();
const cfg = () => EST.find(e => e.chave === 'config');
const exigir = () => !(cfg() && cfg().valores && cfg().valores.aprovacao === false);
const meta = (k) => (EST.find(e => e.chave === 'meta-' + k) || {}).valores || {};
const pilares = () => EST.filter(e => e.tipo === 'pilar');
const campanhas = () => EST.filter(e => e.tipo === 'campanha');
const est = (id) => EST.find(e => e.id === id);
const nomeT = (id) => (TIME.find(t => t.user_id === id) || {}).nome || '';
const primeiro = (n) => String(n || '').split(' ')[0];
const corP = (p) => contaCor(p);
const pubNoMes = (k) => LISTA.filter(p => p.status === 'publicado' && mesK(p.publicado_em) === k);

/* ---------- estilos próprios da aba ---------- */
function estilos() {
  if (document.getElementById('mkCss')) return;
  const s = document.createElement('style'); s.id = 'mkCss';
  s.textContent = `
.mk-lin{display:flex;align-items:center;gap:10px;width:100%;background:var(--branco);border:0;border-top:1px solid var(--linha);padding:11px 12px;text-align:left;cursor:pointer;font-size:14px}
.mk-lista{background:var(--branco);border:1px solid var(--linha)}.mk-lista .mk-lin:first-child{border-top:0}
.mk-lin i{flex:0 0 8px;height:8px;border-radius:50%}
.mk-lin .t{flex:1;min-width:0}.mk-lin small{display:block;font-size:14px;color:var(--tinta-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mk-lin .tag{margin-top:0;white-space:nowrap}
.mk-aprov{background:var(--branco);border:1px solid var(--linha);border-left:3px solid var(--alerta);padding:14px;margin-top:8px}
.mk-aprov .nome{font-family:'Cormorant Garamond',serif;font-size:22px;color:var(--verde);line-height:1.15}
.mk-aprov .leg{font-size:14px;color:var(--tinta-2);margin-top:8px;white-space:pre-wrap;max-height:7.5em;overflow:hidden}
.mk-links{display:flex;gap:12px;flex-wrap:wrap;margin-top:8px;font-size:14px}.mk-links a{color:var(--dourado)}
.mk-btns{display:flex;gap:8px;margin-top:12px}.mk-btns>*{flex:1}
.mk-barra{display:grid;grid-template-columns:110px 1fr 28px;gap:8px;align-items:center;padding:6px 0;font-size:14px}
.mk-barra .t{height:8px;background:var(--creme-2)}.mk-barra .t i{display:block;height:100%}
.mk-barra .q{text-align:right;color:var(--tinta-2)}
.mk-cm{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));border-left:1px solid var(--linha);border-top:1px solid var(--linha);margin:10px -10px 0;background:var(--branco)}
.mk-cm .h{font-size:14px;letter-spacing:.1em;text-transform:uppercase;color:var(--tinta-2);text-align:center;padding:6px 0;border-right:1px solid var(--linha);border-bottom:1px solid var(--linha);background:var(--creme-2)}
.mk-cm .d{min-height:86px;border-right:1px solid var(--linha);border-bottom:1px solid var(--linha);padding:3px 2px 4px;display:flex;flex-direction:column;gap:2px;cursor:pointer;min-width:0}
.mk-cm .d.fora{background:var(--creme-2);cursor:default}.mk-cm .d.hj .n{background:var(--dourado);color:#fff;border-radius:9px;padding:0 5px}
.mk-cm .d.sel{outline:2px solid var(--verde);outline-offset:-2px}
.mk-cm .n{align-self:flex-end;font-size:14px;color:var(--tinta-2);line-height:16px;margin:0 2px 1px}
.mk-chip{display:block;width:100%;border:0;border-radius:3px;padding:2px 4px;font-size:14px;line-height:1.3;text-align:left;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer;font-weight:500}
.mk-chip.planejado{background:var(--branco)!important;color:var(--c);border:1px dashed var(--c);padding:1px 3px}.mk-chip.atrasado{box-shadow:inset 4px 0 0 #b5533c;padding-left:8px}
.mk-mais{font-size:14px;color:var(--tinta-3);padding-left:3px}
/* arrastar post para outro dia no calendário */
[data-arr]{-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}
.mk-cm .d.alvo{background:rgba(168,139,74,.18);outline:2px dashed var(--dourado);outline-offset:-2px}
.mk-arr-origem{opacity:.35}
.mk-arr-fantasma{position:fixed;left:0;top:0;z-index:60;pointer-events:none;will-change:transform;max-width:200px;padding:6px 10px;border-radius:4px;color:#fff;font-size:14px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-shadow:0 8px 20px rgba(0,0,0,.25)}
body.mk-arrastando{cursor:grabbing;-webkit-user-select:none;user-select:none}
body.mk-arrastando *{cursor:grabbing!important}
[data-arr]{touch-action:manipulation}
@media (hover:hover){.mk-chip[data-arr]{cursor:grab}}
.mk-leg{display:flex;gap:12px;flex-wrap:wrap;font-size:14px;color:var(--tinta-2);margin-top:8px}.mk-leg i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:4px;vertical-align:-1px}
@media (max-width:699px){.mk-chip{white-space:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;font-size:14px;padding:2px 3px;word-break:break-word;hyphens:auto}.mk-chip .f{display:none}}
@media (min-width:700px){.mk-cm{margin:10px 0 0}.mk-cm .d{min-height:110px;padding:4px}.mk-chip{font-size:14px;padding:3px 6px}}
.mk-dots{display:flex;gap:2px;flex-wrap:wrap;justify-content:center;max-width:90%}.mk-dots i{width:6px;height:6px;border-radius:50%}
.mk-fmts{display:flex;gap:6px;flex-wrap:wrap}
.mk-fmts label{cursor:pointer;position:relative}.mk-fmts input{position:absolute;opacity:0;pointer-events:none} /* o campo escondido fica dentro do chip: sem isso ele saía da tela e a página ficava mais larga que o celular */
.mk-fmts span{display:inline-block;padding:9px 14px;border:1px solid var(--linha);background:var(--branco);font-size:14px;border-radius:20px;color:var(--tinta-2)}
.mk-fmts input:checked+span{background:var(--c);border-color:var(--c);color:#fff}
.mk-cores{display:flex;gap:8px;flex-wrap:wrap;margin-top:6px}.mk-cores label{cursor:pointer}.mk-cores input{position:absolute;opacity:0}
.mk-cores span{display:block;width:32px;height:32px;border-radius:50%;background:var(--c);border:3px solid var(--branco);box-shadow:0 0 0 1px var(--linha)}
.mk-cores input:checked+span{box-shadow:0 0 0 2px var(--tinta)}
.mk-ajuste{background:rgba(160,86,31,.08);border-left:3px solid var(--alerta);padding:10px 12px;font-size:14px;margin-top:10px;white-space:pre-wrap}
.mk-pilares{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.mk-pilar{background:var(--c);color:#fff;border:0;padding:14px;text-align:left;cursor:pointer;min-height:92px;display:flex;flex-direction:column;justify-content:space-between}
.mk-pilar b{font-family:'Cormorant Garamond',serif;font-size:22px;font-weight:500;line-height:1.1}.mk-pilar small{font-size:14px;opacity:.85}
.mk-doc{background:var(--branco);border:1px solid var(--linha);padding:14px;margin-top:8px}
.mk-doc h3{font-size:14px;letter-spacing:.12em;text-transform:uppercase;color:var(--dourado);font-weight:600;display:flex;justify-content:space-between;align-items:center}
.mk-doc h3 button{background:none;border:0;color:var(--tinta-2);font-size:14px;letter-spacing:.04em;text-transform:none;cursor:pointer;padding:8px 0 8px 12px;margin:-8px 0}
.mk-doc p{font-size:14px;white-space:pre-wrap;margin-top:8px}.mk-doc p.v{color:var(--tinta-3)}
/* Meu e Equipe */
.mk-duas{display:grid;grid-template-columns:1fr 1fr;border:1px solid var(--linha);border-radius:12px;overflow:hidden;margin-top:14px;background:var(--branco)}
.mk-duas button{background:none;border:0;min-height:48px;font:inherit;font-size:16px;color:var(--tinta-2);cursor:pointer}
.mk-duas button.on{background:#193826;color:#EBE0C4;font-weight:600}
.mk-duas small{display:inline-block;margin-left:8px;min-width:24px;padding:1px 7px;border-radius:999px;background:var(--alerta);color:#fff;font-size:14px}
.mk-agora,.mk-ok{background:var(--branco);border:1px solid var(--linha);border-radius:12px;padding:18px 16px 10px;margin-top:16px}
.mk-ok{padding-bottom:16px;margin-top:8px}
.mk-agora h2,.mk-ok h2{font-family:'Cormorant Garamond',serif;font-size:28px;font-weight:500;line-height:1.12;letter-spacing:0;text-transform:none;color:var(--verde);margin:6px 0 8px;text-wrap:balance}
.mk-ok h2{font-size:22px}.mk-ok .leg{font-size:16px;line-height:1.45;color:var(--tinta);white-space:pre-wrap;max-height:8.7em;overflow:auto;margin-top:8px}
.mk-arte{display:block;width:100%;border-radius:12px;margin:8px 0;background:var(--creme-2)}
.mk-qd{font-size:16px;font-weight:600;color:var(--dourado)}.mk-qd.atr,.atr{color:var(--alerta)!important}
.mk-tp1{font-size:14px;color:var(--tinta-2)}.mk-bc{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:7px}
.mk-dep{display:block;width:100%;min-height:44px;margin-top:6px;background:none;border:0;font:inherit;font-size:16px;color:var(--tinta-2);cursor:pointer}
.mk-its{background:var(--branco);border:1px solid var(--linha);border-radius:12px;overflow:hidden}
.mk-it{display:flex;align-items:center;width:100%;min-height:64px;padding:10px 14px;background:none;border:0;border-top:1px solid var(--linha);text-align:left;font:inherit;cursor:pointer;gap:4px}
.mk-it:first-child{border-top:0}.mk-it>span{flex:1;min-width:0}.mk-it .mk-bc{flex:0 0 9px}
.mk-it b{display:block;font-size:16px;font-weight:500;line-height:1.3;color:var(--tinta)}.mk-it small{display:block;font-size:14px;color:var(--tinta-2);margin-top:2px}
.mk-it em{font-style:normal;font-size:14px;color:var(--tinta-2);margin-left:8px;white-space:nowrap}
.mk-mais2{display:block;width:100%;min-height:48px;background:none;border:0;border-top:1px solid var(--linha);font:inherit;font-size:16px;color:var(--dourado);cursor:pointer}
.mk-nada{font-size:18px;color:var(--tinta-2);text-align:center;padding:48px 0 32px}
.mk-desf{display:flex;justify-content:space-between;align-items:center;gap:10px;background:var(--creme-2);border-radius:12px;padding:4px 6px 4px 14px;margin-top:14px;font-size:14px}
.mk-desf button{background:none;border:0;min-height:44px;padding:0 10px;font:inherit;font-size:16px;font-weight:600;color:var(--verde);cursor:pointer}
.mk-k2{display:flex;justify-content:space-between;gap:8px;font-size:14px;color:var(--tinta-2);margin-top:6px}
.mk-selo{display:inline-block;margin-top:8px;padding:2px 10px;border-radius:999px;background:rgba(160,86,31,.1);color:var(--alerta);font-size:14px;font-weight:600}
.mk-kc .mk-kac button{text-transform:none;letter-spacing:0;font-size:16px;min-height:44px}
@media (min-width:900px){.mk-agora,.mk-ok,.mk-its,.mk-duas,.mk-ideia1{max-width:720px}}
/* Estúdio: visão da equipe de marketing */
.mk-hero{background:var(--verde);color:var(--creme);margin:-18px -16px 0;padding:22px 16px 18px}
.mk-hero .ola{font-family:'Cormorant Garamond',serif;font-size:28px;line-height:1.1}.mk-hero .ola em{color:var(--dourado-claro)}
.mk-hero .s{font-size:14px;letter-spacing:.12em;text-transform:uppercase;color:var(--dourado-claro);margin-bottom:6px}
.mk-aneis{display:flex;gap:18px;margin-top:16px;align-items:center}
.mk-anel{display:flex;align-items:center;gap:10px}.mk-anel svg{width:64px;height:64px;transform:rotate(-90deg)}
.mk-anel .n{font-family:'Cormorant Garamond',serif;font-size:28px;line-height:1}.mk-anel small{display:block;font-size:14px;letter-spacing:.08em;color:rgba(249,246,241,.7)}
.mk-semana{display:grid;grid-template-columns:repeat(7,1fr);gap:4px;margin-top:18px}
.mk-semana button{background:rgba(249,246,241,.07);border:1px solid rgba(249,246,241,.12);color:var(--creme);padding:8px 0 7px;cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:3px}
.mk-semana .d{font-size:14px;letter-spacing:.1em;text-transform:uppercase;opacity:.7}.mk-semana .n{font-family:'Cormorant Garamond',serif;font-size:22px;line-height:1}
.mk-semana button.hj{border-color:var(--dourado-claro)}.mk-semana button.sel{background:var(--creme);color:var(--verde)}
.mk-semana .mk-dots{min-height:6px}.mk-semana .mk-dots i{background:var(--c)}.mk-semana .mk-dots i.pl{background:transparent;box-shadow:inset 0 0 0 1.5px var(--c)}
.mk-vcard.pl{border-left-style:dashed}.mk-vcard.pl .st:first-of-type{color:var(--dourado)}
.mk-vcard{background:var(--branco);border:1px solid var(--linha);border-left:5px solid var(--c);margin-top:8px}
.mk-vcard>button{display:block;width:100%;background:none;border:0;text-align:left;padding:13px 14px 10px;cursor:pointer}
.mk-vcard .pill{display:inline-block;font-size:14px;letter-spacing:.12em;text-transform:uppercase;padding:3px 9px;border-radius:12px;background:var(--c);color:#fff;font-weight:500}
.mk-vcard .st{display:inline-block;font-size:14px;letter-spacing:.12em;text-transform:uppercase;color:var(--tinta-2);margin-left:6px}
.mk-vcard b{display:block;font-family:'Cormorant Garamond',serif;font-size:22px;font-weight:500;color:var(--verde);line-height:1.15;margin-top:7px}
.mk-vcard small{display:block;font-size:14px;color:var(--tinta-3);margin-top:3px}
.mk-vcard .ac{display:flex;border-top:1px solid var(--linha)}
.mk-vcard .ac button{flex:1;background:none;border:0;padding:11px;font-size:14px;letter-spacing:.12em;text-transform:uppercase;color:var(--verde);font-weight:600;cursor:pointer}
.mk-vcard .ac span{flex:1;padding:11px;font-size:14px;color:var(--tinta-3);text-align:center}
.mk-dia{font-size:14px;letter-spacing:.12em;text-transform:uppercase;color:var(--dourado);font-weight:600;margin:20px 0 2px}
.mk-ideias{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px}
.mk-ideia{background:#f4ead2;border:0;padding:12px 12px 10px;text-align:left;cursor:pointer;min-height:110px;display:flex;flex-direction:column;justify-content:space-between;box-shadow:0 1px 0 rgba(0,0,0,.06);transform:rotate(var(--r))}
.mk-ideia b{font-size:16px;font-weight:500;color:var(--tinta);line-height:1.3}
.mk-ideia small{font-size:14px;letter-spacing:.1em;text-transform:uppercase;color:var(--c);font-weight:600}
.mk-kc{padding:0}.mk-kb{display:block;width:100%;background:none;border:0;text-align:left;padding:10px 10px 8px;cursor:pointer;color:var(--tinta)}
.mk-kt{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.mk-kt .pill{font-size:14px;letter-spacing:.12em;text-transform:uppercase;padding:2px 8px;border-radius:10px;color:#fff}
.mk-kt .st{font-size:14px;letter-spacing:.1em;text-transform:uppercase;color:var(--tinta-2)}
.mk-kb b{display:block;font-family:'Cormorant Garamond',serif;font-size:18px;font-weight:500;color:var(--verde);line-height:1.15;margin-top:6px}
.mk-kb small{display:block;font-size:14px;color:var(--tinta-2);margin-top:3px}
.mk-desc{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:14px;color:var(--tinta-2);margin-top:6px}
.mk-kac{display:flex;justify-content:space-between;align-items:center;border-top:1px solid var(--linha);padding:7px 10px;font-size:14px}
.mk-kac a{color:var(--dourado)}.mk-kl{display:flex;gap:12px}.mk-conta{display:block;font-size:14px;letter-spacing:.12em;text-transform:uppercase;color:var(--dourado);font-weight:600;margin-top:7px}.mk-kac span{color:var(--tinta-2)}
.mk-kac button{background:none;border:0;font-size:14px;letter-spacing:.12em;text-transform:uppercase;color:var(--verde);font-weight:600;cursor:pointer;padding:10px 0 10px 12px;margin:-8px 0}
.mk-salvar{position:sticky;z-index:5;margin:16px -16px 0;padding:8px 16px;background:var(--branco);border-top:1px solid var(--linha);box-shadow:0 -6px 14px rgba(0,0,0,.05)}
.mk-salvar .zap.grande{padding:12px}
.mk-erro{font-size:14px;color:var(--alerta);margin:6px 0 10px;font-weight:500;line-height:1.4}.mk-campo-erro{border-color:var(--alerta)!important;box-shadow:0 0 0 1px var(--alerta)}
.mk-qual{font-size:14px;color:var(--tinta-2);background:var(--creme-2);padding:8px 10px;margin-bottom:10px}.mk-qual b{color:var(--verde);font-weight:500}
.mk-tf{background:var(--branco);border:1px solid var(--linha);border-left:5px solid var(--c);margin-top:8px;padding:12px 12px 6px}
.mk-tf.falta{background:rgba(160,86,31,.05)}
.mk-tf>button{display:block;width:100%;background:none;border:0;text-align:left;padding:0;cursor:pointer}
.mk-tf b{display:block;font-family:'Cormorant Garamond',serif;font-size:22px;font-weight:500;color:var(--verde);line-height:1.15}
.mk-tf small{display:block;font-size:14px;color:var(--tinta-3);margin-top:2px}
.mk-tf .lin{display:grid;grid-template-columns:96px 1fr;gap:8px;align-items:center;padding:7px 0;border-top:1px solid var(--linha);margin-top:8px}
.mk-tf .lin+.lin{margin-top:0}
.mk-tf .lin>span{font-size:14px;letter-spacing:.1em;text-transform:uppercase;color:var(--tinta-2)}
.mk-tf .lin>span.f{color:var(--alerta);font-weight:600}
.mk-tf select,.mk-tf input[type=date]{width:100%;min-width:0;padding:9px 8px;border:1px solid var(--linha);background:var(--branco);font:inherit;font-size:16px;color:var(--tinta)}
.mk-tf .mk-fmts span{padding:7px 11px;font-size:14px}
.mk-msg{font-size:14px;line-height:1.35;margin-bottom:6px;color:var(--tinta-2)}.mk-msg.aguarda{color:var(--dourado)}.mk-msg.erro{color:var(--alerta);font-weight:500}
.mk-rasc{background:rgba(168,139,74,.1);border-left:3px solid var(--dourado);padding:10px 12px;font-size:14px;margin-top:10px;display:flex;gap:10px;align-items:center;justify-content:space-between}
.mk-rasc button{flex:0 0 auto;background:none;border:1px solid var(--linha);padding:7px 10px;font-size:14px;letter-spacing:.1em;text-transform:uppercase;color:var(--tinta-2);cursor:pointer}
.mk-rapida{display:flex;gap:8px;margin-top:12px}.mk-rapida input{flex:1;min-width:0;padding:12px;border:1px solid var(--linha);font-size:16px;background:var(--branco)}
.mk-dono{display:block;font-size:14px;letter-spacing:.12em;text-transform:uppercase;color:var(--verde);font-weight:700;margin-top:7px}.mk-dono.falta{color:var(--alerta)}
.mk-kac>span:last-child:not(.mk-kl){font-size:14px;color:var(--tinta-3)}
.mk-pas .fl{display:block;margin-top:12px}.mk-pas .fl>span{display:block;font-size:14px;letter-spacing:.12em;text-transform:uppercase;color:var(--tinta-2);margin-bottom:6px}
.mk-pas select,.mk-pas input[type=date],.mk-pas input[type=time]{width:100%;padding:11px 10px;border:1px solid var(--linha);background:var(--branco);font:inherit;font-size:16px;color:var(--tinta)}
.mk-pas .mk-btns{margin-top:16px}
/* falas do roteiro, no topo do card de vídeo */
.mk-falas{background:var(--branco);border:1px solid var(--linha);border-radius:12px;padding:4px 16px 16px;margin-top:14px}
.mk-falas .secao{margin:12px 0 10px}
.mk-falas .secao button{font-size:16px;letter-spacing:.01em;color:var(--dourado);font-weight:500;min-height:44px}
.mk-fl{list-style:none;margin:12px 0 0;padding:0}
.mk-f{border-top:1px solid var(--linha);padding:6px 0 16px;transition:opacity .2s}
.mk-f.esm{opacity:.35}
.mk-ft{display:flex;justify-content:space-between;align-items:center;min-height:44px}
.mk-ft span{font-size:14px;color:var(--tinta-3)}
.mk-ft button{background:none;border:1px solid var(--linha);border-radius:999px;padding:0 16px;min-height:44px;font-size:14px;color:var(--tinta-2);cursor:pointer}
.mk-f b{display:block;font-size:16px;font-weight:600;color:var(--verde)}
.mk-f p{font-size:22px;line-height:1.4;color:var(--tinta);margin-top:4px;white-space:pre-line;overflow-wrap:anywhere}
.mk-f p.alt{font-size:18px;color:var(--tinta-2);border-left:3px solid var(--dourado-claro);padding-left:12px;margin-top:12px}
.mk-f p.alt small{display:block;font-size:14px;color:var(--dourado)}
.mk-col{background:rgba(168,139,74,.16);color:var(--dourado);border-radius:4px;padding:0 3px}
.mk-faviso{background:rgba(160,86,31,.08);border-left:3px solid var(--alerta);border-radius:0 12px 12px 0;padding:10px 12px;font-size:16px;margin-top:4px}
.mk-frot{white-space:pre-wrap;font-size:16px;line-height:1.5;margin-top:12px;overflow-wrap:anywhere}
#mkTp{width:100%;margin-top:12px}
/* teleprompter em tela cheia */
.mk-tp{position:fixed;inset:0;z-index:1000;background:#193826;color:#EBE0C4;display:flex;flex-direction:column;font-family:'Jost',-apple-system,'Segoe UI',sans-serif}
.mk-tp button{font:inherit;font-size:16px;color:#EBE0C4;background:rgba(235,224,196,.08);border:1px solid rgba(235,224,196,.28);border-radius:12px;min-height:44px;min-width:44px;padding:0 14px;cursor:pointer;touch-action:manipulation}
.mk-tp button:focus-visible,.mk-tp-rolo:focus-visible{outline:2px solid #B49755;outline-offset:2px}
.mk-tp-topo{display:flex;align-items:center;gap:8px 12px;flex-wrap:wrap;padding:calc(8px + env(safe-area-inset-top)) calc(12px + env(safe-area-inset-right)) 8px calc(12px + env(safe-area-inset-left));border-bottom:1px solid rgba(168,139,74,.35)}
.mk-tp .sair{background:#B49755;border-color:#B49755;color:#193826;font-weight:600;padding:0 20px}
.mk-tp-aj{margin-left:auto;display:flex;gap:8px 14px;flex-wrap:wrap;justify-content:flex-end}
.mk-tp-aj .g{display:flex;align-items:center;gap:6px}
.mk-tp-aj span{font-size:14px;color:rgba(235,224,196,.75);margin-right:2px;white-space:nowrap}
.mk-tp .a1{font-size:14px}.mk-tp .a2{font-size:22px}
.mk-tp-meio{flex:1;min-height:0;position:relative;display:flex}
.mk-tp-rolo{flex:1;overflow-y:auto;overscroll-behavior:contain;position:relative;padding:0 max(20px,6vw);cursor:pointer;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent;scrollbar-width:none}
.mk-tp-rolo::-webkit-scrollbar{display:none}
.mk-tp-rolo section{max-width:920px;margin:0 auto 1.2em}
.mk-tp-rolo .q{font-size:16px;color:#B49755;letter-spacing:.03em;margin-bottom:.15em}
.mk-tp-rolo p{font-size:var(--tpf,36px);line-height:1.35;white-space:pre-line;overflow-wrap:anywhere}
.mk-tp-rolo p.alt{font-size:calc(var(--tpf,36px) * .75);color:rgba(235,224,196,.8);border-left:3px solid #A88B4A;padding-left:.5em;margin-top:.4em}
.mk-tp-rolo p.alt small{display:block;font-size:16px;color:#B49755}
.mk-tp-rolo mark{background:rgba(180,151,85,.22);color:#B49755;border-radius:6px;padding:0 .12em}
.mk-tp-rolo .esp.f{display:flex;justify-content:center;padding-top:1.5em}
.mk-tp-rolo .esp.f span{font-size:16px;color:rgba(235,224,196,.55)}
.mk-tp-guia{position:absolute;left:0;right:0;top:30%;border-top:2px solid rgba(168,139,74,.55);pointer-events:none}
.mk-tp-guia:before{content:'';position:absolute;left:6px;top:-7px;border:6px solid transparent;border-left:9px solid #A88B4A}
.mk-tp-pe{display:flex;align-items:center;gap:8px;padding:8px calc(12px + env(safe-area-inset-right)) calc(8px + env(safe-area-inset-bottom)) calc(12px + env(safe-area-inset-left));border-top:1px solid rgba(168,139,74,.35)}
.mk-tp-pe .st{flex:1;text-align:center;font-size:16px;color:rgba(235,224,196,.85);line-height:1.3}
@media (prefers-reduced-motion:reduce){.mk-f{transition:none}}
`;
  document.head.appendChild(s);
}

/* ---------- tela ---------- */
export function tela(P, ctx) {
  X = ctx; estilos();
  const { esc } = X;
  if (ERRO || !LISTA) {
    P.innerHTML = `<h1 class="titulo">Marketing</h1>${X.tec('<div class="config" style="margin-top:12px">O marketing ainda não foi ativado no Supabase. Rode o marketing.sql do guia.</div>')}${X.so ? sairBtn() : ''}`;
    return;
  }
  // a Estratégia sai das abas (é consultada de vez em quando) e abre por uma linha no fim do Painel e da Semana
  // duas abas: Meu (só o que depende da pessoa) e Equipe (tudo o que já existia)
  const abas = X.COORD ? ['producao', 'calendario', 'ideias', 'painel'] : ['producao', 'calendario', 'ideias', 'semana'];
  const vistas = ['meu', ...abas, 'estrategia', ...(X.DELEGA ? ['tarefas'] : [])];
  if (!vistas.includes(VIEW)) VIEW = vistas[0];
  if (!MES) MES = mesK(hoje());
  if (ED) { if (location.hash !== endereco()) history.replaceState(null, '', endereco()); return formPost(P); }
  if (ED_EST) return formEst(P);
  const nomes = { painel: 'Números', calendario: 'Calendário', producao: 'Kanban', estrategia: 'Estratégia', semana: 'Semana', ideias: 'Ideias', tarefas: 'Tarefas' };
  const nAtr = LISTA.filter(atrasado).length, meu = VIEW === 'meu';
  const duas = `<div class="mk-duas"><button data-v="meu" class="${meu ? 'on' : ''}">Meu</button><button data-v="${meu ? abas[0] : VIEW}" class="${meu ? '' : 'on'}">Equipe${nAtr ? `<small aria-label="${nAtr} atrasados na equipe">${nAtr}</small>` : ''}</button></div>`;
  const seg = duas + (meu ? '' : `<div class="seg" id="mkSeg" style="margin-top:12px">${abas.map(v => `<button data-v="${v}" class="${VIEW === v ? 'on' : ''}">${nomes[v]}</button>`).join('')}</div>`);
  let html = '';
  const linhaEst = '<div class="ac-lista" style="margin-top:16px"><button type="button" class="ac-pes" data-mkv="estrategia"><span><b>Estratégia</b><small>Pilares, tom de voz, público e metas do marketing</small></span><i>›</i></button></div>';
  if (VIEW === 'meu') html = vMeu();
  if (VIEW === 'painel') html = vPainel() + linhaEst;
  if (VIEW === 'calendario') html = vCalendario();
  if (VIEW === 'producao') html = vProducao();
  if (VIEW === 'estrategia') html = `<button class="voltar" data-mkv="${abas[0]}">‹ ${nomes[abas[0]]}</button>` + vEstrategia();
  if (VIEW === 'semana') html = vSemana() + linhaEst;
  if (VIEW === 'ideias') html = vIdeias();
  if (VIEW === 'tarefas') html = vTarefas();
  const topo = `${X.COORD && !X.so ? '<button class="voltar" id="mkVoltar">‹ Mais</button>' : ''}<h1 class="titulo" style="margin-top:6px">Marketing</h1>${seg}`;
  P.innerHTML = topo + html + (X.so ? sairBtn() : '');
  if (location.hash !== endereco()) history.replaceState(null, '', endereco());
  ligar(P);
  P.querySelectorAll('[data-mkv]').forEach(b => b.onclick = () => { VIEW = b.dataset.mkv; rerender(); scrollTo(0, 0); });
}
const sairBtn = () => '<button class="sec" data-sair style="width:100%;margin-top:28px">Sair do app</button>';
const rerender = () => { const P = document.getElementById('pagina'); if (P && X.aba() === 'marketing') tela(P, X); if (X.sino) X.sino(); };

/* ---------- Meu: só o que depende da pessoa agora ---------- */
let VER_MAIS = false, ULT = null;
const VERBO = (p) => ({ producao: ehVideo(p) ? 'Escrever o roteiro' : 'Criar a arte', gravacao: 'Gravar', edicao: 'Editar', agendado: 'Postar' })[etapa(p)] || '';
const atrasoTxt = (p) => { const d = prazoMeu(p); if (!d) return 'sem prazo'; const n = diasEntre(d, hoje()); return n > 1 ? `${n} dias de atraso` : n === 1 ? 'atrasado desde ontem' : n === 0 ? 'para hoje' : n === -1 ? 'para amanhã' : 'até ' + dm(d); };
const soVoz = (p) => /quem fala\s*:\s*narra/i.test(p.obs || '');
function papel(p) {
  if (etapa(p) !== 'gravacao') return faltaRoteiro(p) ? 'Falta o roteiro' : '';
  const outros = equipeG(p).filter(u => u !== X.meuId).map(u => primeiro(nomeT(u))).filter(Boolean).join(' e ');
  return (soVoz(p) ? 'Só sua voz' : 'Você na câmera') + (outros ? ', com ' + outros : '');
}
const bolaConta = (p) => `<i class="mk-bc" style="background:${contaCor(p)}"></i>${contaN(p)}`;
// miniatura só quando o link é de um arquivo do Drive (pasta não tem imagem própria)
const arteImg = (p) => { const m = String(p.link_arquivo || '').match(/drive\.google\.com\/file\/d\/([\w-]+)/); return m ? `<img class="mk-arte" alt="Arte do post" loading="lazy" src="https://drive.google.com/thumbnail?id=${m[1]}&sz=w800" onerror="this.remove()">` : ''; };
function vMeu() {
  const { esc } = X, T = meus(X.meuId), ap = X.ADMIN ? LISTA.filter(p => p.status === 'aprovacao').sort(porData) : [];
  const [um, ...resto] = T, L = VER_MAIS ? resto : resto.slice(0, 3);
  const desfaz = ULT ? `<div class="mk-desf"><span>Aprovado: ${esc(ULT.titulo)}</span><button data-desfaz>Desfazer</button></div>` : '';
  const aprovar = ap.map(p => `<div class="mk-ok"><div class="mk-tp1">${bolaConta(p)} · ${fmtN(p)}${p.data_prevista ? ' · post em ' + dm(p.data_prevista) : ''}</div>
      <h2>${esc(p.titulo)}</h2>${arteImg(p)}${p.legenda ? `<p class="leg">${esc(p.legenda)}</p>` : ''}${links(p)}
      ${AJ === p.id ? `<label class="fl"><span>O que precisa ajustar</span><textarea id="mkAjTxt" rows="3"></textarea></label><div class="mk-btns"><button class="sec" data-ajc>Cancelar</button><button class="zap" data-ajok="${p.id}">Devolver</button></div>`
        : `<div class="mk-btns"><button class="zap" data-okrap="${p.id}">OK</button><button class="sec" data-aj="${p.id}">Pedir ajuste</button></div>`}</div>`).join('');
  const agora = !um ? '' : `<div class="mk-agora">
      <div class="mk-qd ${venceu(um) ? 'atr' : ''}">${VERBO(um)} · ${atrasoTxt(um)}</div>
      <h2>${esc(um.titulo)}</h2>
      <div class="mk-tp1">${bolaConta(um)} · ${fmtN(um)}${papel(um) ? ' · ' + esc(papel(um)) : ''}</div>
      ${um.ajuste ? `<div class="mk-ajuste">${esc(um.ajuste)}</div>` : ''}
      <div class="mk-btns">${etapa(um) === 'gravacao' ? `<button class="zap" data-p="${um.id}">Ver roteiro</button><button class="sec" data-gravado="${um.id}">Já gravei</button>`
        : `<button class="zap" data-p="${um.id}" ${faltaRoteiro(um) || (ehVideo(um) && etapa(um) === 'producao') ? 'data-rot="1"' : ''}>${etapa(um) === 'producao' && ehVideo(um) ? 'Escrever roteiro' : 'Abrir'}</button>${etapa(um) === 'producao' && ehVideo(um) ? '' : `<button class="sec" data-passar="${um.id}">${um.status === 'agendado' ? 'Postado' : 'Pronto'}</button>`}`}</div>
      <button class="mk-dep" data-depois="${um.id}">Deixar para depois</button></div>`;
  const lin = (p) => `<button class="mk-it" data-p="${p.id}"><i class="mk-bc" style="background:${contaCor(p)}"></i><span><b>${esc(p.titulo)}</b><small>${[VERBO(p), papel(p) || fmtN(p)].filter(Boolean).map(esc).join(' · ')}</small></span><em class="${venceu(p) ? 'atr' : ''}">${prazoMeu(p) ? dm(prazoMeu(p)) : 'sem data'}</em></button>`;
  return `${desfaz}${ap.length ? `<div class="secao">Para aprovar</div>${aprovar}` : ''}
    ${um ? `${ap.length ? '<div class="secao">Com você agora</div>' : ''}${agora}` : ap.length ? '' : '<div class="mk-nada">Nada com você hoje.</div>'}
    ${resto.length ? `<div class="secao">Próximos</div><div class="mk-its">${L.map(lin).join('')}${resto.length > 3 ? `<button class="mk-mais2" data-vermais>${VER_MAIS ? 'Ver menos' : 'Ver mais ' + (resto.length - 3)}</button>` : ''}</div>` : ''}
    <button class="sec mk-ideia1" data-novo="ideia" style="width:100%;margin-top:20px">+ Ideia</button>`;
}
/* OK em um toque: agenda com quem já ia postar. Só abre a folha se faltar data ou pessoa */
async function aprovarRapido(id) {
  const p = LISTA.find(x => x.id === id); if (!p) return;
  const quem = p.postagem_por || p.responsavel_id;
  if (!quem || !p.data_prevista) { passar(id); return; }
  if (await mudar(id, { status: 'agendado', postagem_por: quem, ajuste: null }, `Aprovado. ${primeiro(nomeT(quem))} posta em ${dm(p.data_prevista)}.`)) { ULT = { id, titulo: p.titulo }; rerender(); const u = ULT; setTimeout(() => { if (ULT === u) { ULT = null; if (VIEW === 'meu' && !ED && !AJ) rerender(); } }, 8000); }
}
async function depois(id) {
  const p = LISTA.find(x => x.id === id); if (!p) return;
  if (!await pergunta('Deixar este post para depois?\n\nEle sai da sua lista, fica sem data e vai para Ideias, com o roteiro guardado.', { sim: 'Deixar para depois' })) return;
  mudar(id, { status: 'ideia', data_prevista: null, gravacao_data: null }, 'Foi para Ideias.');
}

/* ---------- administradores: painel ---------- */
function vPainel() {
  const { esc } = X, k = mesK(hoje()), m = meta(k), pub = pubNoMes(k), reels = pub.filter(p => p.formato === 'reels');
  const aprov = LISTA.filter(p => p.status === 'aprovacao').sort(porData);
  const atras = LISTA.filter(atrasado).sort(porData);
  const prox = LISTA.filter(p => p.status !== 'publicado' && p.data_prevista && p.data_prevista >= hoje() && p.data_prevista <= maisDias(hoje(), 7)).sort(porData);
  const aFazer = LISTA.filter(p => [...EM_PRODUCAO, 'aprovacao', 'agendado'].includes(p.status));
  const noMes = LISTA.filter(p => p.status !== 'ideia' && mesK(diaPost(p)) === k);
  const porPilar = pilares().map(pl => [pl, noMes.filter(p => p.pilar_id === pl.id).length]);
  const semPilar = noMes.filter(p => !p.pilar_id).length;
  const maxP = Math.max(1, ...porPilar.map(x => x[1]), semPilar);
  const ideias = LISTA.filter(p => p.status === 'ideia' && !p.data_prevista).length; // planejado com data já conta como post
  return `
    <div class="botoes4" style="display:flex;gap:8px;margin-top:12px"><button class="zap" data-novo="producao" style="flex:1">+ Novo post</button><button class="sec" data-novo="ideia" style="flex:1">+ Ideia</button></div>
    ${atalhoTarefas()}
    <div class="numeros" style="margin-top:12px">
      <div class="num destaque"><div class="l">Publicados no mês</div><div class="v">${pub.length}${m.posts ? `<small style="font-size:.55em;color:var(--tinta-3)"> / ${m.posts}</small>` : ''}</div><div class="d">${m.posts ? Math.round(pub.length / m.posts * 100) + '% da meta' : 'meta não definida'}</div></div>
      <div class="num destaque"><div class="l">Reels no mês</div><div class="v">${reels.length}${m.reels ? `<small style="font-size:.55em;color:var(--tinta-3)"> / ${m.reels}</small>` : ''}</div><div class="d">${m.reels ? Math.round(reels.length / m.reels * 100) + '% da meta' : 'meta não definida'}</div></div>
      <div class="num ${aprov.length ? 'alerta' : ''}"><div class="l">Para aprovar</div><div class="v">${aprov.length}</div><div class="d">${exigir() ? 'aprovação obrigatória' : 'aprovação opcional'}</div></div>
      <div class="num"><div class="l">Postagens a fazer</div><div class="v">${aFazer.length}</div><div class="d">em produção, aprovação ou agendadas</div></div>
    </div>
    <div class="secao">Para você aprovar</div>
    ${aprov.length ? aprov.map(cardAprovar).join('') : '<div class="vazio">Nada esperando aprovação.</div>'}
    ${atras.length ? `<div class="secao">Atrasados</div><div class="mk-lista">${atras.map(linha).join('')}</div>` : ''}
    ${gravPend().length ? `<div class="secao">Gravações pendentes</div><div class="mk-lista">${gravPend().map(linhaGrav).join('')}</div>` : ''}
    <div class="secao">Próximos 7 dias <button data-v="calendario">Calendário ›</button></div>
    ${prox.length ? `<div class="mk-lista">${prox.map(linha).join('')}</div>` : '<div class="vazio">Nada programado para os próximos dias.</div>'}
    <section class="bloco"><h2>Pilares em ${mesNome(k).split(' ')[0].toLowerCase()}</h2>
      ${porPilar.length || semPilar ? porPilar.map(([pl, n]) => `<div class="mk-barra"><span>${esc(pl.titulo)}</span><span class="t"><i style="width:${n / maxP * 100}%;background:${pl.cor || CORES[0]}"></i></span><span class="q">${n}</span></div>`).join('') + (semPilar ? `<div class="mk-barra"><span style="color:var(--tinta-3)">Sem pilar</span><span class="t"><i style="width:${semPilar / maxP * 100}%;background:var(--tinta-3)"></i></span><span class="q">${semPilar}</span></div>` : '') : '<div class="vazio">Cadastre os pilares em Estratégia para ver o equilíbrio dos temas.</div>'}
      ${pilares().length && porPilar.some(x => !x[1]) ? `<div class="sub">Sem post no mês: ${porPilar.filter(x => !x[1]).map(x => esc(x[0].titulo)).join(', ')}.</div>` : ''}
    </section>
    <div class="pend" style="margin-top:12px"><button data-v="ideias"><span>Banco de ideias</span><span>${ideias ? `<b>${ideias}</b>` : ''}<span class="seta">›</span></span></button></div>`;
}
const gravPend = () => LISTA.filter(p => etapa(p) === 'gravacao' && equipeG(p).length).sort((a, b) => String(a.gravacao_data || a.data_prevista || '9999').localeCompare(String(b.gravacao_data || b.data_prevista || '9999')));
function linhaGrav(p) {
  const { esc } = X, prazo = p.gravacao_data || p.data_prevista, atr = prazo && prazo < hoje();
  return `<button class="mk-lin" data-p="${p.id}"><i style="background:${atr ? 'var(--alerta)' : 'var(--dourado)'}"></i><span class="t">${esc(p.titulo)}<small>${esc(nomesG(p) || 'Equipe')}${prazo ? ' · até ' + dm(prazo) : ''}${atr ? ' · atrasado' : ''}</small></span><span class="seta">›</span></button>`;
}
const porData = (a, b) => String(a.data_prevista || '9999').localeCompare(String(b.data_prevista || '9999'));
function linha(p) {
  const { esc } = X, pl = est(p.pilar_id);
  const det = [contaN(p), fmtN(p), diaPost(p) ? dm(diaPost(p)) + (p.hora ? ' ' + hhmm(p.hora) : '') : 'sem data', pl ? pl.titulo : '', primeiro(nomeT(p.responsavel_id))].filter(Boolean).join(' · ');
  const tag = `<span class="tag ${atrasado(p) ? 'alerta' : GR_TAG[grupo(p)]}">${atrasado(p) ? 'Atrasado' : grupo(p) === 'andamento' ? stNome(p) : grNome(p)}</span>`;
  return `<button class="mk-lin" data-p="${p.id}"><i style="background:${corP(p)}"></i><span class="t">${esc(p.titulo)}<small>${esc(det)}</small></span>${tag}</button>`;
}
function links(p) {
  const L = [[p.link_arquivo, 'Abrir pasta'], [p.link_post, 'Ver no Instagram']].filter(x => urlOk(x[0]));
  return L.length ? `<div class="mk-links">${L.map(([u, t]) => `<a href="${X.esc(urlOk(u))}" target="_blank" rel="noopener">${t} ›</a>`).join('')}</div>` : '';
}
function cardAprovar(p) {
  const { esc } = X, pl = est(p.pilar_id);
  return `<div class="mk-aprov">
    <div style="display:flex;justify-content:space-between;gap:8px"><span class="tag" style="margin:0;border-color:${corP(p)};color:${corP(p)}">${fmtN(p)}</span><span class="sub" style="margin:0">${p.data_prevista ? dm(p.data_prevista) + (p.hora ? ' às ' + esc(hhmm(p.hora)) : '') : 'sem data'}</span></div>
    <button data-p="${p.id}" style="background:none;border:0;text-align:left;padding:4px 0;cursor:pointer;margin-top:4px;display:block"><div class="nome">${esc(p.titulo)}</div></button>
    <div class="sub">${[pl ? pl.titulo : '', est(p.campanha_id) ? est(p.campanha_id).titulo : '', p.responsavel_id ? 'por ' + primeiro(nomeT(p.responsavel_id)) : ''].filter(Boolean).map(esc).join(' · ')}</div>
    ${p.legenda ? `<div class="leg">${esc(p.legenda)}</div>` : ''}
    ${links(p) || '<div class="sub">Sem link da arte.</div>'}
    ${AJ === p.id ? `<label class="fl"><span>O que precisa ajustar</span><textarea id="mkAjTxt" rows="3"></textarea></label><div class="mk-btns"><button class="sec" data-ajc>Cancelar</button><button class="zap" data-ajok="${p.id}">Devolver com ajuste</button></div>`
      : X.ADMIN ? `<div class="mk-btns"><button class="sec" data-aj="${p.id}">Pedir ajuste</button><button class="zap" data-aprovar="${p.id}">Aprovar</button></div>` : '<div class="sub">Aguardando a aprovação da Isadora ou do Matheus.</div>'}
  </div>`;
}

/* ---------- administradores: calendário ---------- */
function vCalendario() {
  const { esc } = X, k = MES, [y, mm] = k.split('-').map(Number);
  const prim = (new Date(y, mm - 1, 1).getDay() + 6) % 7, dias = new Date(y, mm, 0).getDate();
  const doMes = vis().filter(p => mesK(diaPost(p)) === k);
  if (DIA && mesK(DIA) !== k) DIA = null;
  const chip = (p) => { const c = atrasado(p) ? 'atrasado' : grupo(p); return `<button class="mk-chip ${c}" data-p="${p.id}" title="${esc(contaN(p) + ': ' + p.titulo)}" style="--c:${contaCor(p)};background:${contaCor(p)}">${c === 'publicado' ? '✓ ' : c === 'atrasado' ? '! ' : ''}<span class="f">[${fmtN(p).toUpperCase()}] </span>${esc(p.titulo)}</button>`; };
  let cel = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'].map(d => `<div class="h">${d}</div>`).join('');
  for (let i = 0; i < prim; i++) cel += '<div class="d fora"></div>';
  for (let d = 1; d <= dias; d++) {
    const iso = `${k}-${String(d).padStart(2, '0')}`;
    const L = doMes.filter(p => diaPost(p) === iso).sort((a, b) => String(a.hora || '').localeCompare(String(b.hora || '')));
    cel += `<div class="d ${iso === hoje() ? 'hj' : ''} ${iso === DIA ? 'sel' : ''}" data-dia="${iso}"><span class="n">${d}</span>${L.slice(0, 3).map(chip).join('')}${L.length > 3 ? `<span class="mk-mais">+${L.length - 3}</span>` : ''}</div>`;
  }
  const resto = (prim + dias) % 7; if (resto) for (let i = resto; i < 7; i++) cel += '<div class="d fora"></div>';
  const doDia = DIA ? doMes.filter(p => diaPost(p) === DIA) : [];
  const semData = vis().filter(p => p.status !== 'publicado' && !p.data_prevista);
  return `${filtroConta()}
    <div class="mesnav" id="mkMes" style="margin-top:12px"><button data-n="-1" aria-label="Mês anterior">‹</button><span>${mesNome(k)}</span><button data-n="1" aria-label="Próximo mês">›</button></div>
    <div class="mk-cm">${cel}</div>
    <div class="mk-leg">${CONTAS.map(c => `<span><i style="background:${c[2]}"></i>${c[1]}</span>`).join('')}</div>
    <div class="mk-leg" style="margin-top:4px"><span>Contorno: ideia</span><span>Cor cheia: em andamento</span><span>✓ publicado</span><span>! atrasado</span></div>
    <div class="sub">Toque no post para abrir. Toque no espaço vazio do dia para ver a lista e criar um post nele. Para mudar a data, arraste o post até o novo dia (no celular, segure o dedo no post até ele soltar da tela). Post publicado não muda de data.</div>
    ${DIA ? `<div class="secao">${new Date(DIA + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })} <button data-novo-dia="${DIA}">+ Post neste dia</button></div>${doDia.length ? `<div class="mk-lista">${doDia.sort((a, b) => String(a.hora || '').localeCompare(String(b.hora || ''))).map(linha).join('')}</div>` : '<div class="vazio">Nenhum post neste dia.</div>'}` : ''}
    ${semData.length ? `<div class="secao">Sem data definida</div><div class="mk-lista">${semData.map(linha).join('')}</div>` : ''}`;
}

/* ---------- Kanban: uma coluna por etapa, com o dono de cada etapa ---------- */
function vProducao() {
  const col = (k) => vis().filter(p => etapa(p) === k).sort(porData);
  return `
    <div style="display:flex;gap:8px;margin-top:12px"><button class="zap" data-novo="producao" style="flex:1">+ Novo post</button><button class="sec" data-novo="ideia" style="flex:1">+ Ideia</button></div>
    ${filtroConta()}
    <div class="kdica" style="margin-top:12px">Arraste para o lado para ver as etapas. Para avançar, toque no botão do card: você escolhe quem assume a próxima etapa.</div>
    <div class="kanban" data-mk="1" style="margin-top:8px">${COLS.filter(([k]) => k !== 'aprovacao' || exigir()).map(([k, n]) => { const L = col(k); return `<div class="kcol" data-ket="${k}"><h3>${n} <small>${L.length}</small></h3>${L.map(kcard).join('') || '<div class="vazio" style="padding:6px 2px">Nada aqui.</div>'}</div>`; }).join('')}</div>
    <div class="sub">Depois de postado, o post sai do Kanban e fica no Calendário. Ideias sem data ficam na aba Ideias.</div>`;
}
function kcard(p) {
  const { esc } = X, k = etapa(p), quando = diaPost(p), dono = donoTxt(p), pg = k === 'gravacao' ? prazoGrav(p) : null;
  const atr = atrasado(p) || (pg && pg < hoje()), data = pg ? 'gravar até ' + dm(pg) : quando ? 'post em ' + dm(quando) : 'sem data';
  return `<div class="kc mk-kc" data-kid="${p.id}" style="border-left:5px solid ${contaCor(p)}"><button data-p="${p.id}" class="mk-kb">
      <span class="mk-tp1">${fmtN(p)} · ${contaN(p)}</span>
      <b>${esc(p.titulo)}</b>
      <span class="mk-k2"><span class="${dono ? '' : 'atr'}">${esc(dono || 'Sem responsável')}</span><span class="${atr ? 'atr' : ''}">${esc(data)}</span></span>
      ${faltaRoteiro(p) ? '<span class="mk-selo">Falta o roteiro</span>' : p.ajuste && ['producao', 'edicao'].includes(k) ? '<span class="mk-selo">Ajuste pedido</span>' : ''}</button>
    <div class="mk-kac">${acao(p)}</div></div>`;
}
// arrastar no Kanban: para a próxima etapa abre a escolha do responsável; para trás devolve; pular etapa não pode
export function mover(id, k) {
  const p = LISTA && LISTA.find(x => x.id === id); if (!p) return;
  const at = etapa(p); if (k === at) return;
  const c = caminho(p), ia = c.indexOf(at), ik = c.indexOf(k);
  if (ik < 0) { X.aviso(`Post estático não passa por ${colNome(k)}.`); return; }
  if (ik > ia) { if (ik === ia + 1) passar(id); else X.aviso('Avance uma etapa por vez, escolhendo quem assume.'); return; }
  if (!possoMexer(p)) { X.aviso(at === 'aprovacao' ? 'Só a Isadora ou o Matheus mexem no que está em aprovação.' : `Esse post está com ${donoTxt(p) || 'outra pessoa'}.`); return; }
  mudar(id, { status: k, ...(c.indexOf('gravacao') >= ik ? { gravado_em: null } : {}) }, `Voltou para ${colNome(k)}, com ${donoTxt({ ...p, status: k }) || 'ninguém escalado'}.`);
}
// quem posta marca que o post já está no Instagram (abre o post para colar o link)
// Postado: qualquer pessoa do marketing (Maju, Jéssica, Isadora ou Matheus) valida, e o card sai do Kanban
const jaPostei = (p) => `<button data-passar="${p.id}">Postado</button>`;
const ROT_PROX = (p, n) => ({ producao: ehVideo(p) ? 'Fazer roteiro' : 'Criar arte', gravacao: 'Pronto para gravar', edicao: 'Gravado, mandar para edição', aprovacao: 'Enviar para aprovação', agendado: etapa(p) === 'aprovacao' ? 'Aprovar' : 'Pronto, agendar' }[n] || 'Avançar');
// botão de próxima etapa: só para o dono da etapa, a coordenação e os sócios (aprovação só os sócios)
function acao(p) {
  const n = proxima(p); if (!n) return '';
  if (n === 'publicado') return jaPostei(p);
  if (!possoMexer(p)) return `<span>${etapa(p) === 'aprovacao' ? 'Aguardando os sócios' : donoTxt(p) ? 'Com ' + X.esc(donoTxt(p)) : 'Sem responsável'}</span>`;
  return `<button data-passar="${p.id}">${ROT_PROX(p, n)}</button>`;
}
/* passar para a próxima etapa: obriga a escolher quem assume (e o prazo, na gravação) */
function passar(id) {
  const p = LISTA.find(x => x.id === id); if (!p) return;
  const n = proxima(p); if (!n) return;
  if (n !== 'publicado' && !possoMexer(p)) { X.aviso(etapa(p) === 'aprovacao' ? 'Só a Isadora ou o Matheus aprovam.' : `Esse post está com ${donoTxt(p) || 'outra pessoa'}.`); return; }
  if (n === 'gravacao' && !temRoteiro(p)) { X.aviso('Escreva o roteiro antes de mandar gravar.'); return; }
  // estático com data: vai direto para aprovação e, depois do OK, volta para quem criou postar
  if (n === 'aprovacao' && p.data_prevista) { mudar(id, { status: 'aprovacao', ajuste: null, ...(p.postagem_por ? {} : { postagem_por: p.responsavel_id }) }, 'Enviado para aprovação.'); return; }
  const { esc } = X, pessoas = TIME.filter(t => t.user_id);
  const sel = (nome, atual) => `<select name="${nome}"><option value="">Escolha</option>${pessoas.map(t => `<option value="${t.user_id}" ${atual === t.user_id ? 'selected' : ''}>${esc(t.nome)}</option>`).join('')}</select>`;
  let campos = '';
  if (n === 'producao') campos = `<label class="fl"><span>${ehVideo(p) ? 'Quem faz o roteiro' : 'Quem cria a arte'}</span>${sel('resp', p.responsavel_id)}</label>`;
  if (n === 'gravacao') campos = `<div class="fl"><span>Quem grava (pode marcar os dois)</span><div class="mk-fmts">${pessoas.map(t => `<label style="--c:var(--verde)"><input type="checkbox" name="grava" value="${t.user_id}" ${equipeG(p).includes(t.user_id) ? 'checked' : ''}><span>${esc(primeiro(t.nome))}</span></label>`).join('')}</div></div>
      <label class="fl"><span>Gravar até (obrigatório)</span><input type="date" name="prazo" value="${esc(p.gravacao_data || '')}"></label>`;
  if (n === 'edicao') campos = `<label class="fl"><span>Quem edita</span>${sel('resp', p.edicao_por)}</label>`;
  if (n === 'aprovacao') campos = '<div class="sub">Falta só a data do post. Depois vai para os sócios aprovarem.</div><label class="fl"><span>Data do post</span><input type="date" name="data"></label>';
  if (n === 'publicado') campos = `<div class="sub">Confirma que o post já está no Instagram? Ele sai do Kanban e fica no Calendário.</div>
      <label class="fl"><span>Postado em</span><input type="date" name="pub" value="${hoje()}"></label>
      <label class="fl"><span>Link do post no Instagram (opcional)</span><input type="url" name="link" value="${esc(p.link_post || '')}" placeholder="https://www.instagram.com/..." style="width:100%;padding:11px 10px;border:1px solid var(--linha);font-size:16px"></label>`;
  if (n === 'agendado') campos = `<label class="fl"><span>Quem posta</span>${sel('resp', p.postagem_por)}</label>
      <div class="duas-col"><label class="fl"><span>Data do post</span><input type="date" name="data" value="${esc(p.data_prevista || '')}"></label><label class="fl"><span>Horário</span><input type="time" name="hora" value="${esc(hhmm(p.hora))}"></label></div>`;
  let f = document.getElementById('mkPassar');
  if (!f) { f = document.createElement('div'); f.id = 'mkPassar'; f.className = 'folha'; document.body.appendChild(f); }
  f.innerHTML = `<div class="folha-fundo" data-pasx></div><form class="folha-caixa mk-pas" novalidate>
    <div class="folha-tit">${n === 'publicado' ? 'Marcar como postado' : etapa(p) === 'aprovacao' ? 'Aprovar' : 'Passar para ' + colNome(n)}</div>
    <div class="nome" style="font-size:17px">${esc(p.titulo)}</div>
    ${n === 'publicado' ? '' : `<div class="sub" style="margin-top:4px">${esc(colNome(etapa(p)))} › ${esc(colNome(n))}</div>`}
    ${campos}
    <div class="mk-msg erro" id="mkPasMsg" hidden></div>
    <div class="mk-btns"><button type="button" class="sec" data-pasx>Cancelar</button><button type="submit" class="zap">${n === 'publicado' ? 'Postado' : n === 'agendado' && etapa(p) === 'aprovacao' ? 'Aprovar' : 'Confirmar'}</button></div></form>`;
  f.hidden = false;
  const fecha = () => { f.hidden = true; };
  f.querySelectorAll('[data-pasx]').forEach(b => b.onclick = fecha);
  const fm = f.querySelector('form'), el = fm.elements;
  const erro = (t) => { const m = document.getElementById('mkPasMsg'); m.textContent = t; m.hidden = false; };
  fm.onsubmit = async (ev) => {
    ev.preventDefault();
    const reg = { status: n };
    if (n === 'producao') { if (!el.resp.value) return erro('Escolha quem assume a criação.'); reg.responsavel_id = el.resp.value; }
    if (n === 'gravacao') {
      const eq = [...fm.querySelectorAll('[name=grava]:checked')].map(c => c.value);
      if (!eq.length) return erro('Escolha quem grava.');
      if (!el.prazo.value) return erro('Toda gravação precisa de prazo. Escolha a data.');
      Object.assign(reg, { gravacao_equipe: eq, gravacao_por: eq[0], gravacao_data: el.prazo.value, gravado_em: null });
    }
    if (n === 'edicao') { if (!el.resp.value) return erro('Escolha quem edita.'); reg.edicao_por = el.resp.value; if (!p.gravado_em) reg.gravado_em = new Date().toISOString(); }
    if (n === 'aprovacao') { if (!el.data.value) return erro('Escolha a data do post.'); Object.assign(reg, { ajuste: null, data_prevista: el.data.value, postagem_por: p.postagem_por || p.responsavel_id }); }
    if (n === 'publicado') {
      const lk = (el.link.value || '').trim(), u = lk ? urlOk(lk) : null;
      if (lk && !pareceLink(u)) return erro('Esse link não abre. No Instagram, toque em Copiar link e cole aqui, ou deixe em branco.');
      Object.assign(reg, { publicado_em: el.pub.value || hoje(), ...(u ? { link_post: u } : {}) });
      fecha(); mudar(id, reg, 'Postado. O post saiu do Kanban e está no Calendário.'); return;
    }
    if (n === 'agendado') {
      if (!el.resp.value) return erro('Escolha quem posta.');
      if (!el.data.value) return erro('Escolha a data do post. É nela que a pessoa posta.');
      Object.assign(reg, { postagem_por: el.resp.value, data_prevista: el.data.value, hora: el.hora.value || null, ajuste: null });
    }
    fecha();
    const quem = n === 'aprovacao' ? 'os sócios' : donoTxt({ ...p, ...reg, status: n, gravado_em: n === 'gravacao' ? null : reg.gravado_em || p.gravado_em });
    mudar(id, reg, etapa(p) === 'aprovacao' ? `Aprovado. Agendado com ${quem}.` : `Foi para ${colNome(n)}, com ${quem}.`);
  };
}

/* ---------- equipe de marketing: semana ---------- */
function anel(v, total, cor) {
  const r = 27, c = 2 * Math.PI * r, f = total ? Math.min(1, v / total) : 0;
  return `<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="${r}" fill="none" stroke="rgba(249,246,241,.15)" stroke-width="6"/><circle cx="32" cy="32" r="${r}" fill="none" stroke="${cor}" stroke-width="6" stroke-linecap="round" stroke-dasharray="${c * f} ${c}"/></svg>`;
}
function vSemana() {
  const { esc } = X, h = hoje(), k = mesK(h), m = meta(k), pub = pubNoMes(k), reels = pub.filter(p => p.formato === 'reels');
  const dias = [...Array(7)].map((_, i) => maisDias(h, i));
  // post planejado com data também é post da semana; só a ideia solta (sem data) fica no Kanban
  const ativos = LISTA.filter(p => p.status !== 'ideia' || p.data_prevista);
  const naSemana = (d) => ativos.filter(p => diaPost(p) === d);
  const hora = new Date().getHours();
  // cada post aparece uma vez só, no primeiro bloco em que se encaixa (com a data no card)
  const visto = new Set(), unico = (L) => L.filter(p => !visto.has(p.id) && visto.add(p.id));
  const criar = unico(LISTA.filter(p => p.responsavel_id === X.meuId && etapa(p) === 'producao').sort(porData));
  const gravar = unico(gravPend().filter(p => equipeG(p).includes(X.meuId)));
  const editar = unico(LISTA.filter(p => p.edicao_por === X.meuId && etapa(p) === 'edicao').sort(porData));
  const postar = unico(LISTA.filter(p => p.postagem_por === X.meuId && etapa(p) === 'agendado').sort(porData));
  const ajustes = unico(LISTA.filter(p => EM_PRODUCAO.includes(p.status) && p.ajuste).sort(porData));
  const atras = unico(LISTA.filter(atrasado).sort(porData));
  const semData = LISTA.filter(p => grupo(p) === 'andamento' && !p.data_prevista && !visto.has(p.id));
  const mostrar = DIA && dias.includes(DIA) ? [DIA] : dias;
  const bloco = (t, L, extra, data) => L.length ? `<div class="mk-dia" style="color:var(--alerta)">${t}</div>${L.map(p => vcard(p, data ? data(p) : true) + (extra ? extra(p) : '')).join('')}` : '';
  // no topo verde, a cor da conta Maktub sumia no fundo: as bolinhas usam o dourado; planejado fica vazado
  const bola = (p) => `<i class="${grupo(p) === 'planejado' ? 'pl' : ''}" style="--c:${contaDe(p) === 'maktub' ? 'var(--dourado-claro)' : contaCor(p)}"></i>`;
  const dia = (d) => d === h ? 'Hoje' : d === maisDias(h, 1) ? 'Amanhã' : SEMANA[new Date(d + 'T12:00:00').getDay()] + ' ' + dm(d);
  // com um dia escolhido no topo, mostra tudo daquele dia; na semana inteira, só o que não apareceu nos blocos acima
  const doDia = mostrar.map(d => { const L = naSemana(d).filter(p => DIA || !visto.has(p.id)).sort((a, b) => String(a.hora || '').localeCompare(String(b.hora || ''))); return L.length ? `<div class="mk-dia">${dia(d)}</div>${L.map(p => vcard(p)).join('')}` : ''; }).join('');
  return `
    <div class="mk-hero">
      <div class="s">Estúdio de conteúdo</div>
      <div class="ola">${hora < 12 ? 'Bom dia' : hora < 18 ? 'Boa tarde' : 'Boa noite'}${X.eu ? ', <em>' + esc(X.eu) + '</em>' : ''}.</div>
      <div class="mk-aneis">
        <div class="mk-anel">${anel(pub.length, m.posts, '#c9a96e')}<div><div class="n">${pub.length}${m.posts ? '/' + m.posts : ''}</div><small>posts no mês</small></div></div>
        <div class="mk-anel">${anel(reels.length, m.reels, '#f2ece1')}<div><div class="n">${reels.length}${m.reels ? '/' + m.reels : ''}</div><small>reels no mês</small></div></div>
      </div>
      <div class="mk-semana">${dias.map(d => { const L = naSemana(d), dd = new Date(d + 'T12:00:00'); return `<button data-sdia="${d}" class="${d === h ? 'hj' : ''} ${d === DIA ? 'sel' : ''}"><span class="d">${SEMANA[dd.getDay()]}</span><span class="n">${dd.getDate()}</span><span class="mk-dots">${L.slice(0, 4).map(bola).join('')}</span></button>`; }).join('')}</div>
    </div>
    <div style="display:flex;gap:8px;margin-top:14px"><button class="zap" data-novo="producao" style="flex:1">+ Novo post</button><button class="sec" data-novo="ideia" style="flex:1">+ Ideia</button></div>
    ${atalhoTarefas()}
    ${DIA ? '' : bloco('Para você criar', criar, null, p => (ehVideo(p) ? 'roteiro' : 'arte') + (diaPost(p) ? ' · post em ' + dm(diaPost(p)) : '')) + bloco('Para você gravar', gravar, null, p => (p.gravacao_data ? 'gravar até ' + dm(p.gravacao_data) + ' · ' : '') + (diaPost(p) ? 'post em ' + dm(diaPost(p)) : '')) + bloco('Para você editar', editar) + bloco('Para você postar', postar) + bloco('Ajustes pedidos', ajustes) + bloco('Atrasados', atras)}
    ${doDia || `<div class="mk-dia">${DIA ? dia(DIA) : 'Próximos 7 dias'}</div><div class="vazio" style="padding:6px 0">${!DIA && visto.size ? 'Nada mais programado. O que é seu está nos blocos acima.' : 'Nada programado.'}</div>`}
    ${!DIA && semData.length ? `<div class="mk-dia">Em andamento sem data</div><div class="mk-lista">${semData.map(linha).join('')}</div>` : ''}
    ${DIA && dias.includes(DIA) ? '<button class="sec" data-sdia="" style="width:100%;margin-top:12px">Ver a semana inteira</button>' : ''}`;
}
// comData: nos blocos "Para você..." e "Atrasados" o card não está debaixo de um dia, então mostra a data
// (ou o texto de data recebido, como o prazo de gravação)
function vcard(p, comData) {
  const { esc } = X, pl = est(p.pilar_id), a = acao(p), q = diaPost(p);
  const quando = typeof comData === 'string' ? comData : comData && q ? dm(q) + (p.hora ? ' às ' + hhmm(p.hora) : '') : p.hora ? 'às ' + hhmm(p.hora) : '';
  const posta = p.postagem_por && p.postagem_por !== X.meuId ? 'posta: ' + primeiro(nomeT(p.postagem_por)) : '';
  return `<div class="mk-vcard ${grupo(p) === 'planejado' ? 'pl' : ''}" style="--c:${corP(p)};background:${contaFundo(p)}"><button data-p="${p.id}"><span class="pill">${fmtN(p)}</span><span class="st">${stNome(p)}</span><span class="st" style="color:${contaCor(p)};font-weight:600">${contaN(p)}</span>
    <b>${esc(p.titulo)}</b><small>${[quando, pl ? pl.titulo : '', est(p.campanha_id) ? est(p.campanha_id).titulo : '', primeiro(nomeT(p.responsavel_id)), posta].filter(Boolean).map(esc).join(' · ') || '&nbsp;'}</small>
    ${p.ajuste && EM_PRODUCAO.includes(p.status) ? `<div class="mk-ajuste">${esc(p.ajuste)}</div>` : ''}</button>
    ${a ? `<div class="ac">${a}</div>` : ''}</div>`;
}

/* ---------- tarefas: quem faz cada parte de cada post (coordenação e quem distribui as tarefas) ---------- */
const atalhoTarefas = () => {
  if (!X.DELEGA) return '';
  const n = LISTA.filter(p => postDaFila(p) && falta(p).length).length;
  return `<div class="pend" style="margin-top:10px"><button data-v="tarefas"><span>Distribuir tarefas</span><span>${n ? `<small style="font-size:12px;color:var(--alerta);margin-right:6px">${n} sem alguém escalado</small>` : ''}<span class="seta">›</span></span></button></div>`;
};
// posts que já são trabalho (a ideia sem data fica no Kanban até alguém pegar)
const postDaFila = (p) => p.status !== 'publicado' && (p.status !== 'ideia' || p.data_prevista);
// partes que ainda não têm ninguém: roteiro ou arte, gravação e edição (só vídeo) e postagem
function falta(p) {
  const L = [];
  if (!p.responsavel_id) L.push(ehVideo(p) ? 'roteiro' : 'arte');
  if (ehVideo(p) && !equipeG(p).length) L.push('gravação');
  if (ehVideo(p) && TEM_EDICAO() && !p.edicao_por) L.push('edição');
  if (!p.postagem_por) L.push('postagem');
  return L;
}
function vTarefas() {
  const { esc } = X, pessoas = TIME.filter(t => t.user_id);
  const todos = vis().filter(postDaFila).sort(porData), L = SO_FALTA ? todos.filter(p => falta(p).length) : todos;
  const opc = (v) => pessoas.map(t => `<option value="${t.user_id}" ${v === t.user_id ? 'selected' : ''}>${esc(t.nome)}</option>`).join('');
  const lin = (rot, vazio, html) => `<div class="lin"><span class="${vazio ? 'f' : ''}">${rot}</span>${html}</div>`;
  const card = (p) => {
    const vid = ehVideo(p), q = diaPost(p);
    return `<div class="mk-tf ${falta(p).length ? 'falta' : ''}" style="--c:${contaCor(p)}" data-tfcard="${p.id}">
      <button data-p="${p.id}"><b>${esc(p.titulo)}</b><small>${[fmtN(p), contaN(p), q ? 'post em ' + dm(q) + (p.hora ? ' às ' + hhmm(p.hora) : '') : 'sem data', grNome(p)].map(esc).join(' · ')}</small></button>
      ${lin(vid ? 'Roteiro' : 'Arte', !p.responsavel_id, `<select data-tf="${p.id}" data-campo="responsavel_id"><option value="">Ninguém</option>${opc(p.responsavel_id)}</select>`)}
      ${vid ? lin('Grava', !equipeG(p).length, `<div class="mk-fmts">${pessoas.map(t => `<label style="--c:${contaCor(p)}"><input type="checkbox" data-tfg="${p.id}" value="${t.user_id}" ${equipeG(p).includes(t.user_id) ? 'checked' : ''}><span>${esc(primeiro(t.nome))}</span></label>`).join('')}</div>`) : ''}
      ${vid ? lin('Gravar até', false, `<input type="date" data-tf="${p.id}" data-campo="gravacao_data" value="${esc(p.gravacao_data || '')}">`) : ''}
      ${vid && TEM_EDICAO() ? lin('Edita', !p.edicao_por, `<select data-tf="${p.id}" data-campo="edicao_por"><option value="">Ninguém</option>${opc(p.edicao_por)}</select>`) : ''}
      ${lin('Posta', !p.postagem_por, `<select data-tf="${p.id}" data-campo="postagem_por"><option value="">Ninguém</option>${opc(p.postagem_por)}</select>`)}
    </div>`;
  };
  return `
    <h2 class="titulo" style="font-size:26px;margin-top:16px">Distribuir <em>tarefas</em></h2>
    <div class="sub">Escolha quem faz cada parte de cada post. Salva na hora, e a pessoa vê na Semana dela, em "Para você...".</div>
    ${!TEM_EDICAO() ? X.tec('<div class="config" style="margin-top:10px">Para escolher quem edita cada vídeo, rode o marketing-tarefas.sql no Supabase.</div>') : ''}
    ${filtroConta()}
    <div class="mk-fmts" id="mkFalta" style="margin-top:8px"><label style="--c:var(--verde)"><input type="radio" name="sofalta" value="" ${SO_FALTA ? '' : 'checked'}><span>Todos (${todos.length})</span></label><label style="--c:var(--alerta)"><input type="radio" name="sofalta" value="1" ${SO_FALTA ? 'checked' : ''}><span>Falta alguém (${todos.filter(p => falta(p).length).length})</span></label></div>
    ${L.length ? L.map(card).join('') : `<div class="vazio" style="margin-top:10px">${SO_FALTA ? 'Todos os posts já têm alguém em cada parte.' : 'Nenhum post em andamento.'}</div>`}
    <div class="sub">Aparecem os posts com data ainda não publicados. Ideias sem data ficam no Kanban.</div>`;
}
async function escalar(id, campos, ok) {
  const { data, error } = await X.sb.from('marketing_posts').update(campos).eq('id', id).select().single();
  if (error) { X.aviso('Não salvou: ' + error.message); rerender(); return; }
  LISTA[LISTA.findIndex(x => x.id === id)] = data; X.limpo && X.limpo(); X.aviso(ok);
  // atualiza só o destaque do card (sem redesenhar a tela inteira e perder a rolagem)
  const c = document.querySelector(`[data-tfcard="${id}"]`); if (c) c.classList.toggle('falta', falta(data).length > 0);
}

/* ---------- equipe de marketing: ideias ---------- */
function vIdeias() {
  const { esc } = X, L = LISTA.filter(p => p.status === 'ideia').sort((a, b) => String(b.criado_em).localeCompare(String(a.criado_em)));
  return `
    <div class="sub" style="margin-top:12px">Anote a ideia na hora. Quando for produzir, toque em Produzir, escolha quem cria e ela entra no Kanban, em Criação.</div>
    <div class="mk-fmts" id="mkIdFmt" style="margin-top:10px">${Object.entries(FMT).map(([k, [n, c]]) => `<label style="--c:${c}"><input type="radio" name="idfmt" value="${k}" ${ID_FMT === k ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div>
    <div class="mk-rapida"><input id="mkIdTxt" placeholder="Nova ideia de post" maxlength="160"><button class="zap" id="mkIdOk" style="flex:0 0 auto;min-width:0">Salvar</button></div>
    ${L.length ? `<div class="mk-ideias">${L.map((p, i) => `<div style="display:flex;flex-direction:column"><button class="mk-ideia" data-p="${p.id}" style="--r:${[-1, .8, -.5, 1.2][i % 4]}deg;--c:${corP(p)}"><b>${esc(p.titulo)}</b><small>${fmtN(p)}${est(p.pilar_id) ? ' · ' + esc(est(p.pilar_id).titulo) : ''}</small></button><button class="sec" data-passar="${p.id}" style="margin-top:6px;padding:8px">Produzir</button></div>`).join('')}</div>` : '<div class="vazio" style="margin-top:10px">Nenhuma ideia guardada ainda.</div>'}`;
}

/* ---------- estratégia ---------- */
function vEstrategia() {
  const { esc } = X, k = MES, m = meta(k), pub = pubNoMes(k), reels = pub.filter(p => p.formato === 'reels');
  const camp = campanhas().sort((a, b) => String(b.inicio || '').localeCompare(String(a.inicio || '')));
  const ativa = (c) => c.ativo && (!c.fim || c.fim >= hoje());
  return `
    ${X.ADMIN ? `<section class="bloco"><h2>Aprovação</h2><label class="fc"><input type="checkbox" id="mkExigir" ${exigir() ? 'checked' : ''}><span>Todo post passa pela aprovação dos sócios (Isadora ou Matheus) antes de ser agendado</span></label></section>` : ''}
    <div class="secao">Metas do mês</div>
    <div class="mesnav" id="mkMes"><button data-n="-1" aria-label="Mês anterior">‹</button><span>${mesNome(k)}</span><button data-n="1" aria-label="Próximo mês">›</button></div>
    <div class="numeros" style="margin-top:8px">
      <div class="num destaque"><div class="l">Posts publicados</div><div class="v">${pub.length}${m.posts ? ' / ' + m.posts : ''}</div><div class="d">${m.posts ? Math.round(pub.length / m.posts * 100) + '% da meta' : 'sem meta'}</div></div>
      <div class="num destaque"><div class="l">Reels publicados</div><div class="v">${reels.length}${m.reels ? ' / ' + m.reels : ''}</div><div class="d">${m.reels ? Math.round(reels.length / m.reels * 100) + '% da meta' : 'sem meta'}</div></div>
    </div>
    ${X.COORD ? `<form class="bloco form" id="mkMeta"><div class="duas-col">${X.campo('posts', 'Meta de posts no mês', m.posts ?? '', 'number', 'min="0"')}${X.campo('reels', 'Meta de reels no mês', m.reels ?? '', 'number', 'min="0"')}</div><button class="sec" type="submit" style="width:100%;margin-top:10px">Salvar metas de ${mesNome(k).split(' ')[0].toLowerCase()}</button><div class="sub">O realizado conta sozinho pelos posts marcados como publicados. Os reels também contam nos posts.</div></form>` : `<div class="sub">Metas definidas pela Isadora e pelo Matheus. O realizado conta sozinho pelos posts publicados.</div>`}
    <div class="secao">Pilares de conteúdo <button data-novo-est="pilar">+ Pilar</button></div>
    ${pilares().length ? `<div class="mk-pilares">${pilares().map(pl => { const n = LISTA.filter(p => p.pilar_id === pl.id && p.status === 'publicado' && mesK(p.publicado_em) === k).length; return `<button class="mk-pilar" data-est="${pl.id}" style="--c:${pl.cor || CORES[0]}"><b>${esc(pl.titulo)}</b><small>${n} publicado${n === 1 ? '' : 's'} no mês${pl.descricao ? ' · ' + esc(pl.descricao.slice(0, 40)) + (pl.descricao.length > 40 ? '...' : '') : ''}</small></button>`; }).join('')}</div>` : '<div class="vazio">Os pilares são os temas fixos da Maktub. Cada post fica ligado a um, e o painel mostra se algum tema está sendo esquecido.</div>'}
    <div class="secao">Campanhas <button data-novo-est="campanha">+ Campanha</button></div>
    ${camp.length ? `<div class="mk-lista">${camp.map(c => { const n = LISTA.filter(p => p.campanha_id === c.id).length; return `<button class="mk-lin" data-est="${c.id}"><i style="background:${ativa(c) ? 'var(--dourado)' : 'var(--tinta-3)'}"></i><span class="t">${esc(c.titulo)}<small>${[c.inicio ? dm(c.inicio) + (c.fim ? ' a ' + dm(c.fim) : '') : '', n + ' post' + (n === 1 ? '' : 's')].filter(Boolean).join(' · ')}</small></span><span class="tag ${ativa(c) ? 'ouro' : ''}">${ativa(c) ? 'Ativa' : 'Encerrada'}</span></button>`; }).join('')}</div>` : '<div class="vazio">Quando houver uma ação específica (lançamento, temporada, promoção da Gestão de Milhas), crie a campanha e ligue os posts a ela.</div>'}
    <div class="secao">Documento da marca</div>
    ${DOCS.map(([ch, t, d]) => { const x = EST.find(e => e.chave === ch); return `<div class="mk-doc"><h3>${t}<button data-doc="${ch}">${x && x.descricao ? 'Editar' : 'Escrever'} ›</button></h3>${x && x.descricao ? `<p>${esc(x.descricao)}</p>` : `<p class="v">${d}</p>`}</div>`; }).join('')}`;
}

/* ---------- formulário do post ---------- */
function formPost(P) {
  const { esc, campo } = X, nova = ED === 'nova';
  const base = nova ? { titulo: '', formato: 'reels', status: 'ideia', conta: FCONTA || 'maktub', collab: [], responsavel_id: X.COORD ? null : X.meuId } : LISTA.find(x => x.id === ED);
  if (!base) { ED = null; return tela(P, X); }
  const p = { ...base, ...(PRE || {}) };
  const pode = (s) => s === 'publicado' || X.ADMIN || !exigir() || ['ideia', ...EM_PRODUCAO, 'aprovacao'].includes(s) || base.aprovado_em || base.status === s;
  const marketing = TIME.filter(t => t.user_id);
  // vídeo com roteiro do Notion: as falas aparecem no topo, separadas do resto, para quem vai gravar
  const FL = !nova && ehVideo(base) && temRoteiro(base) ? lerFalas(base.obs) : null;
  P.innerHTML = `<button class="voltar" id="mkVoltarF">‹ Marketing</button><h1 class="titulo" style="margin-top:6px">${nova ? (p.status === 'ideia' ? 'Nova <em>ideia</em>' : 'Novo <em>post</em>') : 'Editar <em>post</em>'}</h1>
    ${!nova && base.ajuste && EM_PRODUCAO.includes(base.status) ? `<div class="mk-ajuste"><b>Ajuste pedido:</b> ${esc(base.ajuste)}</div>` : ''}
    ${!nova && base.aprovado_em ? `<div class="sub">Aprovado por ${esc(primeiro(nomeT(base.aprovado_por)) || 'administrador')} em ${new Date(base.aprovado_em).toLocaleDateString('pt-BR')}.</div>` : ''}
    ${FL ? secFalas(base, FL) : ''}
    <div class="seg" id="mkAbasF">${[['geral', 'Geral'], ['briefing', 'Briefing'], ['arquivos', 'Arquivos e postagem']].map(([k, n], i) => `<button type="button" data-aba="${k}" class="${i ? '' : 'on'}">${n}</button>`).join('')}</div>
    <form class="bloco form" id="mkF" novalidate style="--kc:${contaCor(p)}">
      <div data-tab="geral">
      ${campo('titulo', 'Título ou tema do post', p.titulo, 'text', 'maxlength="160"')}
      <div class="fl"><span>Conta do Instagram</span><div class="mk-fmts">${CONTAS.map(([k, n, c]) => `<label style="--c:${c}"><input type="radio" name="conta" value="${k}" ${contaDe(p) === k ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div></div>
      <div class="fl"><span>Collab com</span><div class="mk-fmts">${COLLAB.map(([k, n]) => `<label style="--c:var(--kc)"><input type="checkbox" name="collab" value="${k}" ${(p.collab || []).includes(k) ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div></div>
      <div class="fl"><span>Tipo de conteúdo</span><div class="mk-fmts">${[['1', 'Vídeo'], ['0', 'Estático']].map(([v, n]) => `<label style="--c:var(--kc)"><input type="radio" name="video" value="${v}" ${(ehVideo(p) ? '1' : '0') === v ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div></div>
      <div class="fl"><span>Formato no Instagram</span><div class="mk-fmts">${Object.entries(FMT).map(([k, [n]]) => `<label style="--c:var(--kc)"><input type="radio" name="formato" value="${k}" ${p.formato === k ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div></div>
      <div class="fl" id="mkReelsTipo"><span>Tipo de Reels</span><div class="mk-fmts">${[['0', 'Reels normal'], ['1', 'Reels teste']].map(([v, n]) => `<label style="--c:var(--kc)"><input type="radio" name="reels_teste" value="${v}" ${(p.reels_teste ? '1' : '0') === v ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div></div>
      <label class="fl"><span>Etapa</span><select name="status"></select></label>
      <div class="duas-col">${campo('data_prevista', 'Data de publicação', p.data_prevista, 'date')}${campo('hora', 'Horário', p.hora, 'time')}</div>
      <label class="fl"><span id="mkRespRot">${ehVideo(p) ? 'Quem faz o roteiro' : 'Quem faz a arte'}</span><select name="responsavel_id"><option value="">Ninguém definido</option>${marketing.map(t => `<option value="${t.user_id}" ${p.responsavel_id === t.user_id ? 'selected' : ''}>${esc(t.nome)}</option>`).join('')}</select></label>
      <div class="fl"><span>Quem grava (pode marcar mais de uma pessoa)</span><div class="mk-fmts">${marketing.map(t => `<label style="--c:var(--kc)"><input type="checkbox" name="gravacao_equipe" value="${t.user_id}" ${equipeG(p).includes(t.user_id) ? 'checked' : ''}><span>${esc(t.nome)}</span></label>`).join('') || '<span class="sub">Ninguém da equipe cadastrado.</span>'}</div></div>
      <div class="duas-col">${campo('gravacao_data', 'Gravar até', p.gravacao_data, 'date')}<span></span></div>
      ${equipeG(p).length ? `<div class="sub" style="margin:-4px 0 8px">${p.gravado_em ? 'Gravado em ' + dm(String(p.gravado_em).slice(0, 10)) + '.' : 'Gravação pendente. Quem foi escalado vê no app e marca quando gravar.'}</div>` : ''}
      ${TEM_EDICAO() ? `<label class="fl" id="mkEdita"><span>Quem edita</span><select name="edicao_por"><option value="">Ninguém escalado</option>${marketing.map(t => `<option value="${t.user_id}" ${p.edicao_por === t.user_id ? 'selected' : ''}>${esc(t.nome)}</option>`).join('')}</select></label>` : ''}
      <label class="fl"><span>Quem posta</span><select name="postagem_por"><option value="">Ninguém escalado</option>${marketing.map(t => `<option value="${t.user_id}" ${p.postagem_por === t.user_id ? 'selected' : ''}>${esc(t.nome)}</option>`).join('')}</select></label>
      ${p.postagem_por && p.status !== 'publicado' ? '<div class="sub" style="margin:-4px 0 8px">A pessoa vê o post em "Para você postar" e recebe uma notificação no celular 2 horas antes do horário (sem horário definido, às 8h do dia). Depois de postar, ela mesma toca em Já postei e cola o link do Instagram.</div>' : ''}
      <div class="duas-col">
        <label class="fl"><span>Pilar</span><select name="pilar_id"><option value="">Nenhum</option>${pilares().map(pl => `<option value="${pl.id}" ${p.pilar_id === pl.id ? 'selected' : ''}>${esc(pl.titulo)}</option>`).join('')}</select></label>
        <label class="fl"><span>Campanha</span><select name="campanha_id"><option value="">Nenhuma</option>${campanhas().filter(c => c.ativo || c.id === p.campanha_id).map(c => `<option value="${c.id}" ${p.campanha_id === c.id ? 'selected' : ''}>${esc(c.titulo)}</option>`).join('')}</select></label>
      </div>
      </div>
      <div data-tab="briefing" hidden>
      <div class="sub" style="margin-top:0">O que é o post e em que ele deve se inspirar.</div>
      ${ehVideo(p) && !(base.id && temRoteiro(base)) ? '<div class="mk-faviso">Falta o roteiro. O vídeo só aparece para quem grava depois que as falas estiverem escritas no modelo.</div><button type="button" class="sec" id="mkModelo" style="width:100%;margin:10px 0">Usar o modelo de roteiro</button>' : ''}
      <label class="fl"><span>${ehVideo(p) ? 'Roteiro e descrição' : 'Descrição'}</span><textarea name="obs" rows="${ehVideo(p) ? 14 : 6}" placeholder="Do que se trata o post, mensagem principal, o que precisa aparecer">${esc(p.obs || '')}</textarea></label>
      ${campo('link_referencia', 'Post de referência (link)', p.link_referencia, 'url', 'placeholder="https://www.instagram.com/..."')}
      ${p.link_referencia ? `<div class="mk-links" style="margin-top:-4px"><a href="${esc(urlOk(p.link_referencia))}" target="_blank" rel="noopener">Abrir referência ›</a></div>` : ''}
      ${campo('link_bruto', 'Material bruto (link da pasta)', p.link_bruto, 'url', 'placeholder="https://drive.google.com/..."')}
      ${p.link_bruto ? `<div class="mk-links" style="margin-top:-4px"><a href="${esc(urlOk(p.link_bruto))}" target="_blank" rel="noopener">Abrir material bruto ›</a></div>` : ''}
      </div>
      <div data-tab="arquivos" hidden>
      <div class="sub" style="margin-top:0">Tudo o que a pessoa precisa na hora de postar.</div>
      ${campo('link_arquivo', 'Pasta de arquivos (link da pasta do post no Drive)', p.link_arquivo, 'url', 'placeholder="https://drive.google.com/..."')}
      ${p.link_arquivo ? `<div class="mk-links" style="margin-top:-4px"><a href="${esc(urlOk(p.link_arquivo))}" target="_blank" rel="noopener">Abrir pasta ›</a></div>` : ''}
      <label class="fl"><span>Legenda</span><textarea name="legenda" rows="5">${esc(p.legenda || '')}</textarea></label>
      <label class="fl"><span>Como postar</span><textarea name="instrucoes_post" rows="5" placeholder="Ordem das fotos, capa, música, marcações, hashtags, localização, colaboração...">${esc(p.instrucoes_post || '')}</textarea></label>
      <div id="mkPub">${PRE && PRE.status === 'publicado' && !nova ? `<div class="mk-qual">Marcando como postado: <b>${esc(p.titulo)}</b></div>` : ''}${campo('link_post', 'Link do post no Instagram', p.link_post, 'url', 'placeholder="https://www.instagram.com/..."')}
        ${campo('publicado_em', 'Publicado em', p.publicado_em || (p.status === 'publicado' ? hoje() : ''), 'date')}</div>
      </div>
      <div class="mk-salvar" style="bottom:calc(${navVisivel() ? 'var(--barra-h)' : '0px'} + env(safe-area-inset-bottom))"><div class="mk-msg" id="mkMsg" hidden></div><button class="zap grande" type="submit" id="mkSalvar">${nova ? 'Salvar' : 'Salvar alterações'}</button></div>
      ${!nova ? '<button class="sec grande" type="button" id="mkExcluir" style="margin-top:10px;width:100%">Excluir post</button>' : ''}
    </form>`;
  if (FL) ligarFalas(base, FL);
  const f = document.getElementById('mkF'), el = f.elements;
  // modelo entra em cima do que já estava escrito, sem apagar nada
  if (document.getElementById('mkModelo')) document.getElementById('mkModelo').onclick = (ev) => { if (/^CENA 1/m.test(el.obs.value)) return; el.obs.value = MODELO_ROTEIRO + el.obs.value; ev.target.hidden = true; el.obs.dispatchEvent(new Event('input', { bubbles: true })); el.obs.focus(); el.obs.setSelectionRange(0, 0); el.obs.scrollTop = 0; };
  // carrossel, foto e stories são da Jéssica do começo ao fim: já nascem com ela (dá para trocar)
  const daJessica = () => { const j = TIME.find(t => t.user_id && /^j[eé]ssica/i.test(t.nome || '')); if (!nova || !j || f.querySelector('[name=formato]:checked').value === 'reels') return; if (!el.responsavel_id.value) el.responsavel_id.value = j.user_id; if (!el.postagem_por.value) el.postagem_por.value = j.user_id; };
  f.querySelectorAll('[name=formato]').forEach(r => r.addEventListener('change', daJessica));
  let fmtAnt = p.formato;
  const vidSel = () => (f.querySelector('[name=video]:checked') || {}).value === '1';
  const marcarVid = (on) => { const r = f.querySelector(`[name=video][value="${on ? 1 : 0}"]`); if (r) r.checked = true; };
  let ABA_F = 'geral';
  const abaF = (k) => { ABA_F = k; f.querySelectorAll('[data-tab]').forEach(d => { d.hidden = d.dataset.tab !== k; }); document.querySelectorAll('#mkAbasF button').forEach(b => b.classList.toggle('on', b.dataset.aba === k)); };
  document.querySelectorAll('#mkAbasF button').forEach(b => b.onclick = () => abaF(b.dataset.aba));
  const etapas = () => {
    const vid = vidSel(), atual = el.status.value || p.status;
    const L = vid ? ETAPAS_VIDEO : ETAPAS_ARTE;
    const sel = L.includes(atual) ? atual : (atual === 'gravacao' || atual === 'edicao' ? 'producao' : L[0]);
    el.status.innerHTML = L.map(k => `<option value="${k}" ${sel === k ? 'selected' : ''} ${pode(k) ? '' : 'disabled'}>${k === 'agendado' ? 'Aprovado e agendado' : stNome({ video: vid }, k)}${pode(k) ? '' : ' (precisa de aprovação)'}</option>`).join('');
  };
  etapas();
  f.querySelectorAll('[name=formato]').forEach(r => r.addEventListener('change', () => { const novo = f.querySelector('[name=formato]:checked').value; if ((novo === 'reels') !== (fmtAnt === 'reels')) marcarVid(novo === 'reels'); fmtAnt = novo; etapas(); }));
  f.querySelectorAll('[name=video]').forEach(r => r.addEventListener('change', etapas));
  const mostrar = () => {
    const st = el.status.value, fmt = f.querySelector('[name=formato]:checked').value;
    document.getElementById('mkPub').hidden = st !== 'publicado';
    document.getElementById('mkReelsTipo').hidden = fmt !== 'reels';
    if (document.getElementById('mkEdita')) document.getElementById('mkEdita').hidden = !vidSel();
    document.getElementById('mkRespRot').textContent = vidSel() ? 'Quem faz o roteiro' : 'Quem faz a arte';
    if (st === 'publicado' && !el.publicado_em.value) el.publicado_em.value = hoje();
  };
  mostrar(); f.addEventListener('change', mostrar);
  f.querySelectorAll('[name=conta]').forEach(r => r.addEventListener('change', () => f.style.setProperty('--kc', contaCor({ conta: r.value }))));
  document.getElementById('mkVoltarF').onclick = () => fecharPost();
  const idR = nova ? null : base.id;
  // rascunho no celular: guarda a cada digitação; ao abrir de novo o mesmo post, devolve o que não foi salvo
  const guardar = () => { clearTimeout(T_RASC); T_RASC = setTimeout(() => { try { localStorage.setItem(RASC(idR), JSON.stringify({ em: Date.now(), base: carimbo(base), aba: ABA_F, v: valores(f) })); } catch (_) {} }, 300); };
  const naoSalvo = () => { msg('Você tem alterações que ainda não foram salvas.', 'aguarda'); };
  f.addEventListener('input', () => { guardar(); naoSalvo(); });
  f.addEventListener('change', () => { guardar(); naoSalvo(); });
  const r0 = lerRasc(idR);
  if (r0 && r0.v && r0.base === carimbo(base)) {
    aplicar(f, r0.v, etapas); mostrar(); abaF(r0.aba || 'geral');
    f.style.setProperty('--kc', contaCor({ conta: (f.querySelector('[name=conta]:checked') || {}).value }));
    f.insertAdjacentHTML('beforebegin', `<div class="mk-rasc" id="mkRasc">Voltou o que você tinha preenchido e não salvou (${new Date(r0.em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}). Confira e toque em Salvar.<button type="button" id="mkRascX">Descartar</button></div>`);
    document.getElementById('mkRascX').onclick = () => { apagarRasc(idR); X.limpo && X.limpo(); formPost(P); };
    naoSalvo(); X.preenchido && X.preenchido(f);
  } else if (r0) apagarRasc(idR);
  // "Já postei": abre direto na aba do link do Instagram e conta como alteração (se sair sem salvar, o app avisa)
  if (!nova && PRE && PRE.status && PRE.status !== base.status && !(r0 && r0.base === carimbo(base))) {
    if (PRE.status === 'publicado') { abaF('arquivos'); setTimeout(() => { const l = el.link_post; if (l) { l.scrollIntoView({ block: 'center' }); l.focus(); } }, 50); }
    naoSalvo(); X.preenchido && X.preenchido(f);
  }
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const v = (n) => (el[n].value || '').trim() || null;
    const equipe = [...f.querySelectorAll('[name=gravacao_equipe]:checked')].map(c => c.value);
    const fmtSel = f.querySelector('[name=formato]:checked').value;
    const reg = { titulo: v('titulo'), formato: f.querySelector('[name=formato]:checked').value, status: el.status.value, video: vidSel(), data_prevista: v('data_prevista'), hora: v('hora'),
      pilar_id: v('pilar_id'), campanha_id: v('campanha_id'), responsavel_id: v('responsavel_id'), gravacao_equipe: equipe, gravacao_por: equipe[0] || null, postagem_por: v('postagem_por'), gravacao_data: v('gravacao_data'), legenda: v('legenda'), link_arquivo: v('link_arquivo'),
      link_post: v('link_post'), publicado_em: el.status.value === 'publicado' ? v('publicado_em') : null, obs: v('obs'), link_referencia: v('link_referencia'), link_bruto: v('link_bruto'), instrucoes_post: v('instrucoes_post'),
      ...(TEM_EDICAO() ? { edicao_por: vidSel() ? v('edicao_por') : null } : {}),
      conta: (f.querySelector('[name=conta]:checked') || {}).value || 'maktub', collab: [...f.querySelectorAll('[name=collab]:checked')].map(c => c.value), reels_teste: fmtSel === 'reels' && (f.querySelector('[name=reels_teste]:checked') || {}).value === '1' };
    if (!reg.titulo) { abaF('geral'); msg('Escreva o título do post.', 'erro'); el.titulo.focus(); return; }
    if (reg.status === 'gravacao' && !equipe.length) { abaF('geral'); msg('Escolha quem grava antes de mandar para a gravação.', 'erro'); return; }
    for (const [k, nome, aba] of LINKS) {
      if (!reg[k]) continue;
      const u = urlOk(reg[k]);
      if (!pareceLink(u)) { abaF(aba); erroCampo(el[k], 'Esse link não abre. No Drive ou no Instagram, toque em Copiar link e cole aqui.'); msg(`${nome} precisa de correção.`, 'erro'); return; }
      reg[k] = u; el[k].value = u;
    }
    if (reg.status === 'aprovacao' && base.status !== 'aprovacao') reg.ajuste = null;
    msg('Salvando...', 'aguarda');
    const r = await salvar(nova ? null : base.id, reg);
    if (!r) return;
    apagarRasc(idR); X.limpo && X.limpo();
    X.aviso(nova ? (reg.status === 'ideia' ? 'Ideia guardada.' : 'Post criado.') : 'Post atualizado.'); fecharPost();
  };
  function erroCampo(i, t) {
    const l = i.closest('label'); let e = l.nextElementSibling;
    if (!e || !e.classList.contains('mk-erro')) { l.insertAdjacentHTML('afterend', '<div class="mk-erro"></div>'); e = l.nextElementSibling; }
    e.textContent = t; i.classList.add('mk-campo-erro'); i.focus(); i.scrollIntoView({ block: 'center' });
    i.addEventListener('input', () => { e.remove(); i.classList.remove('mk-campo-erro'); }, { once: true });
  }
  function msg(t, tipo) { const m = document.getElementById('mkMsg'); if (!m) return; m.textContent = t; m.className = 'mk-msg ' + (tipo || ''); m.hidden = !t; }
  if (document.getElementById('mkExcluir')) document.getElementById('mkExcluir').onclick = async () => {
    const b = document.getElementById('mkExcluir');
    if (!await pergunta('Excluir este post?\n\nNão dá para desfazer.', { sim: 'Excluir', perigo: true })) return;
    CONF = null;
    const { error } = await X.sb.from('marketing_posts').delete().eq('id', base.id);
    if (error) { X.aviso('Não excluiu: ' + error.message); return; }
    LISTA = LISTA.filter(x => x.id !== base.id); apagarRasc(base.id); X.limpo && X.limpo(); X.aviso('Post excluído.'); fecharPost();
  };
}
const navVisivel = () => { const n = document.getElementById('nav'); return !!n && !n.hidden; };

/* ---------- seção Falas e teleprompter ---------- */
let FALA_Q = ''; // pessoa escolhida no filtro; vale para a lista e para o teleprompter
// trecho entre colchetes ainda precisa ser preenchido na hora de gravar: aparece destacado
const marcaCol = (s) => X.esc(s).replace(/\[[^\]\n]*\]/g, (m) => `<mark class="mk-col">${m}</mark>`);
const textoFala = (f) => f.texto + (f.alt ? `\n${f.alt.rotulo}: ${f.alt.texto}` : '');
function secFalas(p, r) {
  const { esc } = X;
  if (!r.ok) return `<section class="mk-falas" id="mkFalas"><div class="secao">Falas</div><div class="mk-faviso">Não consegui separar as falas deste roteiro. Abaixo, o roteiro completo.</div><div class="mk-frot">${esc(p.obs)}</div></section>`;
  if (FALA_Q && !r.pessoas.includes(FALA_Q)) FALA_Q = '';
  return `<section class="mk-falas" id="mkFalas">
    <div class="secao">Falas <button type="button" data-fcop="todas">Copiar todas</button></div>
    <div class="mk-fmts" id="mkFq" role="radiogroup" aria-label="Destacar as falas de">${[['', 'Todos'], ...r.pessoas.map(n => [n, n])].map(([k, n]) => `<label style="--c:var(--verde)"><input type="radio" name="mkfq" value="${esc(k)}" ${FALA_Q === k ? 'checked' : ''}><span>${esc(n)}</span></label>`).join('')}</div>
    <ol class="mk-fl">${r.falas.map((f, k) => `<li class="mk-f${FALA_Q && FALA_Q !== f.quem ? ' esm' : ''}" data-quem="${esc(f.quem)}">
      <div class="mk-ft"><span>Cena ${f.cena}</span><button type="button" data-fcop="${k}" aria-label="Copiar a fala da cena ${f.cena}">Copiar</button></div>
      <b>${esc(f.quem)}</b><p>${marcaCol(f.texto)}</p>${f.alt ? `<p class="alt"><small>${esc(f.alt.rotulo)}</small>${marcaCol(f.alt.texto)}</p>` : ''}</li>`).join('')}</ol>
    <button type="button" class="sec grande" id="mkTp">Gravar com teleprompter</button>
  </section>`;
}
function ligarFalas(p, r) {
  const s = document.getElementById('mkFalas'); if (!s || !r.ok) return;
  const copiar = async (t, ok) => { try { await navigator.clipboard.writeText(t); X.aviso(ok); } catch (_) { prompt('Copie o texto:', t); } };
  s.querySelectorAll('[data-fcop]').forEach(b => b.onclick = () => {
    const k = b.dataset.fcop;
    if (k === 'todas') copiar(r.falas.map(f => `Cena ${f.cena}, ${f.quem}: ${textoFala(f)}`).join('\n\n'), 'Todas as falas copiadas.');
    else copiar(textoFala(r.falas[+k]), 'Fala copiada.');
  });
  s.querySelectorAll('[name=mkfq]').forEach(i => i.onchange = () => {
    FALA_Q = i.value;
    s.querySelectorAll('.mk-f').forEach(li => li.classList.toggle('esm', !!FALA_Q && li.dataset.quem !== FALA_Q));
  });
  document.getElementById('mkTp').onclick = () => abrirTp(r);
}

/* Teleprompter: tela cheia por cima do app (presa ao body, então nenhuma atualização da tela fecha),
   só com as falas. Tocar no texto pausa e retoma; a tela do celular fica acesa enquanto está aberto. */
const TP_TAM = [28, 36, 48, 64], TP_VEL = [0.5, 0.65, 0.8, 0.9, 1, 1.15, 1.3, 1.5, 1.75, 2];
function abrirTp(r) {
  if (document.querySelector('.mk-tp')) return;
  const { esc } = X;
  const L = r.falas.filter(f => !FALA_Q || f.quem === FALA_Q);
  let cfg = {}; try { cfg = JSON.parse(localStorage.getItem('mk_tp') || '{}') || {}; } catch (_) {}
  let ti = TP_TAM.includes(cfg.f) ? TP_TAM.indexOf(cfg.f) : (innerWidth >= 900 ? 2 : 1);
  let vi = Number.isInteger(cfg.v) && cfg.v >= 0 && cfg.v < TP_VEL.length ? cfg.v : 4;
  const quieto = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const d = document.createElement('div');
  d.className = 'mk-tp'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-label', 'Teleprompter');
  d.innerHTML = `
    <div class="mk-tp-topo">
      <button type="button" class="sair" data-tp="sair">Sair</button>
      <div class="mk-tp-aj">
        <div class="g"><span>Letra</span><button type="button" data-tp="f-" aria-label="Letra menor" class="a1">A</button><button type="button" data-tp="f+" aria-label="Letra maior" class="a2">A</button></div>
        <div class="g"><span class="vn"></span><button type="button" data-tp="v-" aria-label="Mais devagar">−</button><button type="button" data-tp="v+" aria-label="Mais rápido">+</button></div>
      </div>
    </div>
    <div class="mk-tp-meio">
      <div class="mk-tp-rolo" tabindex="0" aria-label="Falas. Toque para pausar ou continuar">
        <div class="esp i"></div>
        ${L.map((f, k) => `<section data-k="${k}"><div class="q">Cena ${f.cena} · ${esc(f.quem)}</div><p>${marcaCol(f.texto)}</p>${f.alt ? `<p class="alt"><small>${esc(f.alt.rotulo)}</small>${marcaCol(f.alt.texto)}</p>` : ''}</section>`).join('')}
        <div class="esp f"><span>Fim das falas</span></div>
      </div>
      <div class="mk-tp-guia" aria-hidden="true"></div>
    </div>
    <div class="mk-tp-pe">
      <button type="button" data-tp="ant" aria-label="Cena anterior">‹ Cena</button>
      <div class="st" aria-live="polite"></div>
      <button type="button" data-tp="prox" aria-label="Próxima cena">Cena ›</button>
    </div>`;
  document.body.appendChild(d);
  const rolo = d.querySelector('.mk-tp-rolo'), st = d.querySelector('.st'), secs = [...rolo.querySelectorAll('section')];
  const raiz = document.documentElement, ovAnt = raiz.style.overflow; raiz.style.overflow = 'hidden';
  let aberto = true, rodando = false, fim = false, pos = 0, ult = 0, raf = 0, cont = 0, tCont = null, wl = null;
  const linha = () => Math.round(rolo.clientHeight * 0.3); // a linha de leitura fica a 30% do alto
  const medir = () => { rolo.querySelector('.esp.i').style.height = linha() + 'px'; rolo.querySelector('.esp.f').style.height = (rolo.clientHeight - linha()) + 'px'; };
  const maxPos = () => Math.max(0, rolo.scrollHeight - rolo.clientHeight);
  const guardar = () => { try { localStorage.setItem('mk_tp', JSON.stringify({ f: TP_TAM[ti], v: vi })); } catch (_) {} };
  const status = () => {
    st.textContent = fim ? 'Fim. Toque para voltar ao começo.' : cont ? `Começa em ${cont}` : rodando ? 'Toque para pausar' : pos > 0 ? 'Pausado. Toque para continuar.' : 'Toque no texto para começar';
    d.querySelector('.vn').textContent = 'Velocidade ' + (vi + 1);
  };
  const atual = () => { const y = rolo.scrollTop + linha() + 4; let k = 0; secs.forEach((s, j) => { if (s.offsetTop <= y) k = j; }); return k; };
  const passo = (t) => {
    if (!rodando) return;
    const dt = ult ? Math.min(0.1, (t - ult) / 1000) : 0; ult = t;
    // velocidade em pixels por segundo, proporcional ao tamanho da letra
    pos = Math.min(maxPos(), pos + 40 * TP_VEL[vi] * (TP_TAM[ti] / 36) * dt);
    rolo.scrollTop = pos;
    if (pos >= maxPos() - 0.5) { parar(); fim = true; status(); return; }
    raf = requestAnimationFrame(passo);
  };
  const iniciar = () => { rodando = true; fim = false; ult = 0; status(); raf = requestAnimationFrame(passo); };
  function parar() { rodando = false; cancelAnimationFrame(raf); clearInterval(tCont); cont = 0; status(); }
  const irPara = (k) => { if (!secs[k]) return; pos = Math.min(maxPos(), Math.max(0, secs[k].offsetTop - linha())); rolo.scrollTop = pos; fim = false; status(); };
  const alternar = () => {
    if (fim) { irPara(0); return; }
    if (rodando || cont) { parar(); return; }
    if (pos > 0) { iniciar(); return; }
    cont = 3; status(); // contagem curta antes da primeira rolada
    tCont = setInterval(() => { cont--; if (cont <= 0) { clearInterval(tCont); cont = 0; iniciar(); } else status(); }, 1000);
  };
  const anterior = () => { const k = atual(); irPara(rolo.scrollTop - (secs[k].offsetTop - linha()) > 24 ? k : Math.max(0, k - 1)); };
  const proxima = () => irPara(Math.min(secs.length - 1, atual() + 1));
  const letra = (n) => { const k = atual(); ti = Math.max(0, Math.min(TP_TAM.length - 1, ti + n)); rolo.style.setProperty('--tpf', TP_TAM[ti] + 'px'); medir(); irPara(k); guardar(); };
  const veloc = (n) => { vi = Math.max(0, Math.min(TP_VEL.length - 1, vi + n)); guardar(); status(); };
  const pedirTela = async () => { try { if ('wakeLock' in navigator && !document.hidden && !wl) { wl = await navigator.wakeLock.request('screen'); wl.addEventListener('release', () => { wl = null; }); } } catch (_) { wl = null; } };
  const vis = () => { if (document.hidden) parar(); else pedirTela(); };
  const tecla = (e) => {
    if ((e.key === ' ' || e.key === 'Enter') && e.target.closest && e.target.closest('button')) return;
    const a = { ' ': alternar, Escape: () => sair(), ArrowDown: proxima, PageDown: proxima, ArrowUp: anterior, PageUp: anterior, '+': () => veloc(1), '=': () => veloc(1), '-': () => veloc(-1) }[e.key];
    if (a) { e.preventDefault(); a(); }
  };
  const naRolagem = () => { if (Math.abs(rolo.scrollTop - pos) > 2) { pos = rolo.scrollTop; if (!rodando) { fim = false; status(); } } }; // dedo arrastando o texto
  function fechar() {
    if (!aberto) return; aberto = false;
    parar(); try { if (wl) wl.release(); } catch (_) {} wl = null;
    document.removeEventListener('keydown', tecla); document.removeEventListener('visibilitychange', vis);
    removeEventListener('resize', medir); removeEventListener('popstate', fechar);
    if (window.fecharCamada === porVoltar) window.fecharCamada = null;
    raiz.style.overflow = ovAnt; d.remove();
    const b = document.getElementById('mkTp'); if (b) b.focus({ preventScroll: true });
  }
  const porVoltar = () => { fechar(); return true; };
  // o teleprompter entra no histórico: o voltar do celular fecha o teleprompter e fica no card
  function sair() { if (history.state && history.state.mkTp) history.back(); else fechar(); }
  history.pushState({ ...(history.state || {}), mkTp: 1 }, '', location.href);
  window.fecharCamada = porVoltar; addEventListener('popstate', fechar);
  d.querySelector('[data-tp=sair]').onclick = sair;
  d.querySelector('[data-tp="f-"]').onclick = () => letra(-1);
  d.querySelector('[data-tp="f+"]').onclick = () => letra(1);
  d.querySelector('[data-tp="v-"]').onclick = () => veloc(-1);
  d.querySelector('[data-tp="v+"]').onclick = () => veloc(1);
  d.querySelector('[data-tp=ant]').onclick = anterior;
  d.querySelector('[data-tp=prox]').onclick = proxima;
  rolo.addEventListener('click', alternar);
  rolo.addEventListener('scroll', naRolagem, { passive: true });
  document.addEventListener('keydown', tecla); document.addEventListener('visibilitychange', vis); addEventListener('resize', medir);
  if (quieto) d.classList.add('quieto');
  rolo.style.setProperty('--tpf', TP_TAM[ti] + 'px'); medir(); status(); pedirTela();
  rolo.focus({ preventScroll: true });
}
// valores do formulário para o rascunho (escolhas e caixas viram listas)
function valores(f) {
  const v = {};
  [...f.elements].forEach(e => { if (!e.name) return; if (e.type === 'radio') { if (e.checked) v[e.name] = e.value; } else if (e.type === 'checkbox') { v[e.name] = v[e.name] || []; if (e.checked) v[e.name].push(e.value); } else v[e.name] = e.value; });
  return v;
}
// devolve o rascunho: primeiro as escolhas (definem as etapas possíveis), depois textos e listas
function aplicar(f, v, etapas) {
  const campos = (n) => f.querySelectorAll(`[name="${n}"]`);
  Object.entries(v).forEach(([n, x]) => campos(n).forEach(i => { if (i.type === 'radio') i.checked = i.value === x; else if (i.type === 'checkbox') i.checked = [].concat(x || []).includes(i.value); }));
  etapas();
  Object.entries(v).forEach(([n, x]) => campos(n).forEach(i => { if (i.type !== 'radio' && i.type !== 'checkbox' && typeof x === 'string') i.value = x; }));
}
async function salvar(id, reg) {
  const b = document.getElementById('mkSalvar'); if (b) b.disabled = true;
  const r = id ? await X.sb.from('marketing_posts').update(reg).eq('id', id).select().single() : await X.sb.from('marketing_posts').insert(reg).select().single();
  if (b) b.disabled = false;
  if (r.error) {
    const t = /aprovação/.test(r.error.message) ? r.error.message : 'Não salvou: ' + r.error.message;
    X.aviso(t);
    const m = document.getElementById('mkMsg'); if (m) { m.textContent = t + ' O que você preencheu continua aqui; tente salvar de novo.'; m.className = 'mk-msg erro'; m.hidden = false; }
    return null;
  }
  if (id) LISTA[LISTA.findIndex(x => x.id === id)] = r.data; else LISTA.push(r.data);
  return r.data;
}

/* ---------- formulário de pilar, campanha e documento ---------- */
function formEst(P) {
  const { esc, campo } = X;
  const doc = DOCS.find(d => d[0] === ED_EST.chave);
  const nova = !ED_EST.id;
  const e = nova ? { tipo: ED_EST.tipo, titulo: doc ? doc[1] : '', cor: CORES[pilares().length % CORES.length], ativo: true, chave: ED_EST.chave || null, descricao: '' } : est(ED_EST.id);
  if (!e) { ED_EST = null; return tela(P, X); }
  const rot = { pilar: 'pilar', campanha: 'campanha', documento: 'documento' }[e.tipo];
  P.innerHTML = `<button class="voltar" id="mkVoltarE">‹ Estratégia</button><h1 class="titulo" style="margin-top:6px">${doc ? esc(doc[1]) : (nova ? 'Nov' + (e.tipo === 'pilar' ? 'o' : 'a') + ' <em>' + rot + '</em>' : 'Editar <em>' + rot + '</em>')}</h1>
    <form class="bloco form" id="mkE">
      ${doc ? `<div class="sub" style="margin-top:0">${doc[2]}</div>` : campo('titulo', e.tipo === 'pilar' ? 'Nome do pilar' : 'Nome da campanha', e.titulo, 'text', 'required maxlength="80"')}
      <label class="fl"><span>${doc ? 'Texto' : e.tipo === 'pilar' ? 'O que entra nesse pilar' : 'Objetivo e ideia central'}</span><textarea name="descricao" rows="${doc ? 10 : 4}">${esc(e.descricao || '')}</textarea></label>
      ${e.tipo === 'pilar' ? `<div class="fl"><span>Cor</span><div class="mk-cores">${CORES.map(c => `<label style="--c:${c}"><input type="radio" name="cor" value="${c}" ${e.cor === c ? 'checked' : ''}><span></span></label>`).join('')}</div></div>` : ''}
      ${e.tipo === 'campanha' ? `<div class="duas-col">${campo('inicio', 'Início', e.inicio, 'date')}${campo('fim', 'Fim', e.fim, 'date')}</div><label class="fc"><input type="checkbox" name="ativo" ${e.ativo ? 'checked' : ''}><span>Campanha ativa</span></label>` : ''}
      <button class="zap grande" type="submit" style="margin-top:14px;width:100%">Salvar</button>
      ${!nova && !doc ? '<button class="sec grande" type="button" id="mkExcluirE" style="margin-top:10px;width:100%">Excluir</button><div class="sub">Os posts ligados a ele continuam, só ficam sem ' + (e.tipo === 'pilar' ? 'pilar.' : 'campanha.') + '</div>' : ''}
    </form>`;
  const f = document.getElementById('mkE'), el = f.elements;
  document.getElementById('mkVoltarE').onclick = () => { if (!X.sairOk()) return; ED_EST = null; X.limpo(); rerender(); scrollTo(0, 0); };
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const reg = { tipo: e.tipo, descricao: el.descricao.value.trim() || null };
    if (doc) { reg.titulo = doc[1]; reg.chave = doc[0]; } else { reg.titulo = el.titulo.value.trim(); if (!reg.titulo) return; }
    if (e.tipo === 'pilar') { const c = f.querySelector('[name=cor]:checked'); reg.cor = c ? c.value : CORES[0]; if (nova) reg.ordem = pilares().length; }
    if (e.tipo === 'campanha') { reg.inicio = el.inicio.value || null; reg.fim = el.fim.value || null; reg.ativo = el.ativo.checked; }
    const r = nova ? await X.sb.from('marketing_estrategia').insert(reg).select().single() : await X.sb.from('marketing_estrategia').update(reg).eq('id', e.id).select().single();
    if (r.error) { X.aviso('Não salvou: ' + r.error.message); return; }
    if (nova) EST.push(r.data); else EST[EST.findIndex(x => x.id === e.id)] = r.data;
    ED_EST = null; X.aviso('Salvo.'); rerender(); scrollTo(0, 0);
  };
  if (document.getElementById('mkExcluirE')) document.getElementById('mkExcluirE').onclick = async () => {
    const b = document.getElementById('mkExcluirE');
    if (!await pergunta('Excluir este item da estratégia?\n\nNão dá para desfazer.', { sim: 'Excluir', perigo: true })) return;
    CONF = null;
    const { error } = await X.sb.from('marketing_estrategia').delete().eq('id', e.id);
    if (error) { X.aviso('Não excluiu: ' + error.message); return; }
    EST = EST.filter(x => x.id !== e.id);
    LISTA.forEach(p => { if (p.pilar_id === e.id) p.pilar_id = null; if (p.campanha_id === e.id) p.campanha_id = null; });
    ED_EST = null; X.aviso('Excluído.'); rerender();
  };
}

/* ---------- ações ---------- */
async function mudar(id, campos, ok) {
  const { data, error } = await X.sb.from('marketing_posts').update(campos).eq('id', id).select().single();
  if (error) { X.aviso(/aprovação/.test(error.message) ? error.message : 'Não salvou: ' + error.message); return false; }
  LISTA[LISTA.findIndex(x => x.id === id)] = data; X.aviso(ok); rerender(); return true;
}
async function guardarEst(chave, tipo, valores, titulo) {
  const atual = EST.find(e => e.chave === chave);
  const r = atual ? await X.sb.from('marketing_estrategia').update({ valores }).eq('id', atual.id).select().single()
    : await X.sb.from('marketing_estrategia').insert({ tipo, chave, titulo, valores }).select().single();
  if (r.error) { X.aviso('Não salvou: ' + r.error.message); return false; }
  if (atual) EST[EST.findIndex(e => e.id === atual.id)] = r.data; else EST.push(r.data);
  return true;
}

/* ---------- calendário: arrastar o post para outro dia ----------
   Computador: clicar, segurar e soltar no dia. Celular: segurar o dedo ~0,2 s até o post "soltar", depois arrastar.
   Toque rápido continua abrindo o post. Publicado não se move. O prazo de gravação anda os mesmos dias que o post. */
let ARR = null, SUPRIME = 0;
addEventListener('click', (e) => { if (Date.now() < SUPRIME) { e.stopPropagation(); e.preventDefault(); } }, true);
function diasEntre(a, b) { return Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 864e5); }
function moverData(p, novo) {
  if (!p || p.status === 'publicado' || !novo || p.data_prevista === novo) return;
  const campos = { data_prevista: novo };
  let extra = '';
  if (p.gravacao_data && p.data_prevista) {
    campos.gravacao_data = maisDias(p.gravacao_data, diasEntre(p.data_prevista, novo));
    extra = ` Prazo de gravação: ${dm(campos.gravacao_data)}.`;
  }
  // muda na tela na hora; se o banco recusar, volta como estava
  const antes = { data_prevista: p.data_prevista, gravacao_data: p.gravacao_data };
  const i = LISTA.findIndex(x => x.id === p.id);
  LISTA[i] = { ...p, ...campos }; X.aviso(`Data alterada para ${dm(novo)}.${extra}`); rerender();
  X.sb.from('marketing_posts').update(campos).eq('id', p.id).select().single().then(({ data, error }) => {
    const j = LISTA.findIndex(x => x.id === p.id);
    if (error) { if (j >= 0) LISTA[j] = { ...LISTA[j], ...antes }; X.aviso('Não mudou a data: ' + error.message); rerender(); return; }
    if (j >= 0 && data) LISTA[j] = data;
  });
}
function arrastavel(P) {
  const diaSob = (x, y) => { const el = document.elementFromPoint(x, y); const d = el && el.closest('.mk-cm .d[data-dia]'); return d || null; };
  const marcar = (d) => { if (ARR.alvo === d) return; if (ARR.alvo) ARR.alvo.classList.remove('alvo'); ARR.alvo = d; if (d) d.classList.add('alvo'); };
  const comecar = (el, p, x, y) => {
    const f = document.createElement('div'); f.className = 'mk-arr-fantasma'; f.style.background = contaCor(p); f.textContent = p.titulo || 'Post';
    document.body.appendChild(f); el.classList.add('mk-arr-origem'); document.body.classList.add('mk-arrastando');
    Object.assign(ARR, { on: true, f, fw: f.offsetWidth, fh: f.offsetHeight, q: 0 }); if (navigator.vibrate) try { navigator.vibrate(15); } catch (_) {}
    seguir(x, y); loop();
  };
  // a etiqueta segue o dedo por transform (sem recalcular a página); o dia de destino é conferido uma vez por quadro
  const seguir = (x, y) => { ARR.x = x; ARR.y = y; if (ARR.q) return; ARR.q = requestAnimationFrame(() => { if (!ARR || !ARR.on) return; ARR.q = 0;
    const w = ARR.fw / 2 + 8, cx = Math.min(Math.max(ARR.x, w), innerWidth - w);
    ARR.f.style.transform = `translate3d(${cx - ARR.fw / 2}px,${ARR.y - ARR.fh - 18}px,0) rotate(-2deg)`; marcar(diaSob(ARR.x, ARR.y)); }); };
  // perto da borda da tela, rola sozinho (ex.: da lista "Sem data definida" até o calendário)
  const loop = () => { if (!ARR || !ARR.on) return; const m = 80, v = ARR.y < m ? -14 : ARR.y > innerHeight - m - 60 ? 14 : 0; if (v) { scrollBy(0, v); marcar(diaSob(ARR.x, ARR.y)); } requestAnimationFrame(loop); };
  const terminar = (soltar) => {
    if (!ARR) return; const a = ARR; ARR = null; clearTimeout(a.t);
    if (!a.on) return;
    SUPRIME = Date.now() + 400;
    if (a.q) cancelAnimationFrame(a.q); if (soltar) a.alvo = diaSob(a.x, a.y) || a.alvo;
    a.f.remove(); a.el.classList.remove('mk-arr-origem'); document.body.classList.remove('mk-arrastando'); if (a.alvo) a.alvo.classList.remove('alvo');
    if (soltar && a.alvo) moverData(a.p, a.alvo.dataset.dia);
  };
  P.querySelectorAll('[data-p]').forEach(el => {
    const p = LISTA.find(x => String(x.id) === el.dataset.p);
    if (!p || p.status === 'publicado') return;
    el.dataset.arr = '1';
    // mouse e caneta
    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || e.button !== 0) return;
      ARR = { el, p, sx: e.clientX, sy: e.clientY, on: false };
      const mv = (ev) => { if (!ARR) return; if (!ARR.on) { if (Math.hypot(ev.clientX - ARR.sx, ev.clientY - ARR.sy) > 6) comecar(el, p, ev.clientX, ev.clientY); return; } seguir(ev.clientX, ev.clientY); };
      const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel); terminar(true); };
      const cancel = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel); terminar(false); };
      addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', cancel);
    });
    el.addEventListener('dragstart', (e) => e.preventDefault());
    // dedo: segurar para "soltar" o post; mexer antes disso é rolar a tela normalmente
    el.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      ARR = { el, p, sx: t.clientX, sy: t.clientY, x: t.clientX, y: t.clientY, on: false };
      ARR.t = setTimeout(() => { if (ARR && !ARR.on) comecar(el, p, ARR.x, ARR.y); }, 200);
    }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      if (!ARR) return; const t = e.touches[0];
      if (!ARR.on) { ARR.x = t.clientX; ARR.y = t.clientY; if (Math.hypot(t.clientX - ARR.sx, t.clientY - ARR.sy) > 12) { clearTimeout(ARR.t); ARR = null; } return; }
      e.preventDefault(); seguir(t.clientX, t.clientY);
    }, { passive: false });
    el.addEventListener('touchend', (e) => { if (ARR && ARR.on) e.preventDefault(); terminar(true); });
    el.addEventListener('touchcancel', () => terminar(false));
    el.addEventListener('contextmenu', (e) => { if (ARR) e.preventDefault(); });
  });
}

function ligar(P) {
  const q = (s) => P.querySelectorAll(s), by = (id) => document.getElementById(id);
  if (by('mkVoltar')) by('mkVoltar').onclick = () => X.ir('mais');
  q('[data-v]').forEach(b => b.onclick = () => { if (VIEW === b.dataset.v || !X.sairOk()) return; VIEW = b.dataset.v; DIA = null; history.pushState(null, '', endereco()); rerender(); scrollTo(0, 0); });
  q('[data-p]').forEach(b => b.onclick = (ev) => { ev.stopPropagation(); abrirPost(b.dataset.p); });
  q('[data-novo]').forEach(b => b.onclick = () => abrirPost('nova', { status: b.dataset.novo }));
  q('[data-novo-dia]').forEach(b => b.onclick = () => abrirPost('nova', { status: 'producao', data_prevista: b.dataset.novoDia }));
  q('[name=fconta]').forEach(r => r.onchange = () => { FCONTA = r.value; rerender(); });
  q('[name=sofalta]').forEach(r => r.onchange = () => { SO_FALTA = !!r.value; rerender(); });
  q('[data-tf]').forEach(i => i.onchange = () => { const c = i.dataset.campo, v = i.value || null, nome = primeiro(nomeT(v)); escalar(i.dataset.tf, { [c]: v }, c === 'gravacao_data' ? 'Prazo de gravação salvo.' : v ? `Salvo: ${nome} ${{ responsavel_id: 'faz essa parte', edicao_por: 'edita', postagem_por: 'posta' }[c]}.` : 'Salvo: ninguém escalado.'); });
  q('[data-tfg]').forEach(i => i.onchange = () => { const id = i.dataset.tfg, L = [...P.querySelectorAll(`[data-tfg="${id}"]:checked`)].map(x => x.value); escalar(id, { gravacao_equipe: L, gravacao_por: L[0] || null }, L.length ? `Salvo: grava ${L.map(u => primeiro(nomeT(u))).join(' e ')}.` : 'Salvo: ninguém grava.'); });
  q('[data-okrap]').forEach(b => b.onclick = () => { b.disabled = true; aprovarRapido(b.dataset.okrap).finally(() => { b.disabled = false; }); });
  q('[data-desfaz]').forEach(b => b.onclick = () => { const u = ULT; ULT = null; if (u) mudar(u.id, { status: 'aprovacao' }, 'Voltou para aprovação.'); });
  q('[data-depois]').forEach(b => b.onclick = () => depois(b.dataset.depois));
  q('[data-vermais]').forEach(b => b.onclick = () => { VER_MAIS = !VER_MAIS; rerender(); });
  q('[data-rot]').forEach(b => b.onclick = (ev) => { ev.stopPropagation(); abrirPost(b.dataset.p); const t = document.querySelector('#mkAbasF [data-aba="briefing"]'); if (t) t.click(); });
  q('[data-aprovar]').forEach(b => b.onclick = () => passar(b.dataset.aprovar));
  q('[data-passar]').forEach(b => b.onclick = (ev) => { ev.stopPropagation(); passar(b.dataset.passar); });
  q('[data-aj]').forEach(b => b.onclick = () => { AJ = b.dataset.aj; rerender(); const t = by('mkAjTxt'); if (t) t.focus(); });
  q('[data-ajc]').forEach(b => b.onclick = () => { AJ = null; rerender(); });
  q('[data-ajok]').forEach(b => b.onclick = () => { const t = (by('mkAjTxt').value || '').trim(); if (!t) { X.aviso('Escreva o que precisa ajustar.'); return; } AJ = null; { const pp = LISTA.find(x => x.id === b.dataset.ajok) || {}; mudar(b.dataset.ajok, { status: voltaAjuste(pp), ajuste: t }, ehVideo(pp) ? 'Devolvido para a edição com o ajuste.' : 'Devolvido para a criação com o ajuste.'); } });
  q('[data-dia]').forEach(b => b.onclick = () => { DIA = b.dataset.dia; rerender(); });
  q('[data-sdia]').forEach(b => b.onclick = () => { DIA = b.dataset.sdia === DIA || !b.dataset.sdia ? null : b.dataset.sdia; rerender(); });
  q('[data-est]').forEach(b => b.onclick = () => { ED_EST = { id: b.dataset.est }; rerender(); scrollTo(0, 0); });
  q('[data-novo-est]').forEach(b => b.onclick = () => { ED_EST = { tipo: b.dataset.novoEst }; rerender(); scrollTo(0, 0); });
  q('[data-doc]').forEach(b => b.onclick = () => { const x = EST.find(e => e.chave === b.dataset.doc); ED_EST = x ? { id: x.id, chave: x.chave } : { tipo: 'documento', chave: b.dataset.doc }; rerender(); scrollTo(0, 0); });
  if (VIEW === 'calendario') arrastavel(P);
  if (by('mkMes')) by('mkMes').onclick = (e) => { const b = e.target.closest('button'); if (b) { MES = mesMais(MES, +b.dataset.n); DIA = null; rerender(); } };
  if (by('mkExigir')) by('mkExigir').onchange = async (e) => { const ok = await guardarEst('config', 'config', { ...((cfg() || {}).valores || {}), aprovacao: e.target.checked }, 'Configuração do marketing'); if (ok) X.aviso(e.target.checked ? 'Aprovação obrigatória ligada.' : 'Aprovação obrigatória desligada.'); rerender(); };
  if (by('mkMeta')) by('mkMeta').onsubmit = async (ev) => {
    ev.preventDefault(); const el = ev.target.elements, n = (x) => x.value === '' ? null : Math.max(0, Math.round(+x.value));
    if (await guardarEst('meta-' + MES, 'meta', { posts: n(el.posts), reels: n(el.reels) }, 'Meta ' + MES)) { X.aviso('Metas salvas.'); rerender(); }
  };
  q('[name=idfmt]').forEach(r => r.onchange = () => { ID_FMT = r.value; });
  if (by('mkIdOk')) {
    const salvarIdeia = async () => {
      const t = by('mkIdTxt').value.trim(); if (!t) return;
      by('mkIdOk').disabled = true;
      const { data, error } = await X.sb.from('marketing_posts').insert({ titulo: t, formato: ID_FMT, status: 'ideia', responsavel_id: X.meuId }).select().single();
      by('mkIdOk').disabled = false;
      if (error) { X.aviso('Não salvou: ' + error.message); return; }
      LISTA.push(data); X.aviso('Ideia guardada.'); rerender(); const i = document.getElementById('mkIdTxt'); if (i) i.focus();
    };
    by('mkIdOk').onclick = salvarIdeia;
    by('mkIdTxt').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); salvarIdeia(); } };
  }
}
