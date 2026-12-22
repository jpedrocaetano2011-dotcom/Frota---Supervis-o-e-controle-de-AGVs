/* 0.37: o Eciton como aplicativo (PWA).
   - Bibliotecas, fontes e imagens (vendor/, img/): do cache primeiro (não mudam).
   - Páginas, scripts e estilos: da rede primeiro (atualização chega na hora);
     sem rede, o que ficou no cache, para a tela abrir mesmo assim.
   - config.js, a nuvem (Supabase), o MQTT e qualquer outro endereço: nunca passam pelo cache. */
const CACHE = "eciton-0.38.0";
const FIXOS = ["vendor/", "img/"];

self.addEventListener("install", ev => {
    ev.waitUntil(caches.open(CACHE).then(c => c.addAll(["./", "index.html", "style.css", "manifest.webmanifest", "img/icone-192.png"]).catch(() => {})));
    self.skipWaiting();
});
self.addEventListener("activate", ev => {
    ev.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("eciton-") && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", ev => {
    const req = ev.request;
    if (req.method !== "GET") return;
    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;              // nuvem, MQTT, CDN: direto
    const caminho = url.pathname.slice(new URL(self.registration.scope).pathname.length);
    if (/(^|\/)config\.js$/.test(caminho) || caminho.startsWith("functions/") || caminho.startsWith("rest/")) return;
    if (FIXOS.some(p => caminho.startsWith(p))) {
        ev.respondWith(caches.match(req).then(r => r || fetch(req).then(resp => {
            if (resp.ok) { const copia = resp.clone(); caches.open(CACHE).then(c => c.put(req, copia)); }
            return resp;
        })));
        return;
    }
    ev.respondWith(fetch(req).then(resp => {
        if (resp.ok && resp.type === "basic") { const copia = resp.clone(); caches.open(CACHE).then(c => c.put(req, copia)); }
        return resp;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || (req.mode === "navigate" ? caches.match("index.html") : Response.error()))));
});
