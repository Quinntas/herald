// Makes Herald installable and quick to open. It never stores your data: pages carry the
// unlocked snapshot and /api answers are private, so both always go to the network. Only the
// fingerprinted files under /assets/ are kept, since their content never changes.
const CACHE = "herald-assets-v1";
const KEEP = 80;

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate") event.respondWith(page(request));
  else if (url.pathname.startsWith("/assets/")) event.respondWith(asset(request));
});

async function asset(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) {
    await cache.put(request, response.clone());
    // Each deploy brings new fingerprints. Drop the oldest so old builds do not pile up.
    const keys = await cache.keys();
    for (const key of keys.slice(0, Math.max(0, keys.length - KEEP))) await cache.delete(key);
  }
  return response;
}

async function page(request) {
  try {
    return await fetch(request);
  } catch {
    return offline();
  }
}

function offline() {
  const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark light">
<title>Plutus · sem conexão</title>
<style>
  :root { color-scheme: dark; --bg: #0a0e0d; --ink: #ecf1ef; --muted: #86908d; --jade: #48dba2; --on-jade: #011c11; }
  @media (prefers-color-scheme: light) {
    :root { color-scheme: light; --bg: #f8faf9; --ink: #101816; --muted: #67716e; --jade: #008e62; --on-jade: #ffffff; }
  }
  html, body { height: 100%; margin: 0; }
  body {
    display: grid; place-items: center; padding: 24px; box-sizing: border-box;
    background: var(--bg); color: var(--ink);
    font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
  }
  main { max-width: 320px; text-align: center; }
  h1 { font-size: 18px; margin: 20px 0 6px; }
  p { color: var(--muted); margin: 0 0 20px; }
  a {
    display: inline-block; padding: 9px 18px; border-radius: 10px;
    background: var(--jade); color: var(--on-jade); font-weight: 600; text-decoration: none;
  }
</style>
</head>
<body>
<main>
  <svg width="56" height="56" viewBox="0 0 64 64" aria-hidden="true">
    <rect width="64" height="64" rx="15" fill="#0c100f"/>
    <path d="M22 50V14h12.5a11.5 11.5 0 0 1 0 23H22" fill="none" stroke="#43d9a3" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="45" cy="47" r="4.5" fill="#43d9a3"/>
  </svg>
  <h1>Sem conexão</h1>
  <p>O Plutus precisa da internet para mostrar seus dados. Nada fica salvo neste aparelho.</p>
  <a href="">Tentar de novo</a>
</main>
</body>
</html>`;
  return new Response(html, {
    status: 503,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
    },
  });
}
