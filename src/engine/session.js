'use strict';
// Une session FTP = une connexion de contrôle. Implémente RFC 959, 2228/4217 (FTPS explicite),
// 2389 (FEAT), 2428 (EPSV/EPRT), 3659 (MLST/MLSD/SIZE/MDTM/REST).
const fs = require('fs');
const path = require('path');
const net = require('net');
const tls = require('tls');
const { pipeline } = require('stream/promises');
const { VFS, FtpError, statAll } = require('./vfs');
const { Throttle } = require('./throttle');
const { unixLine, mlsxLine, mlsxTime } = require('./listing');
const { verifyPassword, needsRehash } = require('./store');
const { matchRule, normalizeIp } = require('./security');

const MB = 1024 * 1024;
const IO_BUF = MB; // tampon des flux fichier (défauts Node : 64 Ko en lecture, 16 Ko en écriture)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let nextId = 1;

const PRE_AUTH = new Set(['USER', 'PASS', 'AUTH', 'PBSZ', 'PROT', 'FEAT', 'SYST', 'QUIT', 'NOOP', 'OPTS', 'HELP', 'CLNT']);

function withinHours(h, d = new Date()) {
  if (!h || !h.enabled) return true;
  const toMin = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  const now = d.getHours() * 60 + d.getMinutes();
  const start = toMin(h.start);
  const end = toMin(h.end);
  if (start <= end) return h.days.includes(d.getDay()) && now >= start && now < end;
  // plage qui passe minuit : le jour de référence est celui du début
  if (now >= start) return h.days.includes(d.getDay());
  return now < end && h.days.includes((d.getDay() + 6) % 7);
}

function isPrivateIp(ip) {
  return /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(ip) || ip === '::1' || /^f[cd]/i.test(ip);
}

function fsErrorToReply(e) {
  switch (e.code) {
    case 'ENOENT': return [550, 'Fichier ou dossier introuvable.'];
    case 'EEXIST': return [550, 'Existe déjà.'];
    case 'ENOTEMPTY': return [550, "Le dossier n'est pas vide."];
    case 'EISDIR': return [550, 'Est un dossier.'];
    case 'ENOTDIR': return [550, "N'est pas un dossier."];
    case 'EACCES':
    case 'EPERM':
    case 'EBUSY': return [550, 'Accès refusé par le système (fichier verrouillé ou droits NTFS).'];
    case 'ENOSPC': return [552, 'Espace disque insuffisant.'];
    default: return [451, `Erreur locale : ${e.message}`];
  }
}

class FtpSession {
  constructor(server, socket) {
    this.server = server;
    this.store = server.store;
    this.audit = server.audit;
    this.id = nextId++;
    this.socket = socket;
    this.ip = normalizeIp(socket.remoteAddress);
    this.remotePort = socket.remotePort;
    this.connectedAt = Date.now();
    this.lastActivity = Date.now();
    this.user = null;
    this.pendingUser = null;
    this.vfs = null;
    this.limits = null;
    this.cwd = '/';
    this.rest = 0;
    this.renameFrom = null;
    this.secure = false;
    this.prot = 'C';
    this.pasv = null;
    this.active = null;
    this.transfer = null;
    this.failedLogins = 0;
    this.closed = false;
    this.lastCommand = '';
    this.totalUp = 0;
    this.totalDown = 0;
    this.filesUp = 0;
    this.filesDown = 0;
    this.queue = Promise.resolve();
    this.buf = Buffer.alloc(0);
    this._attach(socket);
    this.log('connect');
    this.reply(220, this.store.settings.banner || 'ServerFTP');
  }

  get username() { return this.user ? this.user.name : null; }

  log(type, extra = {}) {
    return this.audit.log({ type, session: this.id, ip: this.ip, user: this.username || extra.user || undefined, ...extra });
  }

  _attach(sock) {
    sock.setNoDelay?.(true);
    sock.on('data', (d) => this._onData(d));
    sock.on('error', () => {});
    sock.on('close', () => this._onClose());
  }

  _onData(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    let idx;
    while ((idx = this.buf.indexOf(0x0a)) >= 0) {
      let lineBuf = this.buf.subarray(0, idx);
      this.buf = this.buf.subarray(idx + 1);
      if (lineBuf[lineBuf.length - 1] === 0x0d) lineBuf = lineBuf.subarray(0, -1);
      // Retire les séquences Telnet (IAC IP / IAC DM envoyées avant ABOR)
      const clean = Buffer.from([...lineBuf].filter((b, i, a) => b !== 0xff && !(i > 0 && a[i - 1] === 0xff)));
      const line = clean.toString('utf8').replace(/^[^A-Za-z]+/, '');
      if (!line) continue;
      this.lastActivity = Date.now();
      const cmd = line.split(' ')[0].toUpperCase();
      if (cmd === 'ABOR' || cmd === 'STAT') {
        // traités immédiatement, même pendant un transfert
        this._handle(line);
      } else {
        this.queue = this.queue.then(() => this._handle(line));
      }
      if (cmd === 'AUTH') break; // la suite du flux est du TLS
    }
    if (this.buf.length > 8192) this.kick('Ligne de commande trop longue.');
  }

  reply(code, text) {
    if (this.closed || this.socket.destroyed) return;
    const lines = Array.isArray(text) ? text : String(text).split('\n');
    // Réponse multiligne (RFC 959) : "code-" en tête, "code " en fin. Les lignes intermédiaires
    // commençant par un espace sont envoyées telles quelles (obligatoire pour FEAT/MLST, RFC 2389/3659).
    let out = '';
    lines.forEach((l, i) => {
      if (i === lines.length - 1) out += `${code} ${l}\r\n`;
      else if (i > 0 && l.startsWith(' ')) out += `${l}\r\n`;
      else out += `${code}-${l}\r\n`;
    });
    this.socket.write(out);
  }

  async _handle(line) {
    if (this.closed) return;
    const sp = line.indexOf(' ');
    const cmd = (sp < 0 ? line : line.slice(0, sp)).toUpperCase();
    const arg = sp < 0 ? '' : line.slice(sp + 1);
    this.lastCommand = cmd === 'PASS' ? 'PASS ****' : line.slice(0, 200);
    const fn = this['cmd_' + cmd];
    if (!fn) return this.reply(502, `Commande ${cmd} non implémentée.`);
    if (!this.user && !PRE_AUTH.has(cmd)) return this.reply(530, 'Veuillez vous identifier.');
    if (cmd !== 'RNTO') {
      const keep = this.renameFrom && cmd === 'RNFR';
      if (!keep) this.renameFrom = null;
    }
    try {
      await fn.call(this, arg, cmd);
    } catch (e) {
      if (e instanceof FtpError) this.reply(e.code, e.message);
      else if (e && e.code && typeof e.code === 'string') this.reply(...fsErrorToReply(e));
      else {
        this.reply(451, 'Erreur interne.');
        this.log('error', { message: `${cmd}: ${e && e.stack ? e.stack : e}` });
      }
    }
  }

  // ---------- Connexion / authentification ----------

  _tlsRequired() { return this.store.settings.tlsMode === 'require'; }

  cmd_AUTH(arg) {
    const mech = arg.trim().toUpperCase();
    if (!['TLS', 'TLS-C', 'SSL', 'TLS-P'].includes(mech)) return this.reply(504, 'Mécanisme non supporté.');
    if (!this.server.tlsContext) return this.reply(431, 'TLS indisponible sur ce serveur.');
    if (this.secure) return this.reply(503, 'Déjà en TLS.');
    this.reply(234, `AUTH ${mech} OK.`);
    const raw = this.socket;
    raw.removeAllListeners('data');
    raw.removeAllListeners('close');
    const t = new tls.TLSSocket(raw, { isServer: true, secureContext: this.server.tlsContext });
    this.socket = t;
    this.buf = Buffer.alloc(0);
    this._attach(t);
    t.once('secure', () => { this.secure = true; });
    raw.on('close', () => this._onClose());
  }

  cmd_PBSZ() {
    if (!this.secure) return this.reply(503, 'AUTH TLS requis avant PBSZ.');
    this.reply(200, 'PBSZ=0');
  }

  cmd_PROT(arg) {
    if (!this.secure) return this.reply(503, 'AUTH TLS requis avant PROT.');
    const p = arg.trim().toUpperCase();
    if (p === 'P') { this.prot = 'P'; return this.reply(200, 'Canal de données protégé.'); }
    if (p === 'C') {
      if (this._tlsRequired()) return this.reply(534, 'Le serveur exige un canal de données chiffré.');
      this.prot = 'C';
      return this.reply(200, 'Canal de données en clair.');
    }
    this.reply(504, 'Niveau de protection non supporté.');
  }

  cmd_USER(arg) {
    if (this.user) return this.reply(503, 'Déjà connecté.');
    if (this._tlsRequired() && !this.secure) return this.reply(530, 'Connexion chiffrée requise (AUTH TLS).');
    this.pendingUser = arg.trim();
    this.reply(331, `Mot de passe requis pour ${this.pendingUser}.`);
  }

  async cmd_PASS(arg) {
    if (this.user) return this.reply(503, 'Déjà connecté.');
    if (!this.pendingUser) return this.reply(503, 'Envoyez USER avant PASS.');
    const name = this.pendingUser;
    this.pendingUser = null;
    const u = this.store.findUserByName(name);
    const valid = !!u && (await verifyPassword(arg, u.passwordHash));
    if (this.closed) return;
    if (!valid) {
      return this._loginFailed(name, u ? 'mot de passe incorrect' : 'utilisateur inconnu');
    }
    // Compte supprimé ou désactivé pendant la vérification
    if (!u.enabled || !this.store.data.users.includes(u)) return this._loginDenied(name, 'compte désactivé');
    if (u.allowedIps.length && !u.allowedIps.some((r) => matchRule(this.ip, r))) {
      return this._loginDenied(name, 'adresse IP non autorisée pour ce compte');
    }
    const eff = this.store.effective(u);
    if (!withinHours(eff.limits.allowedHours)) return this._loginDenied(name, 'hors plage horaire autorisée');
    if (eff.limits.maxSessions) {
      const n = this.server.sessionsOf(u.id).length;
      if (n >= eff.limits.maxSessions) return this._loginDenied(name, `nombre maximal de sessions atteint (${eff.limits.maxSessions})`);
    }
    if (!eff.mounts.length) return this._loginDenied(name, 'aucun dossier configuré pour ce compte');
    this.user = u;
    this.limits = eff.limits;
    this.vfs = new VFS(eff.mounts);
    this.cwd = '/';
    this.server.security.recordSuccess(this.ip);
    if (needsRehash(u.passwordHash)) this.store.upgradePassword(u.id, arg);
    this.log('login', { message: this.secure ? 'TLS' : 'en clair' });
    this.reply(230, `Bienvenue ${u.name}.`);
  }

  async _loginFailed(name, reason) {
    this.failedLogins++;
    this.log('login_failed', { user: name, message: reason });
    const banned = this.server.security.recordFailure(this.ip);
    await sleep(1000);
    this.reply(530, 'Identifiants invalides.');
    if (banned || this.failedLogins >= 3) this.close();
  }

  _loginDenied(name, reason) {
    this.log('login_denied', { user: name, message: reason });
    this.reply(530, `Connexion refusée : ${reason}.`);
  }

  // Réévalue droits/limites après modification de la configuration.
  refresh() {
    if (!this.user) return;
    const u = this.store.data.users.find((x) => x.id === this.user.id);
    if (!u || !u.enabled) return this.kick('Compte supprimé ou désactivé.');
    const eff = this.store.effective(u);
    this.user = u;
    this.limits = eff.limits;
    this.vfs = new VFS(eff.mounts);
  }

  // ---------- Commandes d'information ----------

  cmd_SYST() { this.reply(215, 'UNIX Type: L8'); }
  cmd_NOOP() { this.reply(200, 'OK.'); }
  cmd_CLNT() { this.reply(200, 'OK.'); }
  cmd_ALLO() { this.reply(202, 'Inutile.'); }

  cmd_FEAT() {
    const f = ['Fonctionnalités :', ' UTF8', ' MLST type*;size*;modify*;perm*;', ' MLSD', ' SIZE', ' MDTM', ' MFMT', ' REST STREAM', ' EPSV', ' TVFS'];
    if (this.store.settings.allowActiveMode) f.push(' EPRT');
    if (this.server.tlsContext) f.push(' AUTH TLS', ' PBSZ', ' PROT');
    f.push('Fin');
    this.reply(211, f);
  }

  cmd_OPTS(arg) {
    const a = arg.trim().toUpperCase();
    if (a === 'UTF8 ON' || a === 'UTF8') return this.reply(200, 'UTF8 activé.');
    if (a.startsWith('MLST')) return this.reply(200, 'MLST OPTS type;size;modify;perm;');
    this.reply(501, 'Option non supportée.');
  }

  cmd_HELP() {
    const cmds = Object.getOwnPropertyNames(FtpSession.prototype).filter((n) => n.startsWith('cmd_')).map((n) => n.slice(4));
    this.reply(214, ['Commandes reconnues :', ' ' + cmds.join(' '), 'Fin']);
  }

  cmd_STAT(arg) {
    if (arg) return this.reply(504, 'STAT avec argument non supporté, utilisez LIST.');
    const lines = [
      'Statut ServerFTP',
      ` Connecté depuis ${this.ip}`,
      ` Utilisateur : ${this.username || '(non identifié)'}`,
      ` TLS : ${this.secure ? 'oui' : 'non'}, PROT ${this.prot}`,
      this.transfer ? ` Transfert en cours : ${this.transfer.path} (${this.transfer.bytes} octets)` : ' Aucun transfert en cours',
      'Fin',
    ];
    this.reply(211, lines);
  }

  cmd_TYPE(arg) {
    const t = arg.trim().toUpperCase();
    if (['A', 'A N', 'I', 'L 8', 'L8'].includes(t)) return this.reply(200, `Type ${t}.`);
    this.reply(504, 'Type non supporté.');
  }

  cmd_MODE(arg) { arg.trim().toUpperCase() === 'S' ? this.reply(200, 'Mode S.') : this.reply(504, 'Seul le mode S est supporté.'); }
  cmd_STRU(arg) { arg.trim().toUpperCase() === 'F' ? this.reply(200, 'Structure F.') : this.reply(504, 'Seule la structure F est supportée.'); }

  cmd_QUIT() {
    this.reply(221, 'Au revoir.');
    this.close(true);
  }

  // ---------- Navigation ----------

  _q(p) { return `"${p.replace(/"/g, '""')}"`; }

  cmd_PWD() { this.reply(257, `${this._q(this.cwd)} est le dossier courant.`); }
  cmd_XPWD() { this.cmd_PWD(); }

  async cmd_CWD(arg) {
    const v = this.vfs.abs(this.cwd, arg);
    if (!this.vfs.isVirtualDir(v)) {
      const r = await this.vfs.resolve(v);
      const st = await fs.promises.stat(r.local);
      if (!st.isDirectory()) throw new FtpError(550, "N'est pas un dossier.");
    }
    this.cwd = v;
    this.reply(250, `Dossier courant : ${v}`);
  }

  cmd_XCWD(arg) { return this.cmd_CWD(arg); }
  cmd_CDUP() { return this.cmd_CWD('..'); }
  cmd_XCUP() { return this.cmd_CWD('..'); }

  // ---------- Connexion de données ----------

  _closeData() {
    if (this.pasv) {
      this.pasv.srv.close();
      this.pasv.promise.then((s) => s.destroy(), () => {});
      this.pasv = null;
    }
    this.active = null;
  }

  async _openPassive() {
    this._closeData();
    const srv = await this.server.allocPassive();
    const port = srv.address().port;
    let timer;
    const promise = new Promise((resolve, reject) => {
      timer = setTimeout(() => { srv.close(); reject(new FtpError(425, 'Délai de connexion de données dépassé.')); }, 30000);
      srv.on('connection', (s) => {
        if (normalizeIp(s.remoteAddress) !== this.ip) {
          // Protection contre le vol de connexion de données
          this.log('security', { message: `connexion de données refusée depuis ${s.remoteAddress}` });
          return s.destroy();
        }
        clearTimeout(timer);
        srv.close();
        resolve(s);
      });
    });
    promise.catch(() => {});
    this.pasv = { srv, port, promise };
    return port;
  }

  _pasvAddress() {
    const local = normalizeIp(this.socket.localAddress || (this.socket._parent && this.socket._parent.localAddress));
    const pub = this.store.settings.publicIp;
    if (pub && !isPrivateIp(this.ip)) return pub;
    return local;
  }

  async cmd_PASV() {
    const addr = this._pasvAddress();
    if (!net.isIPv4(addr)) return this.reply(425, 'PASV impossible en IPv6, utilisez EPSV.');
    const port = await this._openPassive();
    this.reply(227, `Mode passif (${addr.split('.').join(',')},${port >> 8},${port & 255}).`);
  }

  async cmd_EPSV(arg) {
    if (arg.trim().toUpperCase() === 'ALL') return this.reply(200, 'EPSV ALL accepté.');
    const port = await this._openPassive();
    this.reply(229, `Mode passif étendu (|||${port}|).`);
  }

  _setActive(host, port) {
    if (!this.store.settings.allowActiveMode) return this.reply(500, 'Mode actif désactivé, utilisez PASV.');
    if (normalizeIp(host) !== this.ip) return this.reply(500, "L'adresse doit être celle du client.");
    if (!(port >= 1024 && port <= 65535)) return this.reply(500, 'Port invalide.');
    this._closeData();
    this.active = { host, port };
    this.reply(200, 'Commande PORT OK.');
  }

  cmd_PORT(arg) {
    const p = arg.split(',').map(Number);
    if (p.length !== 6 || p.some((n) => !(n >= 0 && n <= 255))) return this.reply(501, 'Syntaxe PORT invalide.');
    this._setActive(p.slice(0, 4).join('.'), p[4] * 256 + p[5]);
  }

  cmd_EPRT(arg) {
    const d = arg[0];
    const parts = arg.split(d);
    if (parts.length < 4) return this.reply(501, 'Syntaxe EPRT invalide.');
    this._setActive(parts[2], Number(parts[3]));
  }

  async _dataSocket() {
    if (this._tlsRequired() && this.prot !== 'P') throw new FtpError(521, 'PROT P requis pour les transferts.');
    let sock;
    if (this.pasv) {
      const p = this.pasv;
      this.pasv = null;
      sock = await p.promise;
    } else if (this.active) {
      const a = this.active;
      this.active = null;
      sock = await new Promise((resolve, reject) => {
        const s = net.connect({ host: a.host, port: a.port });
        const t = setTimeout(() => { s.destroy(); reject(new FtpError(425, 'Connexion active impossible.')); }, 15000);
        s.once('connect', () => { clearTimeout(t); resolve(s); });
        s.once('error', () => { clearTimeout(t); reject(new FtpError(425, 'Connexion active impossible.')); });
      });
    } else {
      throw new FtpError(425, "Utilisez PASV ou EPSV d'abord.");
    }
    sock.on('error', () => {});
    if (this.prot === 'P') {
      const t = new tls.TLSSocket(sock, { isServer: true, secureContext: this.server.tlsContext });
      t.on('error', () => {});
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new FtpError(425, 'Négociation TLS des données expirée.')), 15000);
        t.once('secure', () => { clearTimeout(timer); resolve(); });
        t.once('error', (e) => { clearTimeout(timer); reject(new FtpError(425, `TLS données : ${e.message}`)); });
        t.once('close', () => { clearTimeout(timer); reject(new FtpError(425, 'Connexion de données fermée.')); });
      });
      sock = t;
    } else {
      sock.resume();
    }
    return sock;
  }

  // Exécute un transfert : 150, ouverture données, fn(), 226/4xx, journalisation.
  async _transfer(kind, vpath, fn, extra = {}) {
    if (this.transfer) throw new FtpError(425, 'Un transfert est déjà en cours.');
    const t = {
      kind,
      dir: kind === 'list' ? 'down' : kind,
      path: vpath,
      bytes: 0,
      size: extra.size ?? null,
      startedAt: Date.now(),
      socket: null,
      aborted: false,
      speed: 0,
      lastBytes: 0,
    };
    let finish;
    t.done = new Promise((r) => { finish = r; });
    this.transfer = t;
    this.reply(150, kind === 'list' ? 'Envoi du listing.' : `Ouverture de la connexion de données pour ${path.posix.basename(vpath)}.`);
    let ok = false;
    let error = null;
    try {
      t.socket = await this._dataSocket();
      if (t.aborted) throw new FtpError(426, 'Transfert interrompu.');
      await fn(t.socket, t);
      ok = true;
    } catch (e) {
      error = e;
    }
    try { if (t.socket) t.socket.destroySoon ? t.socket.destroySoon() : t.socket.end(); } catch { /* ignore */ }
    if (extra.after) await extra.after(ok, t).catch(() => {});
    this.transfer = null;
    if (ok) this.reply(226, 'Transfert terminé.');
    else if (error instanceof FtpError) this.reply(error.code, error.message);
    else if (t.aborted) this.reply(426, 'Transfert interrompu.');
    else if (error && /^E[A-Z]+$/.test(error.code || '') && !['ECONNRESET', 'EPIPE', 'ERR_STREAM_PREMATURE_CLOSE'].includes(error.code)) this.reply(...fsErrorToReply(error));
    else this.reply(426, 'Connexion de données fermée, transfert interrompu.');
    if (kind !== 'list') {
      const durationMs = Date.now() - t.startedAt;
      if (ok) this.audit.countFile(this.username);
      if (ok) kind === 'up' ? this.filesUp++ : this.filesDown++;
      this.log(kind === 'up' ? 'upload' : 'download', {
        path: vpath,
        bytes: t.bytes,
        durationMs,
        ok,
        message: ok ? (extra.note || undefined) : error instanceof FtpError ? error.message : t.aborted ? 'interrompu' : (error && error.message) || 'échec',
      });
    }
    finish();
  }

  _throttle(t, dir, check) {
    return new Throttle(
      () => this.server.rateFor(this, dir),
      (n) => {
        t.bytes += n;
        if (dir === 'up') this.totalUp += n; else this.totalDown += n;
        this.server.count(dir, n);
        // Compté en continu : quotas journaliers partagés entre sessions et stats à jour
        this.audit.addUsage(this.username, dir, n);
        if (check) check(t.bytes);
      },
    );
  }

  async cmd_ABOR() {
    const t = this.transfer;
    if (!t) {
      this._closeData();
      return this.reply(226, 'Aucun transfert en cours.');
    }
    t.aborted = true;
    if (t.socket) t.socket.destroy();
    await t.done;
    this.reply(226, 'ABOR traité.');
  }

  // ---------- Listings ----------

  async _entries(v) {
    const entries = [];
    if (!this.vfs.isVirtualDir(v)) {
      const r = await this.vfs.resolve(v, 'list');
      const dirents = await fs.promises.readdir(r.local, { withFileTypes: true });
      const stats = await statAll(dirents.map((d) => path.join(r.local, d.name)));
      dirents.forEach((d, i) => {
        const st = stats[i];
        if (!st) return; // fichier inaccessible : ignoré
        entries.push({ name: d.name, isDir: st.isDirectory(), size: st.isDirectory() ? 0 : st.size, mtime: st.mtime, perms: r.mount.perms });
      });
    }
    for (const name of this.vfs.childMounts(v)) {
      const i = entries.findIndex((e) => e.name.toLowerCase() === name.toLowerCase());
      if (i >= 0) entries.splice(i, 1);
      const f = this.vfs.find(path.posix.join(v, name));
      entries.push({ name, isDir: true, size: 0, mtime: new Date(), perms: f ? f.mount.perms : { list: true } });
    }
    return entries;
  }

  async _target(arg) {
    // Ignore les options type "-la" envoyées par certains clients
    const p = arg.split(' ').filter((s) => s && !s.startsWith('-')).join(' ');
    const v = this.vfs.abs(this.cwd, p);
    if (this.vfs.isVirtualDir(v)) return { v, isDir: true };
    const r = await this.vfs.resolve(v, 'list');
    const st = await fs.promises.stat(r.local);
    return { v, isDir: st.isDirectory(), st, r };
  }

  async _sendLines(kind, v, lines) {
    await this._transfer('list', v, async (sock) => {
      const data = Buffer.from(lines.length ? lines.join('\r\n') + '\r\n' : '', 'utf8');
      await new Promise((resolve, reject) => {
        sock.once('error', reject);
        sock.end(data, resolve);
      });
    });
  }

  async cmd_LIST(arg) {
    const tg = await this._target(arg);
    const entries = tg.isDir
      ? await this._entries(tg.v)
      : [{ name: path.posix.basename(tg.v), isDir: false, size: tg.st.size, mtime: tg.st.mtime, perms: tg.r.mount.perms }];
    await this._sendLines('list', tg.v, entries.map(unixLine));
  }

  async cmd_NLST(arg) {
    const tg = await this._target(arg);
    const entries = tg.isDir ? await this._entries(tg.v) : [{ name: path.posix.basename(tg.v) }];
    await this._sendLines('list', tg.v, entries.map((e) => e.name));
  }

  async cmd_MLSD(arg) {
    const tg = await this._target(arg);
    if (!tg.isDir) throw new FtpError(501, "N'est pas un dossier.");
    const entries = await this._entries(tg.v);
    await this._sendLines('list', tg.v, entries.map((e) => mlsxLine(e)));
  }

  async cmd_MLST(arg) {
    const tg = await this._target(arg);
    const f = this.vfs.find(tg.v);
    const e = tg.st
      ? { name: tg.v, isDir: tg.isDir, size: tg.st.size, mtime: tg.st.mtime, perms: tg.r.mount.perms }
      : { name: tg.v, isDir: true, size: 0, mtime: new Date(), perms: f ? f.mount.perms : { list: true } };
    this.reply(250, ['Listing ' + tg.v, ' ' + mlsxLine(e, tg.isDir && tg.v === this.cwd ? 'cdir' : undefined), 'Fin']);
  }

  // ---------- Informations fichiers ----------

  async _fileStat(arg) {
    const v = this.vfs.abs(this.cwd, arg);
    const r = await this.vfs.resolve(v);
    if (!r.mount.perms.read && !r.mount.perms.list) throw new FtpError(550, 'Permission refusée.');
    const st = await fs.promises.stat(r.local);
    return { v, r, st };
  }

  async cmd_SIZE(arg) {
    const { st } = await this._fileStat(arg);
    if (st.isDirectory()) throw new FtpError(550, 'Est un dossier.');
    this.reply(213, String(st.size));
  }

  async cmd_MDTM(arg) {
    const { st } = await this._fileStat(arg);
    this.reply(213, mlsxTime(st.mtime));
  }

  async cmd_MFMT(arg) {
    const m = /^(\d{14})\s+(.+)$/.exec(arg);
    if (!m) return this.reply(501, 'Syntaxe : MFMT AAAAMMJJHHMMSS chemin');
    const v = this.vfs.abs(this.cwd, m[2]);
    const r = await this.vfs.resolve(v, 'write');
    const s = m[1];
    const d = new Date(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12), +s.slice(12, 14)));
    await fs.promises.utimes(r.local, d, d);
    this.reply(213, `Modify=${s}; ${m[2]}`);
  }

  cmd_REST(arg) {
    const n = Number(arg.trim());
    if (!Number.isInteger(n) || n < 0) return this.reply(501, 'Position invalide.');
    this.rest = n;
    this.reply(350, `Reprise à ${n}.`);
  }

  // ---------- Transferts ----------

  async cmd_RETR(arg) {
    const v = this.vfs.abs(this.cwd, arg);
    const r = await this.vfs.resolve(v, 'read');
    const st = await fs.promises.stat(r.local);
    if (st.isDirectory()) throw new FtpError(550, 'Est un dossier.');
    const offset = Math.min(this.rest, st.size);
    this.rest = 0;
    const lim = this.limits.dailyDownloadMB * MB;
    const used = this.audit.getUsage(this.username).down;
    if (lim && used >= lim) {
      this.log('limit', { path: v, message: 'volume de téléchargement journalier atteint' });
      throw new FtpError(451, 'Volume de téléchargement journalier atteint.');
    }
    await this._transfer('down', v, async (sock, t) => {
      const rs = fs.createReadStream(r.local, { start: offset, highWaterMark: IO_BUF });
      const th = this._throttle(t, 'down', () => {
        if (lim && this.audit.getUsage(this.username).down > lim) throw new FtpError(451, 'Volume de téléchargement journalier atteint.');
      });
      await pipeline(rs, th, sock);
    }, { size: st.size - offset, note: offset ? `reprise à ${offset}` : undefined });
  }

  cmd_STOR(arg) { return this._store(arg, false); }
  cmd_APPE(arg) { return this._store(arg, true); }

  async _store(arg, append) {
    const v = this.vfs.abs(this.cwd, arg);
    const r = await this.vfs.resolve(v, 'write');
    let oldSize = 0;
    let existed = false;
    try {
      const st = await fs.promises.stat(r.local);
      if (st.isDirectory()) throw new FtpError(550, 'Est un dossier.');
      oldSize = st.size;
      existed = true;
    } catch (e) {
      if (e instanceof FtpError) throw e;
    }
    const offset = this.rest;
    this.rest = 0;
    const quota = this.limits.quotaMB * MB;
    const diskUsed = quota ? await this.server.diskUsage(this) : 0;
    if (quota && diskUsed >= quota) {
      this.log('limit', { path: v, message: 'quota disque atteint' });
      throw new FtpError(552, 'Quota disque atteint.');
    }
    const lim = this.limits.dailyUploadMB * MB;
    const used = this.audit.getUsage(this.username).up;
    if (lim && used >= lim) {
      this.log('limit', { path: v, message: "volume d'envoi journalier atteint" });
      throw new FtpError(451, "Volume d'envoi journalier atteint.");
    }
    // Taille conservée du fichier existant (non comptée dans le delta de quota)
    const kept = append ? oldSize : offset > 0 ? Math.min(offset, oldSize) : 0;
    let quotaHit = false;
    await this._transfer('up', v, async (sock, t) => {
      const mode = append ? { flags: 'a' } : offset > 0 ? { flags: 'r+', start: offset } : { flags: 'w' };
      const ws = fs.createWriteStream(r.local, { ...mode, highWaterMark: IO_BUF });
      const th = this._throttle(t, 'up', (b) => {
        if (quota && diskUsed - oldSize + kept + b > quota) { quotaHit = true; throw new FtpError(552, 'Quota disque dépassé, transfert interrompu.'); }
        if (lim && this.audit.getUsage(this.username).up > lim) throw new FtpError(451, "Volume d'envoi journalier atteint.");
      });
      await pipeline(sock, th, ws);
    }, {
      note: append ? 'ajout' : offset ? `reprise à ${offset}` : existed ? 'écrasement' : undefined,
      after: async () => {
        if (quotaHit && !existed) await fs.promises.unlink(r.local).catch(() => {});
        let newSize = 0;
        try { newSize = (await fs.promises.stat(r.local)).size; } catch { /* supprimé */ }
        this.server.adjustDisk(this, newSize - oldSize);
      },
    });
  }

  // ---------- Gestion de fichiers ----------

  async cmd_DELE(arg) {
    const v = this.vfs.abs(this.cwd, arg);
    const r = await this.vfs.resolve(v, 'delete');
    const st = await fs.promises.stat(r.local);
    if (st.isDirectory()) throw new FtpError(550, 'Est un dossier, utilisez RMD.');
    await fs.promises.unlink(r.local);
    this.server.adjustDisk(this, -st.size);
    this.log('delete', { path: v, bytes: st.size });
    this.reply(250, 'Fichier supprimé.');
  }

  async cmd_RMD(arg) {
    const v = this.vfs.abs(this.cwd, arg);
    if (this.vfs.isVirtualDir(v)) throw new FtpError(550, 'Dossier virtuel, suppression impossible.');
    const r = await this.vfs.resolve(v, 'delete');
    if (r.isRoot) throw new FtpError(550, "Impossible de supprimer la racine d'un montage.");
    await fs.promises.rmdir(r.local);
    this.log('rmdir', { path: v });
    this.reply(250, 'Dossier supprimé.');
  }

  cmd_XRMD(arg) { return this.cmd_RMD(arg); }

  async cmd_MKD(arg) {
    const v = this.vfs.abs(this.cwd, arg);
    if (this.vfs.isVirtualDir(v)) throw new FtpError(550, 'Existe déjà.');
    const r = await this.vfs.resolve(v, 'mkdir');
    await fs.promises.mkdir(r.local);
    this.log('mkdir', { path: v });
    this.reply(257, `${this._q(v)} créé.`);
  }

  cmd_XMKD(arg) { return this.cmd_MKD(arg); }

  async cmd_RNFR(arg) {
    const v = this.vfs.abs(this.cwd, arg);
    if (this.vfs.isVirtualDir(v)) throw new FtpError(550, 'Dossier virtuel, renommage impossible.');
    const r = await this.vfs.resolve(v, 'rename');
    if (r.isRoot) throw new FtpError(550, "Impossible de renommer la racine d'un montage.");
    await fs.promises.stat(r.local);
    this.renameFrom = { v, r };
    this.reply(350, 'Prêt pour RNTO.');
  }

  async cmd_RNTO(arg) {
    const from = this.renameFrom;
    this.renameFrom = null;
    if (!from) return this.reply(503, 'Envoyez RNFR avant RNTO.');
    const v = this.vfs.abs(this.cwd, arg);
    const r = await this.vfs.resolve(v, 'rename');
    if (r.mount !== from.r.mount) throw new FtpError(553, 'Renommage entre deux dossiers montés différents impossible.');
    const exists = await fs.promises.stat(r.local).then(() => true, () => false);
    if (exists && r.local.toLowerCase() !== from.r.local.toLowerCase()) throw new FtpError(553, 'La cible existe déjà.');
    await fs.promises.rename(from.r.local, r.local);
    this.log('rename', { path: from.v, target: v });
    this.reply(250, 'Renommage effectué.');
  }

  cmd_SITE() { this.reply(502, 'Commandes SITE non supportées.'); }

  // ---------- Cycle de vie ----------

  info() {
    const t = this.transfer;
    return {
      id: this.id,
      ip: this.ip,
      port: this.remotePort,
      user: this.username,
      connectedAt: this.connectedAt,
      lastActivity: this.lastActivity,
      secure: this.secure,
      prot: this.prot,
      cwd: this.cwd,
      lastCommand: this.lastCommand,
      totalUp: this.totalUp,
      totalDown: this.totalDown,
      filesUp: this.filesUp,
      filesDown: this.filesDown,
      transfer: t && t.kind !== 'list' ? { dir: t.dir, path: t.path, bytes: t.bytes, size: t.size, speed: t.speed, startedAt: t.startedAt } : null,
    };
  }

  kick(reason = 'Déconnecté par l\'administrateur.') {
    if (this.closed) return;
    this.log('kick', { message: reason });
    this.reply(421, reason);
    this.close();
  }

  close(graceful = false) {
    if (this.closed) return;
    if (this.transfer) { this.transfer.aborted = true; this.transfer.socket?.destroy(); }
    this._closeData();
    const s = this.socket;
    if (graceful) { s.end(); setTimeout(() => s.destroy(), 2000).unref(); } else { s.end(); setTimeout(() => s.destroy(), 200).unref(); }
    this._onClose();
  }

  _onClose() {
    if (this.closed) return;
    this.closed = true;
    this._closeData();
    if (this.transfer) { this.transfer.aborted = true; this.transfer.socket?.destroy(); }
    this.log('disconnect', { durationMs: Date.now() - this.connectedAt, message: `↑ ${this.totalUp} o, ↓ ${this.totalDown} o` });
    this.server._removeSession(this);
  }
}

module.exports = { FtpSession, withinHours };
