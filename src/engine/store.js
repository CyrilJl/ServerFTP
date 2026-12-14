'use strict';
// Persistance de la configuration (paramètres, sécurité, groupes, utilisateurs) dans data/config.json.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { promisify } = require('util');
const { EventEmitter } = require('events');
const { L, setLang, normLang, defaultLang } = require('../i18n');

const scryptAsync = promisify(crypto.scrypt);
const pbkdf2Async = promisify(crypto.pbkdf2);

const PERM_KEYS = ['list', 'read', 'write', 'delete', 'rename', 'mkdir'];

// Limites : null = hérite du groupe, 0 = illimité, >0 = valeur.
const EMPTY_LIMITS = {
  maxSessions: null,
  quotaMB: null,
  dailyDownloadMB: null,
  dailyUploadMB: null,
  downKBps: null,
  upKBps: null,
};

const DEFAULT_CONFIG = {
  settings: {
    host: '0.0.0.0',
    port: 21,
    pasvMin: 50000,
    pasvMax: 50100,
    publicIp: '',
    lang: '', // fr | en ; vide = langue du système
    banner: '',
    tlsMode: 'allow', // off | allow | require
    certFile: '',
    keyFile: '',
    idleTimeoutSec: 600,
    maxSessions: 100,
    allowActiveMode: false,
    autostart: true,
    minimizeToTray: true,
    logRetentionDays: 90,
    adminPort: 14021, // API d'administration locale du service (127.0.0.1 uniquement)
  },
  security: {
    allowList: [], // CIDR/IP : si non vide, seules ces adresses peuvent se connecter
    denyList: [],
    bruteforce: { enabled: true, maxFailures: 5, windowMin: 10, banMin: 60 },
  },
  groups: [],
  users: [],
};

function clone(o) { return JSON.parse(JSON.stringify(o)); }

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$${salt.toString('base64')}$${hash.toString('base64')}`;
}

// Formats acceptés : scrypt (natif) et empreintes importées de FileZilla Server
// (fzpbkdf2 = PBKDF2-HMAC-SHA256, fzsha512 = SHA512(mdp || sel), fzmd5 = MD5(mdp)).
// Asynchrone : scrypt/PBKDF2 prennent ~40 ms et bloqueraient tous les transferts en cours.
async function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  const pw = Buffer.from(String(password), 'utf8');
  const eq = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);
  switch (parts[0]) {
    case 'scrypt': {
      const [, n, saltB64, hashB64] = parts;
      const expected = Buffer.from(hashB64, 'base64');
      return eq(expected, await scryptAsync(pw, Buffer.from(saltB64, 'base64'), expected.length, { N: Number(n), r: 8, p: 1 }));
    }
    case 'fzpbkdf2': {
      const [, iter, saltB64, hashB64] = parts;
      if (!(Number(iter) >= 100000)) return false; // même règle que FileZilla Server
      const expected = Buffer.from(hashB64, 'base64');
      return eq(expected, await pbkdf2Async(pw, Buffer.from(saltB64, 'base64'), Number(iter), expected.length, 'sha256'));
    }
    case 'fzsha512': {
      const [, saltB64, hashB64] = parts;
      return eq(Buffer.from(hashB64, 'base64'), crypto.createHash('sha512').update(pw).update(Buffer.from(saltB64, 'base64')).digest());
    }
    case 'fzmd5':
      return eq(Buffer.from(parts[1], 'base64'), crypto.createHash('md5').update(pw).digest());
    default:
      return false;
  }
}

const needsRehash = (stored) => !String(stored || '').startsWith('scrypt$');

function normalizeVirtualPath(p) {
  let v = String(p || '/').replace(/\\/g, '/').trim();
  if (!v.startsWith('/')) v = '/' + v;
  v = path.posix.normalize(v);
  if (v.length > 1 && v.endsWith('/')) v = v.slice(0, -1);
  return v;
}

function normalizeMount(m) {
  const perms = {};
  for (const k of PERM_KEYS) perms[k] = !!(m.perms && m.perms[k]);
  return { virtualPath: normalizeVirtualPath(m.virtualPath), localPath: String(m.localPath || '').trim(), perms };
}

function normalizeLimits(l) {
  const out = clone(EMPTY_LIMITS);
  for (const k of Object.keys(out)) {
    const v = l ? l[k] : null;
    out[k] = v === null || v === undefined || v === '' ? null : Math.max(0, Number(v) || 0);
  }
  const h = (l && l.allowedHours) || {};
  out.allowedHours = {
    enabled: !!h.enabled,
    days: Array.isArray(h.days) ? h.days.map(Number).filter((d) => d >= 0 && d <= 6) : [1, 2, 3, 4, 5],
    start: /^\d\d:\d\d$/.test(h.start) ? h.start : '08:00',
    end: /^\d\d:\d\d$/.test(h.end) ? h.end : '20:00',
  };
  return out;
}

class Store extends EventEmitter {
  constructor(dataDir) {
    super();
    this.dataDir = dataDir;
    this.file = path.join(dataDir, 'config.json');
    fs.mkdirSync(dataDir, { recursive: true });
    this.load();
  }

  load() {
    let raw = {};
    if (fs.existsSync(this.file)) raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    const def = clone(DEFAULT_CONFIG);
    this.data = {
      settings: { ...def.settings, ...(raw.settings || {}) },
      security: {
        ...def.security,
        ...(raw.security || {}),
        bruteforce: { ...def.security.bruteforce, ...((raw.security || {}).bruteforce || {}) },
      },
      groups: (raw.groups || []).map((g) => this._normGroup(g)),
      // Comptes du test ftptest.net restés après un arrêt en plein test : supprimés au chargement
      users: (raw.users || []).filter((u) => !u.temporary).map((u) => this._normUser(u)),
    };
    const leftovers = (raw.users || []).length - this.data.users.length;
    const st = this.data.settings;
    st.lang = st.lang ? normLang(st.lang) : defaultLang();
    setLang(st.lang);
    if (!st.banner && !raw.settings) st.banner = L('ServerFTP prêt.', 'ServerFTP ready.');
    if (!fs.existsSync(this.file) || leftovers) this.save();
  }

  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
    this.emit('change');
  }

  _normGroup(g) {
    return {
      id: g.id || crypto.randomUUID(),
      name: String(g.name || 'groupe').trim(),
      description: String(g.description || ''),
      mounts: (g.mounts || []).map(normalizeMount),
      limits: normalizeLimits(g.limits),
    };
  }

  _normUser(u) {
    return {
      id: u.id || crypto.randomUUID(),
      name: String(u.name || '').trim(),
      passwordHash: u.passwordHash || '',
      enabled: u.enabled !== false,
      description: String(u.description || ''),
      groups: Array.isArray(u.groups) ? u.groups : [],
      mounts: (u.mounts || []).map(normalizeMount),
      limits: normalizeLimits(u.limits),
      allowedIps: Array.isArray(u.allowedIps) ? u.allowedIps.map(String).filter(Boolean) : [],
      createdAt: u.createdAt || new Date().toISOString(),
      ...(u.temporary ? { temporary: true } : {}),
    };
  }

  get settings() { return this.data.settings; }
  get security() { return this.data.security; }

  updateSettings(patch) {
    this.data.settings = { ...this.data.settings, ...patch };
    this.data.settings.lang = normLang(this.data.settings.lang);
    setLang(this.data.settings.lang);
    this.save();
    return this.data.settings;
  }

  updateSecurity(patch) {
    this.data.security = {
      ...this.data.security,
      ...patch,
      bruteforce: { ...this.data.security.bruteforce, ...(patch.bruteforce || {}) },
    };
    this.save();
    return this.data.security;
  }

  findUserByName(name) {
    const n = String(name || '').toLowerCase();
    return this.data.users.find((u) => u.name.toLowerCase() === n) || null;
  }

  // Vue publique (sans hash)
  publicUser(u) {
    const { passwordHash, ...rest } = u;
    return { ...rest, hasPassword: !!passwordHash };
  }

  listUsers() { return this.data.users.filter((u) => !u.temporary).map((u) => this.publicUser(u)); }
  listGroups() { return clone(this.data.groups); }

  saveUser(input) {
    const name = String(input.name || '').trim();
    if (!/^[\w.@-]{1,64}$/.test(name)) throw new Error(L("Nom d'utilisateur invalide (lettres, chiffres, . _ - @).", 'Invalid user name (letters, digits, . _ - @).'));
    const other = this.findUserByName(name);
    if (other && other.id !== input.id) throw new Error(L('Ce nom est déjà utilisé.', 'This name is already in use.'));
    const existing = input.id ? this.data.users.find((u) => u.id === input.id) : null;
    const user = this._normUser({ ...(existing || {}), ...input, passwordHash: existing ? existing.passwordHash : '' });
    if (input.password) user.passwordHash = hashPassword(input.password);
    if (!user.passwordHash) throw new Error(L('Mot de passe requis.', 'Password required.'));
    if (existing) Object.assign(existing, user); else this.data.users.push(user);
    this.save();
    return this.publicUser(user);
  }

  // Import : l'empreinte est reprise telle quelle (peut être vide → compte à compléter).
  importUser(input) {
    const existing = this.findUserByName(input.name);
    const user = this._normUser({ ...input, id: existing ? existing.id : undefined });
    user.passwordHash = input.passwordHash || '';
    if (existing) Object.assign(existing, user); else this.data.users.push(user);
    return user;
  }

  // Remplace une empreinte importée par une empreinte scrypt après une connexion réussie.
  upgradePassword(id, password) {
    const u = this.data.users.find((x) => x.id === id);
    if (!u) return;
    u.passwordHash = hashPassword(password);
    this.save();
  }

  deleteUser(id) {
    this.data.users = this.data.users.filter((u) => u.id !== id);
    this.save();
  }

  saveGroup(input) {
    const existing = input.id ? this.data.groups.find((g) => g.id === input.id) : null;
    const group = this._normGroup({ ...(existing || {}), ...input });
    if (!group.name) throw new Error(L('Nom de groupe requis.', 'Group name required.'));
    if (existing) Object.assign(existing, group); else this.data.groups.push(group);
    this.save();
    return group;
  }

  deleteGroup(id) {
    this.data.groups = this.data.groups.filter((g) => g.id !== id);
    for (const u of this.data.users) u.groups = u.groups.filter((gid) => gid !== id);
    this.save();
  }

  // Calcule montages et limites effectifs : groupes d'abord, l'utilisateur surcharge.
  effective(user) {
    const groups = user.groups.map((id) => this.data.groups.find((g) => g.id === id)).filter(Boolean);
    const mounts = new Map();
    for (const g of groups) for (const m of g.mounts) if (!mounts.has(m.virtualPath)) mounts.set(m.virtualPath, m);
    for (const m of user.mounts) mounts.set(m.virtualPath, m);
    const limits = {};
    for (const k of Object.keys(EMPTY_LIMITS)) {
      let v = user.limits[k];
      if (v === null) for (const g of groups) if (g.limits[k] !== null) { v = g.limits[k]; break; }
      limits[k] = v || 0; // 0 = illimité
    }
    let hours = user.limits.allowedHours;
    if (!hours.enabled) for (const g of groups) if (g.limits.allowedHours.enabled) { hours = g.limits.allowedHours; break; }
    limits.allowedHours = hours;
    return { mounts: [...mounts.values()], limits };
  }
}

module.exports = { Store, hashPassword, verifyPassword, needsRehash, normalizeVirtualPath, PERM_KEYS };
