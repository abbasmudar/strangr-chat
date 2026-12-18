// Random anonymous chat server — one file, no database.
// Plain HTTP for the page + WebSocket for real-time chat.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const MAX_MSG = 1000;          // characters per message
const MAX_IMG = 700 * 1024;    // bytes of base64 image data
const RATE = { tokens: 8, perMs: 4000 }; // 8 messages per 4 s

// ---------- static files (cached in memory for speed) ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'application/javascript', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const cache = {};
for (const f of fs.readdirSync(PUBLIC)) cache['/' + f] = fs.readFileSync(path.join(PUBLIC, f));

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/health') { res.end('ok'); return; }
  // Public address, taken from the request so it works on any domain.
  const proto = (req.headers['x-forwarded-proto'] || 'http').split(',')[0];
  const origin = process.env.SITE_URL || `${proto}://${req.headers.host}`;
  if (url === '/robots.txt') { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`); return; }
  if (url === '/sitemap.xml') { res.writeHead(200, { 'Content-Type': 'application/xml' }); res.end(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin}/</loc><changefreq>weekly</changefreq><priority>1.0</priority></url></urlset>`); return; }
  if (url === '/') {
    res.writeHead(200, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    res.end(cache['/index.html'].toString().replace(/__ORIGIN__/g, origin)); return;
  }
  const file = url === '/' ? '/index.html' : url;
  const body = cache[file];
  if (!body) { res.writeHead(404); res.end('Not found'); return; }
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': file === '/index.html' ? 'no-cache' : 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
});

// ---------- matchmaking ----------
const wss = new WebSocketServer({ server, maxPayload: MAX_IMG + 4096 });
const queue = new Set(); // people waiting, oldest first

function send(ws, obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }

function broadcastOnline() {
  const msg = JSON.stringify({ t: 'online', n: wss.clients.size });
  for (const c of wss.clients) if (c.readyState === 1) c.send(msg);
}

function unpair(ws, notify = true) {
  queue.delete(ws);
  const p = ws.partner;
  if (p) {
    p.partner = null;
    ws.partner = null;
    if (notify) send(p, { t: 'left' });
  }
}

function pair(a, b) {
  queue.delete(a); queue.delete(b);
  a.partner = b; b.partner = a;
  a.lastPartner = b.id; b.lastPartner = a.id;
  send(a, { t: 'matched' });
  send(b, { t: 'matched' });
}

function findPartner(ws) {
  unpair(ws);
  // Match with the longest-waiting person, skipping the one you just left.
  for (const other of queue) {
    if (other.readyState !== 1) { queue.delete(other); continue; }
    if (other.lastPartner === ws.id || ws.lastPartner === other.id) continue;
    pair(ws, other);
    return;
  }
  ws.waitingSince = Date.now();
  queue.add(ws);
  send(ws, { t: 'searching' });
}

// If two people have only each other to talk to for a few seconds, let them re-match.
setInterval(() => {
  const now = Date.now();
  const stale = [...queue].filter((w) => w.readyState === 1 && now - w.waitingSince > 4000);
  while (stale.length >= 2) pair(stale.shift(), stale.shift());
}, 1000);

function allowed(ws) {
  const now = Date.now();
  ws.bucket = Math.min(RATE.tokens, ws.bucket + ((now - ws.last) / RATE.perMs) * RATE.tokens);
  ws.last = now;
  if (ws.bucket < 1) return false;
  ws.bucket -= 1;
  return true;
}

let nextId = 1;
wss.on('connection', (ws) => {
  ws.id = nextId++;
  ws.partner = null;
  ws.bucket = RATE.tokens;
  ws.last = Date.now();
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  broadcastOnline();

  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    switch (m.t) {
      case 'find': findPartner(ws); break;
      case 'stop': unpair(ws); send(ws, { t: 'idle' }); break;
      case 'typing': if (ws.partner) send(ws.partner, { t: 'typing', on: !!m.on }); break;
      case 'msg': {
        if (!ws.partner || typeof m.text !== 'string') return;
        const text = m.text.trim().slice(0, MAX_MSG);
        if (!text) return;
        if (!allowed(ws)) { send(ws, { t: 'slow' }); return; }
        send(ws.partner, { t: 'msg', text });
        break;
      }
      case 'img': {
        if (!ws.partner || typeof m.data !== 'string') return;
        if (m.data.length > MAX_IMG || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(m.data)) return;
        if (!allowed(ws)) { send(ws, { t: 'slow' }); return; }
        send(ws.partner, { t: 'img', data: m.data });
        break;
      }
    }
  });

  ws.on('close', () => { unpair(ws); broadcastOnline(); });
});

// Drop dead connections so nobody gets matched with a ghost.
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
}, 20000);

server.listen(PORT, () => console.log(`Random chat running on http://localhost:${PORT}`));
