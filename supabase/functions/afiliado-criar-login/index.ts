// Maktub Go: função "afiliado-criar-login" (Supabase Edge Function)
// Primeiro acesso do Portal do Afiliado pelo convite (/afiliado/?convite=TOKEN).
// Confere se o convite vale (existe, não foi usado e não venceu) e cria o login pelo e-mail, já confirmado,
// ou reaproveita o login que já existe com esse e-mail (como em "gestao-cliente-cadastrar").
// Ela NÃO liga o login ao afiliado: a ligação só acontece depois que a pessoa entra no /acesso/
// (senha e código que chega no e-mail dela), pela função afiliado_aceitar_convite do banco.
// Assim ninguém liga ao afiliado um e-mail que não é seu.
// Nada aqui dá acesso ao app da equipe: o app depende só da tabela "equipe".
//
// Importante: nas configurações desta função, desligue "Verify JWT" (quem chama ainda não tem login).
// A proteção é o próprio convite.

import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const env = (k: string) => (Deno.env.get(k) || "").trim();

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, erro: "Use POST." }, 405);
  try {
    const { token, email } = await req.json();
    const tk = String(token || "").trim();
    const mail = String(email || "").trim().toLowerCase();
    if (!/^[a-f0-9]{32,80}$/.test(tk)) return json({ ok: false, erro: "Convite inválido." }, 400);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) return json({ ok: false, erro: "E-mail inválido." }, 400);

    const segredo = env("SUPABASE_SERVICE_ROLE_KEY") || env("SB_SECRET_KEY");
    if (!segredo) return json({ ok: false, erro: "Falta a chave secreta do projeto." }, 500);
    const adm = createClient(env("SUPABASE_URL") || "https://qzrpvavhgtklacsbhlfi.supabase.co", segredo, { auth: { persistSession: false, autoRefreshToken: false } });

    // 1) o convite precisa valer
    const { data: cv } = await adm.from("afiliado_convites").select("pessoa_id, expira_em, usado_em").eq("token", tk).maybeSingle();
    if (!cv || cv.usado_em || new Date(cv.expira_em).getTime() < Date.now()) {
      return json({ ok: false, erro: "Este convite não vale mais. Peça um novo para a equipe Maktub Go." }, 400);
    }
    const { data: p } = await adm.from("pessoas").select("nome").eq("id", cv.pessoa_id).maybeSingle();
    const nome = String(p?.nome || "").trim();

    // 2) login: acha pelo e-mail ou cria já confirmado (sem senha; a senha é criada pelo e-mail de redefinição)
    const { data: uid } = await adm.rpc("auth_usuario_por_email", { p_email: mail });
    if (uid) return json({ ok: true, login_novo: false });
    const { error } = await adm.auth.admin.createUser({ email: mail, email_confirm: true, user_metadata: nome ? { nome } : {} });
    if (error) return json({ ok: false, erro: "Não criou o login: " + error.message }, 500);
    return json({ ok: true, login_novo: true });
  } catch (e) {
    return json({ ok: false, erro: String((e as Error)?.message || e) }, 500);
  }
});
