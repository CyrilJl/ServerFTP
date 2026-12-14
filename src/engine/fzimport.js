'use strict';
// Import depuis FileZilla Server 1.x (users.xml / groups.xml).
// Format établi d'après le code source de FileZilla Server :
//  - <mount_point tvfs_path native_path access recursive flags/>
//      access : 0 lecture seule, 1 lecture/écriture, 2 désactivé
//      recursive : 0 droits sur le dossier seul, 1 récursifs, 2 récursifs + modification de l'arborescence
//      flags : bit 1 = création automatique du dossier
//  - <password index="N"> : 0 aucun, 1 PBKDF2-HMAC-SHA256 (hash, salt, iterations), 2 MD5 (hash), 3 SHA512(mdp||sel) (hash, salt)
//      valeurs binaires en base64
//  - <rate_limits inbound outbound session_inbound session_outbound/> : "unlimited" ou nombre
//      (unité supposée octets/s — non confirmée dans le code)
//  - native_path : %u = nom d'utilisateur, %% = %, %<home> = dossier du compte Windows (non géré)
const fs = require('fs');
const path = require('path');
const { XMLParser } = require('fast-xml-parser');
const { normalizeVirtualPath } = require('./store');
const { isValidRule } = require('./security');
const { L } = require('../i18n');

const ARRAYS = new Set(['user', 'group', 'mount_point']);
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  parseAttributeValue: false,
  parseTagValue: false,
  trimValues: true,
  isArray: (name) => ARRAYS.has(name),
});

// Emplacement connu sous Windows seulement ; ailleurs, l'utilisateur choisit le dossier.
function defaultDir() {
  if (process.platform !== 'win32') return '';
  return path.join(process.env.ProgramData || 'C:\\ProgramData', 'filezilla-server');
}

function detect() {
  const dir = defaultDir();
  if (!dir) return { dir, exists: false, readable: false };
  const file = path.join(dir, 'users.xml');
  let readable = false;
  let exists = false;
  try { fs.readFileSync(file); readable = true; exists = true; } catch (e) { exists = e.code !== 'ENOENT'; }
  return { dir, exists, readable };
}

function readXml(file) {
  if (!fs.existsSync(file)) return null;
  return parser.parse(fs.readFileSync(file, 'utf8'));
}

// Trouve la liste <tag> quel que soit l'élément racine.
function findList(doc, tag) {
  if (!doc || typeof doc !== 'object') return [];
  if (Array.isArray(doc[tag])) return doc[tag];
  for (const v of Object.values(doc)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && Array.isArray(v[tag])) return v[tag];
  }
  return [];
}

const text = (v) => (v === undefined || v === null ? '' : typeof v === 'object' ? String(v['#text'] ?? '') : String(v));
const bool = (v, def = true) => (v === undefined ? def : /^(1|true|yes)$/i.test(String(v)));

function expand(p, username) {
  return String(p).replace(/%(u|%)/g, (_m, c) => (c === 'u' ? username : '%'));
}

function convertMounts(list, username, warn) {
  const out = [];
  for (const m of list || []) {
    const tvfs = m['@tvfs_path'];
    // FileZilla Server ≥ 1.8 laisse native_path vide et range le chemin dans new_native_path
    let native = m['@native_path'] || m['@new_native_path'] || '';
    const access = Number(m['@access'] ?? 1);
    const recursive = Number(m['@recursive'] ?? 2);
    if (access === 2) { warn(L(`montage ${tvfs} désactivé dans FileZilla : ignoré`, `mount ${tvfs} disabled in FileZilla: skipped`)); continue; }
    if (/%<home>/i.test(native)) { warn(L(`montage ${tvfs} : %<home> (dossier du compte Windows) non géré, ignoré`, `mount ${tvfs}: %<home> (Windows account folder) not supported, skipped`)); continue; }
    if (username === null && /%u/.test(native + tvfs)) continue; // traité au niveau des membres
    native = expand(native, username);
    if (!native || !path.isAbsolute(native)) { warn(L(`montage ${tvfs} : chemin local absent ou relatif ("${native}"), ignoré`, `mount ${tvfs}: local path missing or relative ("${native}"), skipped`)); continue; }
    const rw = access === 1;
    const perms = {
      list: true,
      read: true,
      write: rw,
      delete: rw,
      rename: rw && recursive >= 1,
      mkdir: rw && recursive === 2,
    };
    if (rw && recursive === 0) warn(L(`montage ${tvfs} : droits FileZilla non récursifs, appliqués à tout le dossier`, `mount ${tvfs}: non-recursive FileZilla permissions, applied to the whole folder`));
    if (rw && recursive === 1) warn(L(`montage ${tvfs} : création de sous-dossiers interdite (FileZilla : arborescence non modifiable)`, `mount ${tvfs}: subfolder creation forbidden (FileZilla: structure not modifiable)`));
    out.push({ virtualPath: normalizeVirtualPath(expand(tvfs, username)), localPath: path.normalize(native), perms, autocreate: (Number(m['@flags']) & 1) === 1 });
  }
  return out;
}

function convertRates(r, warn, sessionLimit) {
  const lim = {};
  const n = Number(text(sessionLimit));
  if (n > 0) lim.maxSessions = n;
  if (!r) return lim;
  const kb = (v) => (v === undefined || v === 'unlimited' || !Number(v) ? null : Math.max(1, Math.round(Number(v) / 1024)));
  const down = kb(r['@outbound']);
  const up = kb(r['@inbound']);
  if (down) lim.downKBps = down;
  if (up) lim.upKBps = up;
  if (kb(r['@session_inbound']) || kb(r['@session_outbound'])) warn(L('limites de débit par session non reprises (limite par compte appliquée)', 'per-session rate limits not imported (per-account limit applied)'));
  return lim;
}

function convertIps(v, warn, label) {
  const tokens = text(v).split(/[\s,;]+/).filter(Boolean);
  const ok = [];
  for (const t of tokens) {
    if (isValidRule(t)) ok.push(t);
    else warn(L(`${label} : plage "${t}" non reprise (format non géré)`, `${label}: range "${t}" not imported (unsupported format)`));
  }
  return ok;
}

function convertPassword(entry) {
  if (entry.impersonation !== undefined) return { kind: 'compte Windows', hash: '' };
  const p = entry.password;
  if (!p) return { kind: 'aucun', hash: '' };
  const idx = Number(p['@index'] ?? 0);
  const b = (k) => text(p[k]);
  if (idx === 1 && b('hash') && b('salt')) return { kind: 'PBKDF2-SHA256', hash: `fzpbkdf2$${Number(b('iterations')) || 100000}$${b('salt')}$${b('hash')}` };
  if (idx === 2 && b('hash')) return { kind: 'MD5', hash: `fzmd5$${b('hash')}` };
  if (idx === 3 && b('hash') && b('salt')) return { kind: 'SHA512', hash: `fzsha512$${b('salt')}$${b('hash')}` };
  return { kind: 'aucun', hash: '' };
}

function parse(dir) {
  const usersDoc = readXml(path.join(dir, 'users.xml'));
  if (!usersDoc) throw new Error(L(`users.xml introuvable dans ${dir}`, `users.xml not found in ${dir}`));
  const groupsDoc = readXml(path.join(dir, 'groups.xml'));
  const rawGroups = findList(groupsDoc, 'group');
  const rawUsers = findList(usersDoc, 'user').filter((u) => !String(u['@name'] || '').startsWith('<'));

  const groups = rawGroups.map((g) => {
    const warnings = [];
    const warn = (m) => warnings.push(m);
    const g2 = {
      name: String(g['@name']),
      description: text(g.description),
      mounts: convertMounts(g.mount_point, null, warn),
      limits: convertRates(g.rate_limits, warn, g.session_count_limit),
      perUserMounts: (g.mount_point || []).filter((m) => /%u/.test((m['@native_path'] || m['@new_native_path'] || '') + (m['@tvfs_path'] || ''))),
      warnings,
    };
    if (convertIps(g.allowed_ips, () => {}, '').length || text(g.disallowed_ips)) warn(L('filtres IP de groupe non repris (à définir par utilisateur ou globalement)', 'group IP filters not imported (set them per user or globally)'));
    if (g2.perUserMounts.length) warn(L(`${g2.perUserMounts.length} dossier(s) avec %u : copiés dans chaque membre`, `${g2.perUserMounts.length} folder(s) with %u: copied into each member`));
    return g2;
  });

  const users = rawUsers.map((u) => {
    const warnings = [];
    const warn = (m) => warnings.push(m);
    const name = String(u['@name']);
    const memberOf = (Array.isArray(u.group) ? u.group : u.group !== undefined ? [u.group] : []).map(text);
    const mounts = convertMounts(u.mount_point, name, warn);
    // Montages %u hérités des groupes → propres à l'utilisateur
    for (const gname of memberOf) {
      const g = groups.find((x) => x.name === gname);
      if (g) for (const m of convertMounts(g.perUserMounts, name, warn)) if (!mounts.some((x) => x.virtualPath === m.virtualPath)) mounts.push(m);
    }
    const pw = convertPassword(u);
    if (pw.kind === 'compte Windows') warn(L('authentification par compte Windows : définir un mot de passe, compte importé désactivé', 'Windows account authentication: set a password, account imported disabled'));
    else if (pw.kind === 'aucun') warn(L('aucun mot de passe dans FileZilla : définir un mot de passe, compte importé désactivé', 'no password in FileZilla: set a password, account imported disabled'));
    if (text(u.disallowed_ips)) warn(L('adresses interdites propres au compte non reprises (utiliser la liste noire globale)', 'per-account denied addresses not imported (use the global deny list)'));
    if (!/^[\w.@-]{1,64}$/.test(name)) warn(L('nom incompatible (lettres, chiffres, . _ - @ uniquement) : ne sera pas importé', 'incompatible name (letters, digits, . _ - @ only): will not be imported'));
    return {
      name,
      enabled: bool(u['@enabled']) && !!pw.hash,
      description: text(u.description),
      groups: memberOf,
      mounts,
      limits: convertRates(u.rate_limits, warn, u.session_count_limit),
      allowedIps: convertIps(u.allowed_ips, warn, L('IP autorisées', 'Allowed IPs')),
      passwordKind: pw.kind,
      passwordHash: pw.hash,
      importable: /^[\w.@-]{1,64}$/.test(name),
      warnings,
    };
  });
  return { dir, users, groups, network: parseNetwork(dir) };
}

// Réglages réseau de settings.xml (structure relevée sur FileZilla Server 1.x installé) :
//   <ftp_server>
//     <listener enabled="…"><address/><port/><tls_mode/></listener>  (un par adresse)
//     <session><pasv><host_override/><port_range><min/><max/></port_range></pasv>…</session>
//   </ftp_server>
// Les autres sections (webclient, admin…) ont leurs propres ports : seule ftp_server est lue.
function findKey(o, key) {
  if (!o || typeof o !== 'object') return undefined;
  if (!Array.isArray(o) && o[key] !== undefined) return o[key];
  for (const v of Array.isArray(o) ? o : Object.values(o)) {
    const r = findKey(v, key);
    if (r !== undefined) return r;
  }
  return undefined;
}

function parseNetwork(dir) {
  const doc = readXml(path.join(dir, 'settings.xml'));
  if (!doc) return null;
  const ftpSrv = findKey(doc, 'ftp_server');
  if (!ftpSrv || typeof ftpSrv !== 'object') return null;
  const num = (v) => { const n = Number(text(v)); return Number.isInteger(n) && n > 0 && n <= 65535 ? n : null; };
  const out = {};
  const pasv = findKey(ftpSrv, 'pasv') || findKey(ftpSrv, 'passive_mode') || {};
  const range = pasv.port_range || {};
  const min = num(range.min);
  const max = num(range.max);
  if (min && max && min <= max) { out.pasvMin = min; out.pasvMax = max; }
  const host = text(pasv.host_override).trim();
  if (host) out.publicIp = host;
  const listeners = [].concat(ftpSrv.listener || []);
  const enabled = listeners.filter((l) => !/^(0|false)$/i.test(String(l['@enabled'] ?? 'true')));
  const port = (enabled.length ? enabled : listeners).map((l) => num(l.port)).find(Boolean);
  if (port) out.port = port;
  return Object.keys(out).length ? out : null;
}

// Applique les réglages réseau importés ; retourne les clés modifiées.
function applyNetwork(network, store) {
  if (!network) return [];
  const s = store.settings;
  const patch = {};
  for (const k of ['pasvMin', 'pasvMax', 'publicIp', 'port']) if (network[k] !== undefined && network[k] !== s[k]) patch[k] = network[k];
  if (patch.pasvMin !== undefined && patch.pasvMin < 1024) { delete patch.pasvMin; delete patch.pasvMax; }
  if (Object.keys(patch).length) store.updateSettings(patch);
  return Object.keys(patch);
}

// Aperçu sans empreintes de mots de passe (envoyé à l'interface)
function preview(dir, store) {
  const r = parse(dir || defaultDir());
  const missing = new Set();
  for (const x of [...r.users, ...r.groups]) for (const m of x.mounts) if (!fs.existsSync(m.localPath) && !m.autocreate) missing.add(m.localPath);
  return {
    dir: r.dir,
    network: r.network,
    currentNetwork: { port: store.settings.port, pasvMin: store.settings.pasvMin, pasvMax: store.settings.pasvMax, publicIp: store.settings.publicIp },
    users: r.users.map(({ passwordHash, ...u }) => ({ ...u, exists: !!store.findUserByName(u.name) })),
    groups: r.groups.map(({ perUserMounts, ...g }) => ({ ...g, exists: store.data.groups.some((x) => x.name.toLowerCase() === g.name.toLowerCase()) })),
    missingFolders: [...missing],
  };
}

// options : { overwrite: bool, users: [noms] (défaut : tous), network: bool (réglages réseau) }
function apply(dir, store, options = {}) {
  const r = parse(dir || defaultDir());
  const pick = options.users ? new Set(options.users) : null;
  const users = r.users.filter((u) => u.importable && (!pick || pick.has(u.name)));
  const neededGroups = new Set(users.flatMap((u) => u.groups));
  const groupIds = new Map();
  let groupsCount = 0;
  for (const g of r.groups) {
    if (!neededGroups.has(g.name) && pick) continue;
    const existing = store.data.groups.find((x) => x.name.toLowerCase() === g.name.toLowerCase());
    if (existing && !options.overwrite) { groupIds.set(g.name, existing.id); continue; }
    const saved = store.saveGroup({ id: existing && existing.id, name: g.name, description: g.description, mounts: g.mounts, limits: g.limits });
    groupIds.set(g.name, saved.id);
    groupsCount++;
  }
  let usersCount = 0;
  const skipped = [];
  for (const u of users) {
    if (store.findUserByName(u.name) && !options.overwrite) { skipped.push(u.name); continue; }
    store.importUser({
      name: u.name,
      enabled: u.enabled,
      description: u.description || L('Importé de FileZilla Server', 'Imported from FileZilla Server'),
      groups: u.groups.map((n) => groupIds.get(n)).filter(Boolean),
      mounts: u.mounts,
      limits: u.limits,
      allowedIps: u.allowedIps,
      passwordHash: u.passwordHash,
    });
    usersCount++;
  }
  // Dossiers marqués "création automatique" dans FileZilla
  for (const x of [...r.users, ...r.groups]) {
    for (const m of x.mounts) if (m.autocreate) { try { fs.mkdirSync(m.localPath, { recursive: true }); } catch { /* ignoré */ } }
  }
  store.save();
  const networkChanged = options.network ? applyNetwork(r.network, store) : [];
  return { users: usersCount, groups: groupsCount, skipped, networkChanged };
}

module.exports = { detect, parse, parseNetwork, preview, apply, defaultDir };
