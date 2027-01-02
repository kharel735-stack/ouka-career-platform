/* さくら先生の ネパール語 ― Service Worker（20270103021705）
   画面の部品は 先に しまう／教材・音は 1回 開いたら しまう／ログインや 記録の通信(別サイト・POST)には 触れない */
const V = "nepali-20270103021705";
self.addEventListener("install", e => { self.skipWaiting(); e.waitUntil(caches.open(V).then(c => c.addAll(["./", "index.html", "style.css", "online.css", "app.js", "online.js", "auth.js", "config.js", "manifest.webmanifest", "icon-192.png"]).catch(() => {}))); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== location.origin) return;
  if (r.mode === "navigate") {   // ページ本体＝ネットが先、だめなら しまってある物
    e.respondWith(fetch(r).then(x => { const y = x.clone(); caches.open(V).then(c => c.put("./", y)); return x; }).catch(() => caches.match("./").then(x => x || caches.match("index.html"))));
    return;
  }
  e.respondWith(caches.match(r).then(hit => {   // 部品・教材＝しまってあればそれ、裏で新しくする
    const net = fetch(r).then(x => { if (x && x.ok) { const y = x.clone(); caches.open(V).then(c => c.put(r, y)); } return x; }).catch(() => hit);
    return hit || net;
  }));
});
