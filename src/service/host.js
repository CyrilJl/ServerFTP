'use strict';
// Processus du service Windows : moteur FTP + API d'administration HTTP locale.
// Lancé par WinSW avec ELECTRON_RUN_AS_NODE=1 (ou node) et FTPSERVER_DATA.
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { createEngine } = require('../engine');
const { AdminApi } = require('../engine/admin');

const dataDir = path.resolve(process.env.FTPSERVER_DATA || process.argv[2] || path.join(__dirname, '..', '..', 'data'));
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8'));
const engine = createEngine(dataDir);
const admin = new AdminApi(engine, { version: pkg.version });
const { store, audit, server } = engine;

// Jeton d'accès à l'API, lisible seulement par les comptes autorisés sur le dossier de données
const tokenFile = path.join(dataDir, 'admin-token');
if (!fs.existsSync(tokenFile)) fs.writeFileSync(tokenFile, crypto.randomBytes(32).toString('hex'));
const token = Buffer.from(fs.readFileSync(tokenFile, 'utf8').trim());

const port = store.settings.adminPort || 14021;
const clients = new Set();

function authorized(req) {
  // Refus des requêtes venant d'un navigateur (DNS rebinding / CSRF)
  if (req.headers.origin) return false;
  if (req.headers.host !== `127.0.0.1:${port}`) return false;
  const h = String(req.headers.authorization || '');
  const t = Buffer.from(h.startsWith('Bearer ') ? h.slice(7) : '');
  return t.length === token.length && crypto.timingSafeEqual(t, token);
}

function broadcast(channel, payload) {
  const msg = `data: ${JSON.stringify({ channel, payload })}\n\n`;
  for (const res of clients) res.write(msg);
}
for (const ch of ['tick', 'audit', 'state', 'ftptest']) admin.on(ch, (p) => broadcast(ch, p));

const api = http.createServer((req, res) => {
  if (!authorized(req)) { res.writeHead(403).end(); return; }
  if (req.method === 'GET' && req.url === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(': ok\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (req.method === 'POST' && req.url === '/rpc') {
    let body = '';
    req.on('data', (d) => { body += d; if (body.length > 10 * 1024 * 1024) req.destroy(); });
    req.on('end', async () => {
      let out;
      try {
        const { method, args } = JSON.parse(body);
        out = { ok: true, data: await admin.call(method, args || []) };
      } catch (e) {
        out = { ok: false, error: e.message };
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out === undefined ? { ok: true } : out));
    });
    return;
  }
  res.writeHead(404).end();
});

// Battement pour que le client détecte une coupure
setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 15000).unref();

api.listen(port, '127.0.0.1', () => console.log(`API d'administration sur 127.0.0.1:${port}`));
api.on('error', (e) => { console.error(`API d'administration : ${e.message}`); process.exit(1); });

if (store.settings.autostart) {
  server.start().catch((e) => console.error(`FTP start failed: ${e.message}`));
}

async function shutdown() {
  await server.close().catch(() => {});
  audit.close();
  process.exit(0);
}
// WinSW arrête le processus par Ctrl+C (SIGINT sous Node), puis le tue après délai
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGBREAK', shutdown);
