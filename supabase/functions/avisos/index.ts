// Maktub Go: função "avisos" (Supabase Edge Function)
// Envia os avisos da empresa para o celular (notificação do app), para o Telegram e, se configurado, para o WhatsApp.
// É chamada pelo banco sempre que surge um aviso e, de 10 em 10 minutos, para reenviar o que ficou pendente.
//
// Para onde vai cada tipo de aviso (sql/005-resumo-pagamentos-whatsapp.sql, tabela avisos_config):
//   whatsapp_tipos: os únicos tipos que vão para o WhatsApp (padrão: resumo de pagamentos e o aviso de teste).
//   tipos_sem_telegram_push: tipos que não vão para o Telegram nem para o celular (padrão: resumo de pagamentos,
//   pagamento e receber). Um aviso sem nenhum canal fica só no histórico do app.
//
// Segredos (Supabase > Edge Functions > Secrets):
//   VAPID_PUBLIC   chave pública das notificações (está no guia)
//   VAPID_PRIVATE  chave privada das notificações (está no guia)
//   TELEGRAM_TOKEN token do robô criado no @BotFather
//   Opcionais, só para WhatsApp via WAHA acessível pela internet:
//   WAHA_URL (ex.: https://waha.seudominio.com.br), WAHA_KEY, WAHA_SESSION (padrão: default),
//   WHATSAPP_PARA: o número que recebe, com DDI e DDD, só números (ex.: 55219XXXXXXXX)
//
// Importante: nas configurações desta função, desligue "Verify JWT". A proteção é a chave interna guardada no banco.

import { createClient } from "jsr:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const SITE = "https://www.maktubgo.com.br";
const env = (k: string) => (Deno.env.get(k) || "").trim();
const resposta = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
const esc = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

type Aviso = { id: number; tipo: string; titulo: string; texto: string | null; link: string | null; tentativas: number };

// sem as colunas no banco, vale o mesmo padrão do SQL: o WhatsApp nunca recebe todos os avisos
const WHATS_PADRAO = ["resumo_pagamentos", "teste"];
const SEM_TG_PUSH_PADRAO = ["resumo_pagamentos", "pagamento", "receber"];

Deno.serve(async (req) => {
  if (req.method !== "POST") return resposta({ ok: false, erro: "Use POST." }, 405);
  const segredo = env("SUPABASE_SERVICE_ROLE_KEY") || env("SB_SECRET_KEY");
  if (!segredo) return resposta({ ok: false, erro: "Falta a chave secreta do projeto." }, 500);
  const sb = createClient(env("SUPABASE_URL") || "https://qzrpvavhgtklacsbhlfi.supabase.co", segredo, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: cfg, error: eCfg } = await sb.from("avisos_config").select("*").eq("id", 1).single();
  if (eCfg || !cfg) return resposta({ ok: false, erro: "Rode o 2-avisos.sql antes." }, 500);
  if (req.headers.get("x-avisos-key") !== cfg.chave) return resposta({ ok: false, erro: "Chave inválida." }, 401);
  const tiposWhats: string[] = Array.isArray(cfg.whatsapp_tipos) ? cfg.whatsapp_tipos : WHATS_PADRAO;
  const semTgPush: string[] = Array.isArray(cfg.tipos_sem_telegram_push) ? cfg.tipos_sem_telegram_push : SEM_TG_PUSH_PADRAO;

  const res = { ok: true, enviados: 0, push: 0, telegram: 0, whatsapp: 0, conexoes_telegram: 0, erros: [] as string[] };
  const tg = env("TELEGRAM_TOKEN");
  const tgApi = (metodo: string, corpo: unknown) => fetch(`https://api.telegram.org/bot${tg}/${metodo}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo),
  }).then((r) => r.json()).catch((e) => ({ ok: false, description: String(e) }));

  // ---- Telegram: nome do robô e novas conexões por código ----
  if (tg) {
    if (!cfg.telegram_bot) {
      const me = await tgApi("getMe", {});
      if (me.ok) await sb.from("avisos_config").update({ telegram_bot: me.result.username }).eq("id", 1);
      else res.erros.push("Telegram: token inválido");
    }
    const up = await tgApi("getUpdates", { offset: Number(cfg.telegram_ultimo_update) + 1, timeout: 0, allowed_updates: ["message"] });
    if (up.ok && up.result.length) {
      let ultimo = Number(cfg.telegram_ultimo_update);
      for (const u of up.result) {
        ultimo = Math.max(ultimo, u.update_id);
        const m = u.message; if (!m || !m.text) continue;
        const [cmd, codigo] = String(m.text).trim().split(/\s+/);
        if (cmd !== "/start") continue;
        if (codigo === cfg.telegram_codigo) {
          const nome = [m.chat.first_name, m.chat.last_name].filter(Boolean).join(" ") || m.chat.title || "";
          await sb.from("telegram_destinos").upsert({ chat_id: m.chat.id, nome });
          await tgApi("sendMessage", { chat_id: m.chat.id, text: "Pronto. A partir de agora, os avisos da Maktub Go chegam aqui." });
          res.conexoes_telegram++;
        } else {
          await tgApi("sendMessage", { chat_id: m.chat.id, text: "Para receber os avisos, conecte pelo app da operação da Maktub Go (Mais > Avisos no celular)." });
        }
      }
      await sb.from("avisos_config").update({ telegram_ultimo_update: ultimo }).eq("id", 1);
    }
  }

  // ---- avisos pendentes ----
  const { data: pend } = await sb.from("avisos").select("id, tipo, titulo, texto, link, tentativas")
    .is("enviado_em", null).lt("tentativas", 5).order("id").limit(30);
  const avisos = (pend || []) as Aviso[];
  if (!avisos.length) return resposta(res);

  const vapidPub = env("VAPID_PUBLIC"), vapidPriv = env("VAPID_PRIVATE");
  if (vapidPub && vapidPriv) webpush.setVapidDetails("mailto:contato@maktubgo.com.br", vapidPub, vapidPriv);
  const { data: inscr } = vapidPub && vapidPriv ? await sb.from("push_inscricoes").select("*") : { data: [] };
  const { data: chats } = tg ? await sb.from("telegram_destinos").select("chat_id") : { data: [] };
  const waha = env("WAHA_URL").replace(/\/+$/, ""), wahaPara = env("WHATSAPP_PARA").replace(/\D/g, "");
  const temWhats = !!(waha && wahaPara);
  if (Boolean(cfg.whatsapp_ativo) !== temWhats) await sb.from("avisos_config").update({ whatsapp_ativo: temWhats }).eq("id", 1);
  const temTgPush = !!((inscr || []).length || (chats || []).length);
  const removidas = new Set<string>();

  for (const a of avisos) {
    const vaiTgPush = !semTgPush.includes(a.tipo);
    const querWhats = tiposWhats.includes(a.tipo), vaiWhats = temWhats && querWhats;
    if (!(vaiTgPush && temTgPush) && !vaiWhats) {
      const motivo = querWhats && !temWhats ? "WhatsApp não configurado (WAHA)" : !vaiTgPush && !querWhats ? "fica só no histórico do app" : "nenhum canal conectado ainda";
      await sb.from("avisos").update({ enviado_em: new Date().toISOString(), erro: motivo }).eq("id", a.id);
      continue;
    }
    const url = SITE + (a.link || "/admin/app/");
    const falhas: string[] = [];
    let entregue = false;

    for (const s of vaiTgPush ? inscr || [] : []) {
      if (removidas.has(s.endpoint)) continue;
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify({ title: a.titulo, body: a.texto || "", url, tag: a.tipo + ":" + a.id }), { TTL: 86400, urgency: "high" });
        res.push++; entregue = true;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) { removidas.add(s.endpoint); await sb.from("push_inscricoes").delete().eq("endpoint", s.endpoint); }
        else falhas.push("push " + (code || String(e).slice(0, 80)));
      }
    }

    for (const c of vaiTgPush ? chats || [] : []) {
      const r = await tgApi("sendMessage", {
        chat_id: c.chat_id, parse_mode: "HTML", disable_web_page_preview: true,
        text: `<b>${esc(a.titulo)}</b>${a.texto ? "\n" + esc(a.texto) : ""}`,
        reply_markup: { inline_keyboard: [[{ text: "Abrir no app", url }]] },
      });
      if (r.ok) { res.telegram++; entregue = true; }
      else if (r.error_code === 403) await sb.from("telegram_destinos").delete().eq("chat_id", c.chat_id);
      else falhas.push("telegram " + (r.description || "").slice(0, 80));
    }

    if (vaiWhats) {
      try {
        const r = await fetch(`${waha}/api/sendText`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(env("WAHA_KEY") ? { "X-Api-Key": env("WAHA_KEY") } : {}) },
          body: JSON.stringify({ session: env("WAHA_SESSION") || "default", chatId: `${wahaPara}@c.us`, text: `*${a.titulo}*${a.texto ? "\n" + a.texto : ""}\n${url}` }),
          signal: AbortSignal.timeout(8000),
        });
        if (r.ok) { res.whatsapp++; entregue = true; } else falhas.push("whatsapp " + r.status);
      } catch (e) { falhas.push("whatsapp " + String(e).slice(0, 60)); }
    }

    if (entregue || a.tentativas >= 4) {
      await sb.from("avisos").update({ enviado_em: new Date().toISOString(), erro: falhas.join("; ") || null, tentativas: a.tentativas + 1 }).eq("id", a.id);
      res.enviados++;
    } else {
      await sb.from("avisos").update({ tentativas: a.tentativas + 1, erro: falhas.join("; ") || "sem entrega" }).eq("id", a.id);
    }
    if (falhas.length) res.erros.push(`${a.id}: ${falhas.join("; ")}`);
  }
  return resposta(res);
});
