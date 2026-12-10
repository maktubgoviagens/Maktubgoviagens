// Maktub Go: service worker do Portal do Afiliado. Mesmo molde do painel: não guarda dados em cache.
const OFFLINE = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Maktub Afiliado</title><body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#193826;color:#F7F3EA;font-family:Georgia,serif;text-align:center;padding:24px">
<div><p style="letter-spacing:.3em;font:13px sans-serif;text-transform:uppercase;color:#B49755">Maktub Afiliado</p>
<h1 style="font-weight:400">Você está sem conexão.</h1><p style="font:16px sans-serif;opacity:.8">O portal volta assim que a internet voltar.</p></div></body></html>`;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response(OFFLINE, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});

// Avisos do afiliado (comissão prevista, liberada, paga, meta batida): ao tocar, abre o portal.
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { title: 'Maktub Afiliado', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Maktub Afiliado', {
    body: d.body || '',
    icon: '/ativos/app-icon-192.png',
    badge: '/ativos/app-icon-192.png',
    tag: d.tag || undefined,
    data: { url: d.url || '/afiliado/' }
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/afiliado/', self.location.origin).href;
  e.waitUntil((async () => {
    const abertas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of abertas) {
      if (c.url.includes('/afiliado/') && 'focus' in c) { await c.focus(); if ('navigate' in c) return c.navigate(url); return; }
    }
    return self.clients.openWindow(url);
  })());
});
