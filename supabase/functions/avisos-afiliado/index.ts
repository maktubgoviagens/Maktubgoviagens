// Maktub Go: função "avisos-afiliado" (Supabase Edge Function)
// Manda para o celular do afiliado os avisos do Portal do Afiliado que ainda não foram enviados
// (tabela afiliado_avisos: comissão prevista, liberada, paga, meta batida etc.).
// Quem chama é o banco, a cada 5 minutos (agendamento "avisos-afiliado", função afiliado_avisos_ciclo).
// Usa as mesmas chaves de notificação das funções "avisos" e "lembrete-fatura" (VAPID_PUBLIC e VAPID_PRIVATE)
// e a mesma chave interna guardada no banco (avisos_config).
//
// Importante: nas configurações desta função, desligue "Verify JWT". A proteção é a chave interna guardada no banco.

import { createClient } from "jsr:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const SITE = "https://www.maktubgo.com.br";
const env = (k: string) => (Deno.env.get(k) || "").trim();
const resposta = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });

type Aviso = { id: number; pessoa_id: string; titulo: string; texto: string | null; link: string | null; tentativas: number };
type Push = { endpoint: string; pessoa_id: string; p256dh: string; auth: string };

Deno.serve(async (req) => {
  if (req.method !== "POST") return resposta({ ok: false, erro: "Use POST." }, 405);
  const segredo = env("SUPABASE_SERVICE_ROLE_KEY") || env("SB_SECRET_KEY");
  if (!segredo) return resposta({ ok: false, erro: "Falta a chave secreta do projeto." }, 500);
  const sb = createClient(env("SUPABASE_URL") || "https://qzrpvavhgtklacsbhlfi.supabase.co", segredo, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: cfg } = await sb.from("avisos_config").select("chave").eq("id", 1).single();
  if (!cfg || req.headers.get("x-avisos-key") !== cfg.chave) return resposta({ ok: false, erro: "Chave inválida." }, 401);

  const vapidPub = env("VAPID_PUBLIC"), vapidPriv = env("VAPID_PRIVATE");
  if (!vapidPub || !vapidPriv) return resposta({ ok: false, erro: "Faltam VAPID_PUBLIC e VAPID_PRIVATE nos segredos." }, 500);
  webpush.setVapidDetails("mailto:contato@maktubgo.com.br", vapidPub, vapidPriv);

  const { data: av, error } = await sb.from("afiliado_avisos").select("id, pessoa_id, titulo, texto, link, tentativas")
    .is("enviado_em", null).lt("tentativas", 5).order("criado_em").limit(200);
  if (error) return resposta({ ok: false, erro: "Rode o 005-portal-afiliado.sql: " + error.message }, 500);
  const avisos = (av || []) as Aviso[];
  const res = { avisos: avisos.length, push: 0, erros: [] as string[] };
  if (!avisos.length) return resposta(res);

  const pessoas = [...new Set(avisos.map(a => a.pessoa_id))];
  const { data: ps } = await sb.from("afiliado_push").select("endpoint, pessoa_id, p256dh, auth").in("pessoa_id", pessoas);
  const porPessoa = new Map<string, Push[]>();
  for (const s of (ps || []) as Push[]) { if (!porPessoa.has(s.pessoa_id)) porPessoa.set(s.pessoa_id, []); porPessoa.get(s.pessoa_id)!.push(s); }

  for (const a of avisos) {
    const L = porPessoa.get(a.pessoa_id) || [];
    if (!L.length) continue; // sem celular inscrito: o aviso fica só na lista do portal
    let entregues = 0, restantes = L.length;
    const falhas: string[] = [];
    for (const s of L) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify({ title: a.titulo, body: a.texto || "", url: SITE + (a.link && a.link.startsWith("/afiliado") ? a.link : "/afiliado/"), tag: "afiliado:" + a.id }),
          { TTL: 86400, urgency: "normal" });
        entregues++; res.push++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        // inscrição vencida do aparelho (o celular desinstalou ou bloqueou): sai da lista, como no lembrete da fatura
        if (code === 404 || code === 410) { restantes--; await sb.from("afiliado_push").delete().eq("endpoint", s.endpoint); }
        else falhas.push("push " + (code || String(e).slice(0, 80)));
      }
    }
    if (entregues > 0 || restantes === 0) await sb.from("afiliado_avisos").update({ enviado_em: new Date().toISOString(), erro: null }).eq("id", a.id);
    else { await sb.from("afiliado_avisos").update({ tentativas: a.tentativas + 1, erro: falhas.join("; ").slice(0, 500) }).eq("id", a.id); res.erros.push(`${a.id}: ${falhas.join("; ")}`); }
  }
  return resposta(res);
});
