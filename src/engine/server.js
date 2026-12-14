'use strict';
// Serveur FTP : écoute, sessions, ports passifs, débits, quotas disque, statistiques temps réel.
const fs = require('fs');
const path = require('path');
const { L } = require('../i18n');
const net = require('net');
const { EventEmitter } = require('events');
const { FtpSession, withinHours } = require('./session');
const { FtpError, statAll } = require('./vfs');
const { loadTls } = require('./tls');
const { normalizeIp } = require('./security');

const HISTORY = 300; // points (secondes) de l'historique de débit

async function dirSize(dir) {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let entries;
    try { entries = await fs.promises.readdir(d, { withFileTypes: true }); } catch { continue; }
    const files = [];
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile()) files.push(p);
    }
    for (const st of await statAll(files)) if (st) total += st.size;
  }
  return total;
}

class FtpServer extends EventEmitter {
  constructor({ store, audit, security, dataDir }) {
    super();
    this.store = store;
    this.audit = audit;
    this.security = security;
    this.dataDir = dataDir;
    this.sessions = new Map();
    this.listener = null;
    this.tlsContext = null;
    this.tlsInfo = null;
    this.tlsError = null;
    this.startedAt = null;
    this.lastError = null;
    this._pasvNext = 0;
    this.counters = { up: 0, down: 0 };
    this.history = [];
    this.diskCache = new Map();
    this.store.on('change', () => this._refreshSessions());
    this.security.on('banned', (b) => {
      for (const s of this.sessions.values()) if (this.security.isBanned(s.ip)) s.kick('Adresse bannie.');
    });
    this.ticker = setInterval(() => this._tick(), 1000);
    this.ticker.unref?.();
    this._tickCount = 0;
  }

  get running() { return !!this.listener; }

  status() {
    const s = this.store.settings;
    return {
      running: this.running,
      startedAt: this.startedAt,
      host: s.host,
      port: s.port,
      sessions: this.sessions.size,
      authenticated: [...this.sessions.values()].filter((x) => x.user).length,
      tls: this.tlsInfo,
      tlsError: this.tlsError,
      lastError: this.lastError,
    };
  }

  async reloadTls() {
    this.tlsContext = null;
    this.tlsInfo = null;
    this.tlsError = null;
    if (this.store.settings.tlsMode === 'off') return;
    try {
      const r = await loadTls(this.dataDir, this.store.settings);
      this.tlsContext = r.context;
      this.tlsInfo = r.info;
    } catch (e) {
      this.tlsError = e.message;
      this.audit.log({ type: 'error', message: `TLS : ${e.message}` });
    }
  }

  async start() {
    if (this.listener) return;
    const s = this.store.settings;
    await this.reloadTls();
    if (s.tlsMode === 'require' && !this.tlsContext) {
      this.lastError = L(`TLS obligatoire mais certificat indisponible : ${this.tlsError}`, `TLS required but certificate unavailable: ${this.tlsError}`);
      throw new Error(this.lastError);
    }
    const srv = net.createServer((sock) => this._onConnection(sock));
    await new Promise((resolve, reject) => {
      srv.once('error', reject);
      srv.listen(s.port, s.host, () => { srv.off('error', reject); resolve(); });
    }).catch((e) => {
      this.lastError = e.code === 'EADDRINUSE' ? L(`Le port ${s.port} est déjà utilisé (FileZilla Server tourne encore ?).`, `Port ${s.port} is already in use (is FileZilla Server still running?).`)
        // Linux : ports < 1024 réservés à root, sauf pour le service (CAP_NET_BIND_SERVICE)
        : e.code === 'EACCES' && s.port < 1024 ? L(`Port ${s.port} refusé : sous Linux, les ports inférieurs à 1024 demandent le service (Paramètres → Installer comme service) ou un port ≥ 1024 (ex. 2121).`, `Port ${s.port} denied: on Linux, ports below 1024 require the service (Settings → Install as a service) or a port ≥ 1024 (e.g. 2121).`)
        : e.message;
      throw new Error(this.lastError);
    });
    srv.on('error', (e) => this.audit.log({ type: 'error', message: e.message }));
    this.listener = srv;
    this.lastError = null;
    this.startedAt = Date.now();
    this.audit.log({ type: 'server_start', message: `${s.host}:${s.port}, TLS ${s.tlsMode}` });
    this.emit('status', this.status());
  }

  async stop() {
    if (!this.listener) return;
    const srv = this.listener;
    this.listener = null;
    for (const sess of this.sessions.values()) sess.kick(L('Arrêt du serveur.', 'Server shutting down.'));
    await new Promise((r) => srv.close(() => r()));
    this.startedAt = null;
    this.audit.log({ type: 'server_stop' });
    this.emit('status', this.status());
  }

  _onConnection(sock) {
    const ip = normalizeIp(sock.remoteAddress);
    sock.on('error', () => {});
    const chk = this.security.check(ip);
    if (!chk.ok) {
      this.audit.log({ type: 'rejected', ip, message: chk.reason });
      sock.end(`421 ${L('Connexion refusée.', 'Connection refused.')}\r\n`);
      setTimeout(() => sock.destroy(), 500).unref();
      return;
    }
    if (this.sessions.size >= this.store.settings.maxSessions) {
      this.audit.log({ type: 'rejected', ip, message: L('nombre maximal de sessions du serveur atteint', 'server session limit reached') });
      sock.end(`421 ${L('Trop de connexions, réessayez plus tard.', 'Too many connections, try again later.')}\r\n`);
      return;
    }
    const sess = new FtpSession(this, sock);
    this.sessions.set(sess.id, sess);
    this.emit('sessions');
  }

  _removeSession(sess) {
    this.sessions.delete(sess.id);
    this.emit('sessions');
  }

  sessionsOf(userId) {
    return [...this.sessions.values()].filter((s) => s.user && s.user.id === userId);
  }

  listSessions() { return [...this.sessions.values()].map((s) => s.info()); }

  kick(id, reason) {
    const s = this.sessions.get(Number(id));
    if (s) s.kick(reason);
  }

  kickUser(userId, reason) {
    for (const s of this.sessionsOf(userId)) s.kick(reason);
  }

  async allocPassive() {
    const { pasvMin, pasvMax, host } = this.store.settings;
    const n = Math.max(1, pasvMax - pasvMin + 1);
    for (let i = 0; i < n; i++) {
      const port = pasvMin + (this._pasvNext++ % n);
      const srv = net.createServer({ pauseOnConnect: true });
      try {
        await new Promise((resolve, reject) => {
          srv.once('error', reject);
          srv.listen(port, host, () => { srv.off('error', reject); resolve(); });
        });
        return srv;
      } catch { /* port occupé, suivant */ }
    }
    throw new FtpError(425, L('Aucun port passif disponible.', 'No passive port available.'));
  }

  // Débit en octets/s pour un transfert : la limite de l'utilisateur est partagée
  // entre ses transferts simultanés dans le même sens.
  rateFor(sess, dir) {
    const kbps = dir === 'down' ? sess.limits.downKBps : sess.limits.upKBps;
    if (!kbps) return 0;
    const active = this.sessionsOf(sess.user.id).filter((s) => s.transfer && s.transfer.dir === dir).length || 1;
    return Math.max(1024, Math.floor((kbps * 1024) / active));
  }

  count(dir, n) { this.counters[dir] += n; }

  async diskUsage(sess) {
    const key = sess.user.id;
    const c = this.diskCache.get(key);
    if (c && Date.now() - c.at < 5 * 60000) return c.bytes;
    // Dossiers accessibles en écriture, sans doublons ni imbrication
    const dirs = [...new Set(sess.vfs.mounts.filter((m) => m.perms.write).map((m) => m.localPath))].sort();
    const roots = dirs.filter((d, i) => !dirs.slice(0, i).some((p) => d.toLowerCase().startsWith(p.toLowerCase() + path.sep)));
    let bytes = 0;
    for (const d of roots) bytes += await dirSize(d);
    this.diskCache.set(key, { bytes, at: Date.now() });
    return bytes;
  }

  adjustDisk(sess, delta) {
    const c = this.diskCache.get(sess.user.id);
    if (c) c.bytes = Math.max(0, c.bytes + delta);
  }

  async diskUsageFor(userId) {
    const sess = this.sessionsOf(userId)[0];
    if (sess) return this.diskUsage(sess);
    const u = this.store.data.users.find((x) => x.id === userId);
    if (!u) return 0;
    const { VFS } = require('./vfs');
    return this.diskUsage({ user: u, vfs: new VFS(this.store.effective(u).mounts) });
  }

  _refreshSessions() {
    this.diskCache.clear();
    for (const s of this.sessions.values()) s.refresh();
  }

  _tick() {
    const point = { t: Date.now(), up: this.counters.up, down: this.counters.down };
    this.counters = { up: 0, down: 0 };
    this.history.push(point);
    if (this.history.length > HISTORY) this.history.shift();
    for (const s of this.sessions.values()) {
      const t = s.transfer;
      if (t) { t.speed = t.bytes - t.lastBytes; t.lastBytes = t.bytes; }
    }
    this._tickCount++;
    if (this._tickCount % 15 === 0) {
      const idle = this.store.settings.idleTimeoutSec * 1000;
      for (const s of this.sessions.values()) {
        if (idle && !s.transfer && Date.now() - s.lastActivity > idle) s.kick(L("Délai d'inactivité dépassé.", 'Idle timeout exceeded.'));
        else if (s.limits && !withinHours(s.limits.allowedHours)) s.kick(L('Fin de la plage horaire autorisée.', 'End of the allowed time window.'));
      }
    }
    if (this._tickCount % 3600 === 1) this.audit.purge(this.store.settings.logRetentionDays);
    this.emit('tick', { rate: point, sessions: this.listSessions() });
  }

  close() {
    clearInterval(this.ticker);
    return this.stop();
  }
}

module.exports = { FtpServer };
