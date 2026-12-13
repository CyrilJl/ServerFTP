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
const { L } = require('../i18n');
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
    case 'ENOENT': return [550, L('Fichier ou dossier introuvable.', 'File or directory not found.')];
    case 'EEXIST': return [550, L('Existe déjà.', 'Already exists.')];
    case 'ENOTEMPTY': return [550, L("Le dossier n'est pas vide.", 'Directory not empty.')];
    case 'EISDIR': return [550, L('Est un dossier.', 'Is a directory.')];
    case 'ENOTDIR': return [550, L("N'est pas un dossier.", 'Not a directory.')];
    case 'EACCES':
    case 'EPERM':
    case 'EBUSY': return [550, L('Accès refusé par le système (fichier verrouillé ou droits NTFS).', 'Access denied by the system (locked file or NTFS permissions).')];
    case 'ENOSPC': return [552, L('Espace disque insuffisant.', 'Insufficient disk space.')];
    default: return [451, L(`Erreur locale : ${e.message}`, `Local error: ${e.message}`)];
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
    if (this.buf.length > 8192) this.kick(L('Ligne de commande trop longue.', 'Command line too long.'));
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
    if (!fn) return this.reply(502, L(`Commande ${cmd} non implémentée.`, `Command ${cmd} not implemented.`));
    if (!this.user && !PRE_AUTH.has(cmd)) return this.reply(530, L('Veuillez vous identifier.', 'Please log in.'));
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
        this.reply(451, L('Erreur interne.', 'Internal error.'));
        this.log('error', { message: `${cmd}: ${e && e.stack ? e.stack : e}` });
      }
    }
  }

  // ---------- Connexion / authentification ----------

  _tlsRequired() { return this.store.settings.tlsMode === 'require'; }

  cmd_AUTH(arg) {
    const mech = arg.trim().toUpperCase();
    if (!['TLS', 'TLS-C', 'SSL', 'TLS-P'].includes(mech)) return this.reply(504, L('Mécanisme non supporté.', 'Mechanism not supported.'));
    if (!this.server.tlsContext) return this.reply(431, L('TLS indisponible sur ce serveur.', 'TLS unavailable on this server.'));
    if (this.secure) return this.reply(503, L('Déjà en TLS.', 'Already using TLS.'));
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
    if (!this.secure) return this.reply(503, L('AUTH TLS requis avant PBSZ.', 'AUTH TLS required before PBSZ.'));
    this.reply(200, 'PBSZ=0');
  }

  cmd_PROT(arg) {
    if (!this.secure) return this.reply(503, L('AUTH TLS requis avant PROT.', 'AUTH TLS required before PROT.'));
    const p = arg.trim().toUpperCase();
    if (p === 'P') { this.prot = 'P'; return this.reply(200, L('Canal de données protégé.', 'Data channel protected.')); }
    if (p === 'C') {
      if (this._tlsRequired()) return this.reply(534, L('Le serveur exige un canal de données chiffré.', 'The server requires an encrypted data channel.'));
      this.prot = 'C';
      return this.reply(200, L('Canal de données en clair.', 'Data channel in clear text.'));
    }
    this.reply(504, L('Niveau de protection non supporté.', 'Protection level not supported.'));
  }

  cmd_USER(arg) {
    if (this.user) return this.reply(503, L('Déjà connecté.', 'Already logged in.'));
    if (this._tlsRequired() && !this.secure) return this.reply(530, L('Connexion chiffrée requise (AUTH TLS).', 'Encrypted connection required (AUTH TLS).'));
    this.pendingUser = arg.trim();
    this.reply(331, L(`Mot de passe requis pour ${this.pendingUser}.`, `Password required for ${this.pendingUser}.`));
  }

  async cmd_PASS(arg) {
    if (this.user) return this.reply(503, L('Déjà connecté.', 'Already logged in.'));
    if (!this.pendingUser) return this.reply(503, L('Envoyez USER avant PASS.', 'Send USER before PASS.'));
    const name = this.pendingUser;
    this.pendingUser = null;
    const u = this.store.findUserByName(name);
    const valid = !!u && (await verifyPassword(arg, u.passwordHash));
    if (this.closed) return;
    if (!valid) {
      return this._loginFailed(name, u ? L('mot de passe incorrect', 'wrong password') : L('utilisateur inconnu', 'unknown user'));
    }
    // Compte supprimé ou désactivé pendant la vérification
    if (!u.enabled || !this.store.data.users.includes(u)) return this._loginDenied(name, L('compte désactivé', 'account disabled'));
    if (u.allowedIps.length && !u.allowedIps.some((r) => matchRule(this.ip, r))) {
      return this._loginDenied(name, L('adresse IP non autorisée pour ce compte', 'IP address not allowed for this account'));
    }
    const eff = this.store.effective(u);
    if (!withinHours(eff.limits.allowedHours)) return this._loginDenied(name, L('hors plage horaire autorisée', 'outside the allowed time window'));
    if (eff.limits.maxSessions) {
      const n = this.server.sessionsOf(u.id).length;
      if (n >= eff.limits.maxSessions) return this._loginDenied(name, L(`nombre maximal de sessions atteint (${eff.limits.maxSessions})`, `session limit reached (${eff.limits.maxSessions})`));
    }
    if (!eff.mounts.length) return this._loginDenied(name, L('aucun dossier configuré pour ce compte', 'no folder configured for this account'));
    this.user = u;
    this.limits = eff.limits;
    this.vfs = new VFS(eff.mounts);
    this.cwd = '/';
    this.server.security.recordSuccess(this.ip);
    if (needsRehash(u.passwordHash)) this.store.upgradePassword(u.id, arg);
    this.log('login', { message: this.secure ? 'TLS' : L('en clair', 'clear text') });
    this.reply(230, L(`Bienvenue ${u.name}.`, `Welcome ${u.name}.`));
  }

  async _loginFailed(name, reason) {
    this.failedLogins++;
    this.log('login_failed', { user: name, message: reason });
    const banned = this.server.security.recordFailure(this.ip);
    await sleep(1000);
    this.reply(530, L('Identifiants invalides.', 'Invalid credentials.'));
    if (banned || this.failedLogins >= 3) this.close();
  }

  _loginDenied(name, reason) {
    this.log('login_denied', { user: name, message: reason });
    this.reply(530, L(`Connexion refusée : ${reason}.`, `Login refused: ${reason}.`));
  }

  // Réévalue droits/limites après modification de la configuration.
  refresh() {
    if (!this.user) return;
    const u = this.store.data.users.find((x) => x.id === this.user.id);
    if (!u || !u.enabled) return this.kick(L('Compte supprimé ou désactivé.', 'Account deleted or disabled.'));
    const eff = this.store.effective(u);
    this.user = u;
    this.limits = eff.limits;
    this.vfs = new VFS(eff.mounts);
  }

  // ---------- Commandes d'information ----------

  cmd_SYST() { this.reply(215, 'UNIX Type: L8'); }
  cmd_NOOP() { this.reply(200, 'OK.'); }
  cmd_CLNT() { this.reply(200, 'OK.'); }
  cmd_ALLO() { this.reply(202, L('Inutile.', 'Not needed.')); }

  cmd_FEAT() {
    const f = [L('Fonctionnalités :', 'Features:'), ' UTF8', ' MLST type*;size*;modify*;perm*;', ' MLSD', ' SIZE', ' MDTM', ' MFMT', ' REST STREAM', ' EPSV', ' TVFS'];
    if (this.store.settings.allowActiveMode) f.push(' EPRT');
    if (this.server.tlsContext) f.push(' AUTH TLS', ' PBSZ', ' PROT');
    f.push('Fin');
    this.reply(211, f);
  }

  cmd_OPTS(arg) {
    const a = arg.trim().toUpperCase();
    if (a === 'UTF8 ON' || a === 'UTF8') return this.reply(200, L('UTF8 activé.', 'UTF8 enabled.'));
    if (a.startsWith('MLST')) return this.reply(200, 'MLST OPTS type;size;modify;perm;');
    this.reply(501, L('Option non supportée.', 'Option not supported.'));
  }

  cmd_HELP() {
    const cmds = Object.getOwnPropertyNames(FtpSession.prototype).filter((n) => n.startsWith('cmd_')).map((n) => n.slice(4));
    this.reply(214, [L('Commandes reconnues :', 'Recognized commands:'), ' ' + cmds.join(' '), L('Fin', 'End')]);
  }

  cmd_STAT(arg) {
    if (arg) return this.reply(504, L('STAT avec argument non supporté, utilisez LIST.', 'STAT with argument not supported, use LIST.'));
    const lines = [
      'Statut ServerFTP',
      L(` Connecté depuis ${this.ip}`, ` Connected from ${this.ip}`),
      L(` Utilisateur : ${this.username || '(non identifié)'}`, ` User: ${this.username || '(not logged in)'}`),
      ` TLS : ${this.secure ? 'oui' : 'non'}, PROT ${this.prot}`,
      this.transfer ? ` Transfert en cours : ${this.transfer.path} (${this.transfer.bytes} octets)` : ' Aucun transfert en cours',
      'Fin',
    ];
    this.reply(211, lines);
  }

  cmd_TYPE(arg) {
    const t = arg.trim().toUpperCase();
    if (['A', 'A N', 'I', 'L 8', 'L8'].includes(t)) return this.reply(200, `Type ${t}.`);
    this.reply(504, L('Type non supporté.', 'Type not supported.'));
  }

  cmd_MODE(arg) { arg.trim().toUpperCase() === 'S' ? this.reply(200, 'Mode S.') : this.reply(504, L('Seul le mode S est supporté.', 'Only mode S is supported.')); }
  cmd_STRU(arg) { arg.trim().toUpperCase() === 'F' ? this.reply(200, 'Structure F.') : this.reply(504, L('Seule la structure F est supportée.', 'Only structure F is supported.')); }

  cmd_QUIT() {
    this.reply(221, L('Au revoir.', 'Goodbye.'));
    this.close(true);
  }

  // ---------- Navigation ----------

  _q(p) { return `"${p.replace(/"/g, '""')}"`; }

  cmd_PWD() { this.reply(257, L(`${this._q(this.cwd)} est le dossier courant.`, `${this._q(this.cwd)} is the current directory.`)); }
  cmd_XPWD() { this.cmd_PWD(); }

  async cmd_CWD(arg) {
    const v = this.vfs.abs(this.cwd, arg);
    if (!this.vfs.isVirtualDir(v)) {
      const r = await this.vfs.resolve(v);
      const st = await fs.promises.stat(r.local);
      if (!st.isDirectory()) throw new FtpError(550, L("N'est pas un dossier.", 'Not a directory.'));
    }
    this.cwd = v;
    this.reply(250, L(`Dossier courant : ${v}`, `Current directory: ${v}`));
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
      timer = setTimeout(() => { srv.close(); reject(new FtpError(425, L('Délai de connexion de données dépassé.', 'Data connection timed out.'))); }, 30000);
      srv.on('connection', (s) => {
        if (normalizeIp(s.remoteAddress) !== this.ip) {
          // Protection contre le vol de connexion de données
          this.log('security', { message: L(`connexion de données refusée depuis ${s.remoteAddress}`, `data connection refused from ${s.remoteAddress}`) });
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
    if (!net.isIPv4(addr)) return this.reply(425, L('PASV impossible en IPv6, utilisez EPSV.', 'PASV not possible over IPv6, use EPSV.'));
    const port = await this._openPassive();
    this.reply(227, `${L('Mode passif', 'Entering Passive Mode')} (${addr.split('.').join(',')},${port >> 8},${port & 255}).`);
  }

  async cmd_EPSV(arg) {
    if (arg.trim().toUpperCase() === 'ALL') return this.reply(200, L('EPSV ALL accepté.', 'EPSV ALL accepted.'));
    const port = await this._openPassive();
    this.reply(229, `${L('Mode passif étendu', 'Entering Extended Passive Mode')} (|||${port}|).`);
  }

  _setActive(host, port) {
    if (!this.store.settings.allowActiveMode) return this.reply(500, L('Mode actif désactivé, utilisez PASV.', 'Active mode disabled, use PASV.'));
    if (normalizeIp(host) !== this.ip) return this.reply(500, L("L'adresse doit être celle du client.", "The address must be the client's."));
    if (!(port >= 1024 && port <= 65535)) return this.reply(500, L('Port invalide.', 'Invalid port.'));
    this._closeData();
    this.active = { host, port };
    this.reply(200, L('Commande PORT OK.', 'PORT command OK.'));
  }

  cmd_PORT(arg) {
    const p = arg.split(',').map(Number);
    if (p.length !== 6 || p.some((n) => !(n >= 0 && n <= 255))) return this.reply(501, L('Syntaxe PORT invalide.', 'Invalid PORT syntax.'));
    this._setActive(p.slice(0, 4).join('.'), p[4] * 256 + p[5]);
  }

  cmd_EPRT(arg) {
    const d = arg[0];
    const parts = arg.split(d);
    if (parts.length < 4) return this.reply(501, L('Syntaxe EPRT invalide.', 'Invalid EPRT syntax.'));
    this._setActive(parts[2], Number(parts[3]));
  }

  async _dataSocket() {
    if (this._tlsRequired() && this.prot !== 'P') throw new FtpError(521, L('PROT P requis pour les transferts.', 'PROT P required for transfers.'));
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
        const t = setTimeout(() => { s.destroy(); reject(new FtpError(425, L('Connexion active impossible.', 'Cannot open active connection.'))); }, 15000);
        s.once('connect', () => { clearTimeout(t); resolve(s); });
        s.once('error', () => { clearTimeout(t); reject(new FtpError(425, L('Connexion active impossible.', 'Cannot open active connection.'))); });
      });
    } else {
      throw new FtpError(425, L("Utilisez PASV ou EPSV d'abord.", 'Use PASV or EPSV first.'));
    }
    sock.on('error', () => {});
    if (this.prot === 'P') {
      const t = new tls.TLSSocket(sock, { isServer: true, secureContext: this.server.tlsContext });
      t.on('error', () => {});
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new FtpError(425, L('Négociation TLS des données expirée.', 'Data TLS negotiation timed out.'))), 15000);
        t.once('secure', () => { clearTimeout(timer); resolve(); });
        t.once('error', (e) => { clearTimeout(timer); reject(new FtpError(425, L(`TLS données : ${e.message}`, `Data TLS: ${e.message}`))); });
        t.once('close', () => { clearTimeout(timer); reject(new FtpError(425, L('Connexion de données fermée.', 'Data connection closed.'))); });
      });
      sock = t;
    } else {
      sock.resume();
    }
    return sock;
  }

  // Exécute un transfert : 150, ouverture données, fn(), 226/4xx, journalisation.
  async _transfer(kind, vpath, fn, extra = {}) {
    if (this.transfer) throw new FtpError(425, L('Un transfert est déjà en cours.', 'A transfer is already in progress.'));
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
    this.reply(150, kind === 'list' ? L('Envoi du listing.', 'Sending listing.') : L(`Ouverture de la connexion de données pour ${path.posix.basename(vpath)}.`, `Opening data connection for ${path.posix.basename(vpath)}.`));
    let ok = false;
    let error = null;
    try {
      t.socket = await this._dataSocket();
      if (t.aborted) throw new FtpError(426, L('Transfert interrompu.', 'Transfer aborted.'));
      await fn(t.socket, t);
      ok = true;
    } catch (e) {
      error = e;
    }
    try { if (t.socket) t.socket.destroySoon ? t.socket.destroySoon() : t.socket.end(); } catch { /* ignore */ }
    if (extra.after) await extra.after(ok, t).catch(() => {});
    this.transfer = null;
    // Le délai d'inactivité repart de la fin du transfert, pas de la dernière commande :
    // sinon un long téléchargement (lecture vidéo sans saut) entraîne une déconnexion immédiate.
    this.lastActivity = Date.now();
    if (ok) this.reply(226, L('Transfert terminé.', 'Transfer complete.'));
    else if (error instanceof FtpError) this.reply(error.code, error.message);
    else if (t.aborted) this.reply(426, L('Transfert interrompu.', 'Transfer aborted.'));
    else if (error && /^E[A-Z]+$/.test(error.code || '') && !['ECONNRESET', 'EPIPE', 'ERR_STREAM_PREMATURE_CLOSE'].includes(error.code)) this.reply(...fsErrorToReply(error));
    else this.reply(426, L('Connexion de données fermée, transfert interrompu.', 'Data connection closed, transfer aborted.'));
    if (kind !== 'list') {
      const durationMs = Date.now() - t.startedAt;
      if (ok) this.audit.countFile(this.username);
      if (ok) kind === 'up' ? this.filesUp++ : this.filesDown++;
      this.log(kind === 'up' ? 'upload' : 'download', {
        path: vpath,
        bytes: t.bytes,
        durationMs,
        ok,
        message: ok ? (extra.note || undefined) : error instanceof FtpError ? error.message : t.aborted ? L('interrompu', 'aborted') : (error && error.message) || L('échec', 'failed'),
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
      return this.reply(226, L('Aucun transfert en cours.', 'No transfer in progress.'));
    }
    t.aborted = true;
    if (t.socket) t.socket.destroy();
    await t.done;
    this.reply(226, L('ABOR traité.', 'ABOR processed.'));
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
    if (!tg.isDir) throw new FtpError(501, L("N'est pas un dossier.", 'Not a directory.'));
    const entries = await this._entries(tg.v);
    await this._sendLines('list', tg.v, entries.map((e) => mlsxLine(e)));
  }

  async cmd_MLST(arg) {
    const tg = await this._target(arg);
    const f = this.vfs.find(tg.v);
    const e = tg.st
      ? { name: tg.v, isDir: tg.isDir, size: tg.st.size, mtime: tg.st.mtime, perms: tg.r.mount.perms }
      : { name: tg.v, isDir: true, size: 0, mtime: new Date(), perms: f ? f.mount.perms : { list: true } };
    this.reply(250, ['Listing ' + tg.v, ' ' + mlsxLine(e, tg.isDir && tg.v === this.cwd ? 'cdir' : undefined), L('Fin', 'End')]);
  }

  // ---------- Informations fichiers ----------

  async _fileStat(arg) {
    const v = this.vfs.abs(this.cwd, arg);
    const r = await this.vfs.resolve(v);
    if (!r.mount.perms.read && !r.mount.perms.list) throw new FtpError(550, L('Permission refusée.', 'Permission denied.'));
    const st = await fs.promises.stat(r.local);
    return { v, r, st };
  }

  async cmd_SIZE(arg) {
    const { st } = await this._fileStat(arg);
    if (st.isDirectory()) throw new FtpError(550, L('Est un dossier.', 'Is a directory.'));
    this.reply(213, String(st.size));
  }

  async cmd_MDTM(arg) {
    const { st } = await this._fileStat(arg);
    this.reply(213, mlsxTime(st.mtime));
  }

  async cmd_MFMT(arg) {
    const m = /^(\d{14})\s+(.+)$/.exec(arg);
    if (!m) return this.reply(501, L('Syntaxe : MFMT AAAAMMJJHHMMSS chemin', 'Syntax: MFMT YYYYMMDDHHMMSS path'));
    const v = this.vfs.abs(this.cwd, m[2]);
    const r = await this.vfs.resolve(v, 'write');
    const s = m[1];
    const d = new Date(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12), +s.slice(12, 14)));
    await fs.promises.utimes(r.local, d, d);
    this.reply(213, `Modify=${s}; ${m[2]}`);
  }

  cmd_REST(arg) {
    const n = Number(arg.trim());
    if (!Number.isInteger(n) || n < 0) return this.reply(501, L('Position invalide.', 'Invalid position.'));
    this.rest = n;
    this.reply(350, L(`Reprise à ${n}.`, `Restarting at ${n}.`));
  }

  // ---------- Transferts ----------

  async cmd_RETR(arg) {
    const v = this.vfs.abs(this.cwd, arg);
    const r = await this.vfs.resolve(v, 'read');
    const st = await fs.promises.stat(r.local);
    if (st.isDirectory()) throw new FtpError(550, L('Est un dossier.', 'Is a directory.'));
    const offset = Math.min(this.rest, st.size);
    this.rest = 0;
    const lim = this.limits.dailyDownloadMB * MB;
    const used = this.audit.getUsage(this.username).down;
    if (lim && used >= lim) {
      this.log('limit', { path: v, message: L('volume de téléchargement journalier atteint', 'daily download volume reached') });
      throw new FtpError(451, L('Volume de téléchargement journalier atteint.', 'Daily download volume reached.'));
    }
    await this._transfer('down', v, async (sock, t) => {
      const rs = fs.createReadStream(r.local, { start: offset, highWaterMark: IO_BUF });
      const th = this._throttle(t, 'down', () => {
        if (lim && this.audit.getUsage(this.username).down > lim) throw new FtpError(451, L('Volume de téléchargement journalier atteint.', 'Daily download volume reached.'));
      });
      await pipeline(rs, th, sock);
    }, { size: st.size - offset, note: offset ? L(`reprise à ${offset}`, `resumed at ${offset}`) : undefined });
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
      if (st.isDirectory()) throw new FtpError(550, L('Est un dossier.', 'Is a directory.'));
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
      this.log('limit', { path: v, message: L('quota disque atteint', 'disk quota reached') });
      throw new FtpError(552, L('Quota disque atteint.', 'Disk quota reached.'));
    }
    const lim = this.limits.dailyUploadMB * MB;
    const used = this.audit.getUsage(this.username).up;
    if (lim && used >= lim) {
      this.log('limit', { path: v, message: L("volume d'envoi journalier atteint", 'daily upload volume reached') });
      throw new FtpError(451, L("Volume d'envoi journalier atteint.", 'Daily upload volume reached.'));
    }
    // Taille conservée du fichier existant (non comptée dans le delta de quota)
    const kept = append ? oldSize : offset > 0 ? Math.min(offset, oldSize) : 0;
    let quotaHit = false;
    await this._transfer('up', v, async (sock, t) => {
      const mode = append ? { flags: 'a' } : offset > 0 ? { flags: 'r+', start: offset } : { flags: 'w' };
      const ws = fs.createWriteStream(r.local, { ...mode, highWaterMark: IO_BUF });
      const th = this._throttle(t, 'up', (b) => {
        if (quota && diskUsed - oldSize + kept + b > quota) { quotaHit = true; throw new FtpError(552, L('Quota disque dépassé, transfert interrompu.', 'Disk quota exceeded, transfer aborted.')); }
        if (lim && this.audit.getUsage(this.username).up > lim) throw new FtpError(451, L("Volume d'envoi journalier atteint.", 'Daily upload volume reached.'));
      });
      await pipeline(sock, th, ws);
    }, {
      note: append ? L('ajout', 'append') : offset ? L(`reprise à ${offset}`, `resumed at ${offset}`) : existed ? L('écrasement', 'overwrite') : undefined,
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
    if (st.isDirectory()) throw new FtpError(550, L('Est un dossier, utilisez RMD.', 'Is a directory, use RMD.'));
    await fs.promises.unlink(r.local);
    this.server.adjustDisk(this, -st.size);
    this.log('delete', { path: v, bytes: st.size });
    this.reply(250, L('Fichier supprimé.', 'File deleted.'));
  }

  async cmd_RMD(arg) {
    const v = this.vfs.abs(this.cwd, arg);
    if (this.vfs.isVirtualDir(v)) throw new FtpError(550, L('Dossier virtuel, suppression impossible.', 'Virtual directory, cannot delete.'));
    const r = await this.vfs.resolve(v, 'delete');
    if (r.isRoot) throw new FtpError(550, L("Impossible de supprimer la racine d'un montage.", 'Cannot delete the root of a mount.'));
    await fs.promises.rmdir(r.local);
    this.log('rmdir', { path: v });
    this.reply(250, L('Dossier supprimé.', 'Directory deleted.'));
  }

  cmd_XRMD(arg) { return this.cmd_RMD(arg); }

  async cmd_MKD(arg) {
    const v = this.vfs.abs(this.cwd, arg);
    if (this.vfs.isVirtualDir(v)) throw new FtpError(550, L('Existe déjà.', 'Already exists.'));
    const r = await this.vfs.resolve(v, 'mkdir');
    await fs.promises.mkdir(r.local);
    this.log('mkdir', { path: v });
    this.reply(257, L(`${this._q(v)} créé.`, `${this._q(v)} created.`));
  }

  cmd_XMKD(arg) { return this.cmd_MKD(arg); }

  async cmd_RNFR(arg) {
    const v = this.vfs.abs(this.cwd, arg);
    if (this.vfs.isVirtualDir(v)) throw new FtpError(550, L('Dossier virtuel, renommage impossible.', 'Virtual directory, cannot rename.'));
    const r = await this.vfs.resolve(v, 'rename');
    if (r.isRoot) throw new FtpError(550, L("Impossible de renommer la racine d'un montage.", 'Cannot rename the root of a mount.'));
    await fs.promises.stat(r.local);
    this.renameFrom = { v, r };
    this.reply(350, L('Prêt pour RNTO.', 'Ready for RNTO.'));
  }

  async cmd_RNTO(arg) {
    const from = this.renameFrom;
    this.renameFrom = null;
    if (!from) return this.reply(503, L('Envoyez RNFR avant RNTO.', 'Send RNFR before RNTO.'));
    const v = this.vfs.abs(this.cwd, arg);
    const r = await this.vfs.resolve(v, 'rename');
    if (r.mount !== from.r.mount) throw new FtpError(553, L('Renommage entre deux dossiers montés différents impossible.', 'Cannot rename across different mounts.'));
    const exists = await fs.promises.stat(r.local).then(() => true, () => false);
    if (exists && r.local.toLowerCase() !== from.r.local.toLowerCase()) throw new FtpError(553, L('La cible existe déjà.', 'Target already exists.'));
    await fs.promises.rename(from.r.local, r.local);
    this.log('rename', { path: from.v, target: v });
    this.reply(250, L('Renommage effectué.', 'Rename successful.'));
  }

  cmd_SITE() { this.reply(502, L('Commandes SITE non supportées.', 'SITE commands not supported.')); }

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

  kick(reason = L("Déconnecté par l'administrateur.", 'Disconnected by the administrator.')) {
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
    this.log('disconnect', { durationMs: Date.now() - this.connectedAt, message: L(`↑ ${this.totalUp} o, ↓ ${this.totalDown} o`, `↑ ${this.totalUp} B, ↓ ${this.totalDown} B`) });
    this.server._removeSession(this);
  }
}

module.exports = { FtpSession, withinHours };
