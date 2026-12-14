'use strict';
/* global api, L, LANG, LOCALE */

// ============================================================ utilitaires
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function fmtBytes(n, dec = 1) {
  n = Number(n) || 0;
  const u = L(['o', 'Ko', 'Mo', 'Go', 'To'], ['B', 'KB', 'MB', 'GB', 'TB']);
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  const s = `${i === 0 ? n : n.toFixed(n >= 100 ? 0 : dec)} ${u[i]}`;
  return LANG === 'en' ? s : s.replace('.', ',');
}
const fmtRate = (n) => `${fmtBytes(n)}/s`;
function fmtDur(ms) {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${String(s % 60).padStart(2, '0')}`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ${String(m % 60).padStart(2, '0')}`;
  return `${Math.floor(h / 24)} ${L('j', 'd')} ${h % 24} h`;
}
const fmtTime = (ts) => new Date(ts).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const fmtDateTime = (ts) => new Date(ts).toLocaleString(LOCALE, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const isoDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const clone = (o) => JSON.parse(JSON.stringify(o));

const ICONS = {
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  sessions: '<path d="M2 12h3l3-8 4 16 3-8h7"/>',
  users: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0"/><path d="M16 4a4 4 0 0 1 0 8M22 21a7 7 0 0 0-4-6.3"/>',
  groups: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 10v10"/>',
  shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
  logs: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/>',
  play: '<path d="m7 4 13 8-13 8z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
  restart: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  kick: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3"/>',
  ban: '<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  unlock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/>',
  down: '<path d="M12 4v15M6 13l6 6 6-6"/>',
  up: '<path d="M12 20V5M6 11l6-6 6 6"/>',
  folder: '<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  login: '<path d="M10 17l5-5-5-5M15 12H3M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  alert: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17v.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  export: '<path d="M12 15V3M7 8l5-5 5 5M5 15v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  rename: '<path d="M4 7V5h16v2M12 5v14M9 19h6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  power: '<path d="M12 3v9M6.3 7a8 8 0 1 0 11.4 0"/>',
};
const icon = (n) => `<svg viewBox="0 0 24 24">${ICONS[n] || ''}</svg>`;

// Couleurs d'avatar : palette catégorielle (mode sombre)
const AVATAR = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
function avatar(name) {
  let h = 0;
  for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `<span class="avatar" style="background:${AVATAR[h % AVATAR.length]}">${esc(String(name).slice(0, 1).toUpperCase())}</span>`;
}

function toast(text, kind = 'ok') {
  const el = document.createElement('div');
  el.className = `toast ${kind === 'error' ? 'error' : ''}`;
  el.textContent = text;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), kind === 'error' ? 6000 : 3000);
}

async function call(channel, ...args) {
  try {
    return await api.call(channel, ...args);
  } catch (e) {
    toast(e.message, 'error');
    throw e;
  }
}

// ============================================================ plateforme
// Textes du service système selon l'OS (win32 | linux | darwin)
const PLATFORM = (window.api && window.api.platform) || 'win32';
const OS_NAME = { win32: 'Windows', linux: 'Linux', darwin: 'macOS' }[PLATFORM] || PLATFORM;
const SVC = {
  win32: {
    name: L('Service Windows', 'Windows service'),
    install: L('Installer comme service Windows', 'Install as a Windows service'),
    prompt: L("validez l'invite Windows (UAC) si elle apparaît.", 'accept the Windows (UAC) prompt if it appears.'),
    account: L('compte SYSTEM', 'SYSTEM account'),
    confirm: L(`<p>Le serveur sera arrêté quelques secondes, puis relancé par le service « ServerFTP » (démarrage automatique avec Windows, compte SYSTEM).</p>
        <p class="muted">Windows va demander une autorisation administrateur. Le compte SYSTEM doit pouvoir lire les dossiers partagés (c'est le cas des disques locaux, pas des lecteurs réseau mappés).</p>`, `<p>The server will stop for a few seconds, then be restarted by the "ServerFTP" service (automatic start with Windows, SYSTEM account).</p>
        <p class="muted">Windows will ask for administrator permission. The SYSTEM account must be able to read the shared folders (true for local disks, not for mapped network drives).</p>`),
    logs: L('Journaux du service', 'Service logs'),
  },
  linux: {
    name: L('Service systemd', 'systemd service'),
    install: L('Installer comme service systemd', 'Install as a systemd service'),
    prompt: L("saisissez le mot de passe administrateur s'il est demandé.", 'enter the administrator password if asked.'),
    account: L('votre compte', 'your account'),
    confirm: L(`<p>Le serveur sera arrêté quelques secondes, puis relancé par le service systemd « serverftp » (démarrage avec la machine, sous votre compte, ports &lt; 1024 autorisés).</p>
        <p class="muted">Le mot de passe administrateur sera demandé (pkexec). Démarrer et arrêter le service ne le redemande plus si polkit accepte la règle installée.</p>`, `<p>The server will stop for a few seconds, then be restarted by the "serverftp" systemd service (starts with the machine, under your account, ports &lt; 1024 allowed).</p>
        <p class="muted">The administrator password will be asked (pkexec). Starting and stopping the service will not ask again if polkit accepts the installed rule.</p>`),
    logs: L('Dossier de données (journaux : journalctl -u serverftp)', 'Data folder (logs: journalctl -u serverftp)'),
  },
  darwin: {
    name: L('Service launchd', 'launchd service'),
    install: L('Installer comme service launchd', 'Install as a launchd service'),
    prompt: L("saisissez le mot de passe administrateur s'il est demandé.", 'enter the administrator password if asked.'),
    account: L('votre compte', 'your account'),
    confirm: L(`<p>Le serveur sera arrêté quelques secondes, puis relancé par le service launchd « fr.serverftp.service » (démarrage avec la machine, sous votre compte).</p>
        <p class="muted">macOS va demander le mot de passe administrateur, ici et à chaque démarrage ou arrêt du service. Dossiers partagés dans Documents, Bureau, Téléchargements ou sur un disque externe : accordez l'« Accès complet au disque » à ServerFTP (Réglages Système → Confidentialité et sécurité).</p>`, `<p>The server will stop for a few seconds, then be restarted by the "fr.serverftp.service" launchd service (starts with the machine, under your account).</p>
        <p class="muted">macOS will ask for the administrator password, now and each time the service is started or stopped. Shared folders in Documents, Desktop, Downloads or on an external disk: grant "Full Disk Access" to ServerFTP (System Settings → Privacy &amp; Security).</p>`),
    logs: L('Journaux du service', 'Service logs'),
  },
}[PLATFORM] || {};

// ============================================================ état
const S = {
  state: null,
  page: 'dashboard',
  sessions: [],
  rate: [],
  stats: null,
  live: [],
  edit: null, // { kind, obj, tab, error }
  modal: null, // fonction de rendu de modale simple
  settingsDraft: null,
  securityDraft: null,
  logs: { filter: { from: isoDay(new Date(Date.now() - 6 * 86400000)), to: isoDay(), category: '', user: '', ip: '', text: '' }, rows: null, loading: false },
  diskUsage: {},
};

const PAGES = {
  dashboard: { title: L('Tableau de bord', 'Dashboard'), icon: 'dashboard' },
  sessions: { title: 'Sessions', icon: 'sessions' },
  users: { title: L('Utilisateurs', 'Users'), icon: 'users' },
  groups: { title: L('Groupes', 'Groups'), icon: 'groups' },
  security: { title: L('Sécurité', 'Security'), icon: 'shield' },
  logs: { title: L('Journal', 'Log'), icon: 'logs' },
  settings: { title: L('Paramètres', 'Settings'), icon: 'settings' },
};

// ============================================================ événements serveur
const EV = {
  connect: { i: 'login', c: '', t: (e) => L(`Connexion depuis ${e.ip}`, `Connection from ${e.ip}`) },
  login: { i: 'login', c: 'good', t: (e) => L(`${e.user} s'est connecté`, `${e.user} logged in`) + (e.message === 'TLS' ? ' (TLS)' : '') },
  login_failed: { i: 'lock', c: 'bad', t: (e) => L(`Échec d'identification : ${e.user || '?'}`, `Failed login: ${e.user || '?'}`) },
  login_denied: { i: 'lock', c: 'warn', t: (e) => L(`Connexion refusée : ${e.user || '?'}`, `Login refused: ${e.user || '?'}`) },
  disconnect: { i: 'kick', c: '', t: (e) => L(`${e.user || e.ip} déconnecté`, `${e.user || e.ip} disconnected`) },
  download: { i: 'down', c: 'down', t: (e) => L(`${e.user} a téléchargé ${e.path}`, `${e.user} downloaded ${e.path}`) },
  upload: { i: 'up', c: 'up', t: (e) => L(`${e.user} a envoyé ${e.path}`, `${e.user} uploaded ${e.path}`) },
  delete: { i: 'trash', c: 'warn', t: (e) => L(`${e.user} a supprimé ${e.path}`, `${e.user} deleted ${e.path}`) },
  rmdir: { i: 'trash', c: 'warn', t: (e) => L(`${e.user} a supprimé le dossier ${e.path}`, `${e.user} deleted folder ${e.path}`) },
  mkdir: { i: 'folder', c: '', t: (e) => L(`${e.user} a créé ${e.path}`, `${e.user} created ${e.path}`) },
  rename: { i: 'rename', c: '', t: (e) => L(`${e.user} a renommé ${e.path} → ${e.target}`, `${e.user} renamed ${e.path} → ${e.target}`) },
  ban: { i: 'ban', c: 'bad', t: (e) => L(`IP bannie : ${e.ip}`, `IP banned: ${e.ip}`) },
  unban: { i: 'shield', c: 'good', t: (e) => L(`IP débannie : ${e.ip}`, `IP unbanned: ${e.ip}`) },
  rejected: { i: 'ban', c: 'bad', t: (e) => L(`Connexion rejetée : ${e.ip}`, `Connection rejected: ${e.ip}`) },
  kick: { i: 'kick', c: 'warn', t: (e) => L(`Session fermée : ${e.user || e.ip}`, `Session closed: ${e.user || e.ip}`) },
  limit: { i: 'alert', c: 'warn', t: (e) => L(`Limite atteinte : ${e.user}`, `Limit reached: ${e.user}`) },
  security: { i: 'shield', c: 'bad', t: (e) => L(`Alerte sécurité : ${e.ip}`, `Security alert: ${e.ip}`) },
  error: { i: 'alert', c: 'bad', t: () => L('Erreur serveur', 'Server error') },
  server_start: { i: 'play', c: 'good', t: () => L('Serveur démarré', 'Server started') },
  server_stop: { i: 'stop', c: 'warn', t: () => L('Serveur arrêté', 'Server stopped') },
  ftptest: { i: 'shield', c: '', t: () => L('Test depuis Internet (ftptest.net)', 'Test from the internet (ftptest.net)') },
};
const EV_CATEGORIES = {
  '': { label: L('Tous les événements', 'All events'), types: null },
  transfers: { label: L('Transferts', 'Transfers'), types: 'upload,download' },
  connections: { label: L('Connexions', 'Connections'), types: 'connect,login,login_failed,login_denied,disconnect,kick' },
  files: { label: L('Opérations fichiers', 'File operations'), types: 'delete,rmdir,mkdir,rename' },
  security: { label: L('Sécurité', 'Security'), types: 'login_failed,login_denied,ban,unban,rejected,security,limit,kick' },
  server: { label: L('Serveur & erreurs', 'Server & errors'), types: 'server_start,server_stop,error,ftptest,import' },
};

function evDetail(e) {
  const parts = [];
  if (e.bytes !== undefined) parts.push(fmtBytes(e.bytes));
  if (e.durationMs !== undefined && (e.type === 'upload' || e.type === 'download')) parts.push(fmtDur(e.durationMs));
  if (e.ok === false) parts.push(L('échec', 'failed'));
  if (e.message && !['login'].includes(e.type)) parts.push(e.message);
  if (e.ip && !['connect', 'ban', 'unban', 'rejected'].includes(e.type)) parts.push(e.ip);
  return parts.join(' · ');
}

function eventRow(e) {
  const d = EV[e.type] || { i: 'info', c: '', t: () => e.type };
  return `<div class="event"><div class="ev-icon ${d.c}">${icon(d.i)}</div>
    <div class="ev-text"><div class="t1" title="${esc(d.t(e))}">${esc(d.t(e))}</div><div class="t2">${esc(evDetail(e))}</div></div>
    <div class="ev-time">${fmtTime(e.ts)}</div></div>`;
}

// ============================================================ navigation & coque
function renderNav() {
  const st = S.state && !S.state.offline ? S.state : null;
  const badges = {
    sessions: S.sessions.length || '',
    users: st ? st.users.length : '',
    security: st && st.bans.length ? st.bans.length : '',
  };
  $('#nav').innerHTML = Object.entries(PAGES).map(([k, p]) => `
    <button class="nav-item ${S.page === k ? 'active' : ''}" data-action="nav" data-page="${k}">
      ${icon(p.icon)}<span>${p.title}</span>${badges[k] !== undefined && badges[k] !== '' ? `<span class="nav-badge">${badges[k]}</span>` : ''}
    </button>`).join('');
  $('#page-title').textContent = PAGES[S.page].title;
}

function renderServerPill() {
  if (!S.state) return;
  const a = S.state.app || {};
  const where = a.mode === 'service' ? SVC.name : 'Application';
  if (S.state.offline) {
    $('#server-pill').innerHTML = `<div class="server-card"><div class="server-line"><span class="dot off"></span>${L('Service injoignable', 'Service unreachable')}</div>
      <div class="server-meta">${esc(SVC_LABEL[a.service && a.service.state] || '')}</div></div>`;
    return;
  }
  const s = S.state.status;
  $('#server-pill').innerHTML = `<div class="server-card">
    <div class="server-line"><span class="dot ${s.running ? 'on' : 'off'}"></span>${s.running ? L('Serveur en marche', 'Server running') : L('Serveur arrêté', 'Server stopped')}</div>
    <div class="server-meta">${where} · ${s.running ? `port ${s.port} · ${fmtDur(Date.now() - s.startedAt)}` : esc(s.lastError || L('aucune connexion acceptée', 'not accepting connections'))}</div>
    ${s.running
      ? `<button class="btn sm danger" style="width:100%;justify-content:center" data-action="server-stop">${icon('stop')}${L('Arrêter', 'Stop')}</button>`
      : `<button class="btn sm good" style="width:100%;justify-content:center" data-action="server-start">${icon('play')}${L('Démarrer', 'Start')}</button>`}
  </div>`;
}

const SVC_LABEL = L(
  { absent: 'non installé', stopped: 'arrêté', starting: 'démarrage…', stopping: 'arrêt…', running: 'en marche', unknown: 'état inconnu' },
  { absent: 'not installed', stopped: 'stopped', starting: 'starting…', stopping: 'stopping…', running: 'running', unknown: 'unknown state' },
);

function renderOffline() {
  const a = S.state.app;
  const st = a.service.state;
  return `<div class="page-head"><div><h1>${L('Service ServerFTP', 'ServerFTP service')}</h1><p>${L(`La console est connectée au service (${SVC.name}), qui ne répond pas.`, `The console is connected to the service (${SVC.name}), which does not respond.`)}</p></div></div>
  <div class="card" style="max-width:640px">
    <div class="server-line" style="font-size:15px;margin-bottom:8px"><span class="dot ${st === 'running' ? 'on' : 'off'}"></span>${L('Service :', 'Service:')} ${esc(SVC_LABEL[st] || st)}</div>
    <p class="muted">${a.busy ? esc(a.busy) : st === 'running' ? L("Le service tourne mais son API d'administration ne répond pas encore. Nouvelle tentative toutes les 2 secondes.", 'The service is running but its admin API does not respond yet. Retrying every 2 seconds.') : L('Démarrez le service pour reprendre le contrôle du serveur FTP.', 'Start the service to regain control of the FTP server.')}</p>
    <div class="btn-row" style="margin-top:14px">
      ${st !== 'running' ? `<button class="btn primary" data-action="service-start">${icon('play')}${L('Démarrer le service', 'Start the service')}</button>` : ''}
      <button class="btn danger" data-action="service-uninstall">${icon('trash')}${L('Désinstaller le service', 'Uninstall the service')}</button>
      <button class="btn ghost" data-action="open-data">${icon('folder')}${esc(SVC.logs)}</button>
    </div>
  </div>`;
}

function render() {
  renderNav();
  renderServerPill();
  if (S.state && S.state.offline) {
    $('#content').innerHTML = renderOffline();
    renderModal();
    return;
  }
  const fn = RENDER[S.page];
  $('#content').innerHTML = S.state ? fn() : '';
  AFTER[S.page]?.();
  renderModal();
}

function nav(page) {
  S.page = page;
  if (S.state && S.state.offline) { render(); return; }
  if (page === 'settings') S.settingsDraft = clone(S.state.settings);
  if (page === 'security') S.securityDraft = clone(S.state.security);
  render();
  if (page === 'dashboard' || page === 'users') loadStats();
  if (page === 'logs' && !S.logs.rows) runLogQuery();
  if (page === 'users') loadDisk();
  $('#content').scrollTop = 0;
}

// ============================================================ graphiques
function niceMax(v) {
  if (v <= 0) return 10 * 1024;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  // multiples dont le quart reste "rond" (4 intervalles sur l'axe)
  for (const m of [1, 2, 4, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}
function niceBytesMax(v) {
  // échelle en multiples "ronds" de Ko/Mo
  if (v <= 1024) return 1024; // axe minimal : 1 Ko(/s)
  const unit = v >= 1024 * 1024 * 1024 ? 1024 ** 3 : v >= 1024 * 1024 ? 1024 ** 2 : 1024;
  return niceMax(v / unit) * unit;
}

const SERIES = [
  { key: 'down', label: L('Sortant (téléchargements)', 'Outbound (downloads)'), short: L('Sortant', 'Outbound'), color: 'var(--series-down)' },
  { key: 'up', label: L('Entrant (envois)', 'Inbound (uploads)'), short: L('Entrant', 'Inbound'), color: 'var(--series-up)' },
];

function legend() {
  return `<div class="legend">${SERIES.map((s) => `<span><i class="swatch" style="background:${s.color}"></i>${s.label}</span>`).join('')}</div>`;
}

const LIVE_N = 300;
function drawLiveChart() {
  const box = $('#live-chart');
  if (!box) return;
  const W = box.clientWidth || 600;
  const H = 230;
  const PL = 62, R = 12, T = 10, B = 24;
  const pw = W - PL - R, ph = H - T - B;
  const data = S.rate.slice(-LIVE_N);
  const off = LIVE_N - data.length;
  const max = niceBytesMax(Math.max(1, ...data.map((d) => Math.max(d.up, d.down))));
  const x = (i) => PL + ((i + off) / (LIVE_N - 1)) * pw;
  const y = (v) => T + ph - (v / max) * ph;
  let g = '';
  for (let k = 0; k <= 4; k++) {
    const v = (max * k) / 4;
    g += `<line class="grid-line" x1="${PL}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>`;
    g += `<text class="axis-text" x="${PL - 8}" y="${y(v) + 4}" text-anchor="end">${fmtRate(v)}</text>`;
  }
  for (let m = 5; m >= 0; m--) {
    const xx = PL + ((LIVE_N - 1 - m * 60) / (LIVE_N - 1)) * pw;
    g += `<text class="axis-text" x="${xx}" y="${H - 6}" text-anchor="${m === 0 ? 'end' : m === 5 ? 'start' : 'middle'}">${m === 0 ? L('maintenant', 'now') : `-${m} min`}</text>`;
  }
  let lines = '';
  if (data.length > 1) {
    for (const s of SERIES) {
      const pts = data.map((d, i) => `${x(i).toFixed(1)},${y(d[s.key]).toFixed(1)}`);
      lines += `<path d="M${pts.join('L')}L${x(data.length - 1)},${y(0)}L${x(0)},${y(0)}Z" fill="${s.color}" opacity=".07"/>`;
      lines += `<path d="M${pts.join('L')}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    }
  }
  let hover = '';
  let tip = '';
  const hi = S.liveHover;
  if (hi !== undefined && hi !== null && data[hi - off]) {
    const d = data[hi - off];
    const hx = PL + (hi / (LIVE_N - 1)) * pw;
    hover = `<line class="crosshair" x1="${hx}" x2="${hx}" y1="${T}" y2="${T + ph}"/>` +
      SERIES.map((s) => `<circle cx="${hx}" cy="${y(d[s.key])}" r="4.5" fill="${s.color}" stroke="var(--panel)" stroke-width="2"/>`).join('');
    const left = hx + 170 > W ? hx - 178 : hx + 12;
    tip = `<div class="tooltip" style="left:${left}px;top:${T + 8}px"><div class="tt-title">${fmtTime(d.t)}</div>
      ${SERIES.map((s) => `<div class="tt-row"><i class="swatch" style="background:${s.color}"></i>${s.short}<b>${fmtRate(d[s.key])}</b></div>`).join('')}</div>`;
  }
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}">${g}${lines}${hover}
    <rect x="${PL}" y="${T}" width="${pw}" height="${ph}" fill="transparent" data-hit="live"/></svg>${tip}`;
  const hit = box.querySelector('[data-hit]');
  hit.onmousemove = (ev) => {
    const r = hit.getBoundingClientRect();
    const i = Math.round(((ev.clientX - r.left) / r.width) * (LIVE_N - 1));
    S.liveHover = Math.max(off, Math.min(LIVE_N - 1, i));
    drawLiveChart();
  };
  hit.onmouseleave = () => { S.liveHover = null; drawLiveChart(); };
}

function topRoundedRect(x, y, w, h, r) {
  if (h <= 0) return '';
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

function drawDailyChart() {
  const box = $('#daily-chart');
  if (!box || !S.stats) return;
  const W = box.clientWidth || 600;
  const H = 220;
  const PL = 56, R = 8, T = 10, B = 24;
  const pw = W - PL - R, ph = H - T - B;
  const data = S.stats.daily;
  const max = niceBytesMax(Math.max(1, ...data.map((d) => Math.max(d.up, d.down))));
  const y = (v) => T + ph - (v / max) * ph;
  const gw = pw / data.length;
  const bw = Math.max(2, Math.min(14, (gw - 6) / 2 - 1));
  let g = '';
  for (let k = 0; k <= 4; k++) {
    const v = (max * k) / 4;
    g += `<line class="grid-line" x1="${PL}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>`;
    g += `<text class="axis-text" x="${PL - 8}" y="${y(v) + 4}" text-anchor="end">${fmtBytes(v, 0)}</text>`;
  }
  let bars = '';
  data.forEach((d, i) => {
    const cx = PL + gw * i + gw / 2;
    bars += `<path d="${topRoundedRect(cx - bw - 1, y(d.down), bw, ph + T - y(d.down), 3)}" fill="var(--series-down)"/>`;
    bars += `<path d="${topRoundedRect(cx + 1, y(d.up), bw, ph + T - y(d.up), 3)}" fill="var(--series-up)"/>`;
    if (i % 5 === 4 || i === data.length - 1) {
      g += `<text class="axis-text" x="${cx}" y="${H - 6}" text-anchor="middle">${d.day.slice(8)}/${d.day.slice(5, 7)}</text>`;
    }
    if (S.dailyHover === i) bars = `<rect x="${PL + gw * i}" y="${T}" width="${gw}" height="${ph}" fill="var(--chart-hover)"/>` + bars;
  });
  let tip = '';
  const d = data[S.dailyHover];
  if (d) {
    const cx = PL + gw * S.dailyHover + gw / 2;
    const left = cx + 180 > W ? cx - 190 : cx + 14;
    tip = `<div class="tooltip" style="left:${left}px;top:${T + 8}px"><div class="tt-title">${new Date(d.day + 'T12:00').toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' })}</div>
      ${SERIES.map((s) => `<div class="tt-row"><i class="swatch" style="background:${s.color}"></i>${s.short}<b>${fmtBytes(d[s.key])}</b></div>`).join('')}
      <div class="tt-row muted">${L('Fichiers transférés', 'Files transferred')}<b>${d.files}</b></div></div>`;
  }
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}">${g}${bars}
    <rect x="${PL}" y="${T}" width="${pw}" height="${ph}" fill="transparent" data-hit="daily"/></svg>${tip}`;
  const hit = box.querySelector('[data-hit]');
  hit.onmousemove = (ev) => {
    const r = hit.getBoundingClientRect();
    const i = Math.floor(((ev.clientX - r.left) / r.width) * data.length);
    if (i !== S.dailyHover) { S.dailyHover = i; drawDailyChart(); }
  };
  hit.onmouseleave = () => { S.dailyHover = null; drawDailyChart(); };
}

// ============================================================ pages
const RENDER = {};
const AFTER = {};

function dashTiles() {
  const st = S.state.status;
  const last = S.rate.slice(-3);
  const avg = (k) => (last.length ? last.reduce((a, d) => a + d[k], 0) / last.length : 0);
  const today = S.stats ? S.stats.daily[S.stats.daily.length - 1] : { up: 0, down: 0, files: 0 };
  const authed = S.sessions.filter((s) => s.user).length;
  const transfers = S.sessions.filter((s) => s.transfer).length;
  return `
    <div class="card tile"><div class="tile-label"><span class="dot ${st.running ? 'on' : 'off'}"></span>${L('Serveur', 'Server')}</div>
      <div class="tile-value">${st.running ? L('En marche', 'Running') : L('Arrêté', 'Stopped')}</div>
      <div class="tile-foot">${st.running ? `${esc(st.host)}:${st.port} · TLS ${S.state.settings.tlsMode === 'off' ? L('désactivé', 'disabled') : S.state.settings.tlsMode === 'require' ? L('obligatoire', 'required') : L('optionnel', 'optional')}` : esc(st.lastError || '—')}</div></div>
    <div class="card tile"><div class="tile-label">${L('Sessions actives', 'Active sessions')}</div>
      <div class="tile-value">${S.sessions.length}</div>
      <div class="tile-foot">${L(`${authed} identifiée(s) · ${transfers} transfert(s)`, `${authed} logged in · ${transfers} transfer(s)`)}</div></div>
    <div class="card tile"><div class="tile-label"><i class="swatch" style="background:var(--series-down)"></i>${L('Débit sortant', 'Outbound rate')}</div>
      <div class="tile-value">${fmtRate(avg('down')).replace(/ (\S+)$/, '<small>$1</small>')}</div>
      <div class="tile-foot">${L("Aujourd'hui :", 'Today:')} ${fmtBytes(today.down)}</div></div>
    <div class="card tile"><div class="tile-label"><i class="swatch" style="background:var(--series-up)"></i>${L('Débit entrant', 'Inbound rate')}</div>
      <div class="tile-value">${fmtRate(avg('up')).replace(/ (\S+)$/, '<small>$1</small>')}</div>
      <div class="tile-foot">${L("Aujourd'hui :", 'Today:')} ${fmtBytes(today.up)}</div></div>
    <div class="card tile"><div class="tile-label">${L('Fichiers transférés', 'Files transferred')}</div>
      <div class="tile-value">${today.files}</div>
      <div class="tile-foot">${L("aujourd'hui", 'today')}</div></div>
    <div class="card tile"><div class="tile-label">${L('IP bannies', 'Banned IPs')}</div>
      <div class="tile-value">${S.state.bans.length}</div>
      <div class="tile-foot">${S.state.security.bruteforce.enabled ? L(`auto après ${S.state.security.bruteforce.maxFailures} échecs`, `auto after ${S.state.security.bruteforce.maxFailures} failures`) : L('anti-bruteforce désactivé', 'brute-force protection off')}</div></div>`;
}

RENDER.dashboard = () => {
  const by = S.stats ? S.stats.byUser.sort((a, b) => b.down + b.up - (a.down + a.up)).slice(0, 8) : [];
  return `
  <div class="page-head"><div><h1>${L('Tableau de bord', 'Dashboard')}</h1><p>${L('Activité du serveur en temps réel', 'Live server activity')}</p></div></div>
  <div class="grid tiles" id="tiles">${dashTiles()}</div>
  <div class="grid cols-2">
    <div class="card"><div class="card-head"><h2>${L('Débit en temps réel', 'Live throughput')}</h2><span class="sub">${L('5 dernières minutes', 'last 5 minutes')}</span><span class="spacer"></span>${legend()}</div>
      <div class="chart" id="live-chart"></div></div>
    <div class="card"><div class="card-head"><h2>${L('Activité récente', 'Recent activity')}</h2><span class="spacer"></span><button class="btn sm ghost" data-action="nav" data-page="logs">${L('Journal complet', 'Full log')}</button></div>
      <div class="events" id="live-events">${S.live.length ? S.live.slice(0, 40).map(eventRow).join('') : `<div class="empty">${icon('logs')}${L("Aucun événement pour l'instant", 'No events yet')}</div>`}</div></div>
    <div class="card"><div class="card-head"><h2>${L('Volume par jour', 'Daily volume')}</h2><span class="sub">${L('30 derniers jours', 'last 30 days')}</span><span class="spacer"></span>${legend()}</div>
      <div class="chart" id="daily-chart"></div></div>
    <div class="card flush"><div class="card-head"><h2>${L('Utilisateurs les plus actifs', 'Most active users')}</h2><span class="sub">${L("aujourd'hui", 'today')}</span></div>
      <div class="table-wrap"><table><thead><tr><th>${L('Utilisateur', 'User')}</th><th class="num">${L('Sortant', 'Outbound')}</th><th class="num">${L('Entrant', 'Inbound')}</th><th class="num">${L('Fichiers', 'Files')}</th></tr></thead><tbody>
      ${by.length ? by.map((u) => `<tr><td><div class="user-cell">${avatar(u.user)}${esc(u.user)}</div></td><td class="num">${fmtBytes(u.down)}</td><td class="num">${fmtBytes(u.up)}</td><td class="num">${u.files}</td></tr>`).join('')
        : `<tr><td colspan="4" class="empty">${L("Aucun transfert aujourd'hui", 'No transfers today')}</td></tr>`}
      </tbody></table></div></div>
  </div>`;
};
AFTER.dashboard = () => { drawLiveChart(); drawDailyChart(); };

function sessionsTable() {
  if (!S.sessions.length) return `<div class="empty">${icon('sessions')}${L('Aucune session ouverte', 'No open sessions')}</div>`;
  return `<div class="table-wrap"><table><thead><tr>
    <th>${L('Utilisateur / adresse', 'User / address')}</th><th>${L('Connexion', 'Connection')}</th><th>${L('Dossier / commande', 'Folder / command')}</th><th>${L('Transfert en cours', 'Current transfer')}</th><th class="num">${L('Volume session', 'Session volume')}</th><th></th></tr></thead><tbody>
    ${S.sessions.map((s) => {
      const t = s.transfer;
      const pct = t && t.size ? Math.min(100, (t.bytes / t.size) * 100) : null;
      return `<tr>
        <td><div class="user-cell">${avatar(s.user || '?')}<div><div>${s.user ? esc(s.user) : `<span class="muted">${L('(non identifié)', '(not logged in)')}</span>`}</div><div class="muted mono" style="font-size:11.5px">${esc(s.ip)}:${s.port}</div></div></div></td>
        <td>${s.secure ? `<span class="badge good">${icon('lock')}TLS${s.prot === 'P' ? L(' + données', ' + data') : ''}</span>` : `<span class="badge warn">${icon('unlock')}${L('En clair', 'Clear text')}</span>`}
          <div class="muted" style="font-size:12px;margin-top:3px">${L('depuis', 'for')} ${fmtDur(Date.now() - s.connectedAt)}</div></td>
        <td><div class="mono ellipsis" style="max-width:220px" title="${esc(s.cwd)}">${esc(s.cwd)}</div><div class="muted mono ellipsis" style="font-size:11.5px;max-width:220px" title="${esc(s.lastCommand)}">${esc(s.lastCommand)}</div></td>
        <td style="width:300px">${t ? `<div style="display:flex;align-items:center;gap:6px"><span class="badge ${t.dir === 'up' ? 'up' : 'info'}">${icon(t.dir)}${t.dir === 'up' ? L('Envoi', 'Upload') : L('Téléchargement', 'Download')}</span><span class="mono ellipsis" style="max-width:150px" title="${esc(t.path)}">${esc(t.path.split('/').pop())}</span></div>
          <div class="progress ${t.dir === 'up' ? 'up' : ''}" style="margin-top:6px"><div style="width:${pct ?? 100}%;${pct === null ? 'opacity:.35' : ''}"></div></div>
          <div class="muted" style="font-size:12px;margin-top:3px;white-space:nowrap">${fmtBytes(t.bytes)}${t.size ? ` / ${fmtBytes(t.size)}` : ''} · ${fmtRate(t.speed)}</div>` : '<span class="muted">—</span>'}</td>
        <td class="num"><div>↓ ${fmtBytes(s.totalDown)}</div><div class="muted">↑ ${fmtBytes(s.totalUp)}</div></td>
        <td class="actions"><button class="btn sm icon" data-action="kick-session" data-id="${s.id}" title="${L('Déconnecter la session', 'Disconnect the session')}">${icon('kick')}</button>
          <button class="btn sm danger icon" data-action="ban-ip" data-ip="${esc(s.ip)}" title="${L("Bannir l'IP", 'Ban the IP')}">${icon('ban')}</button></td>
      </tr>`;
    }).join('')}</tbody></table></div>`;
}

RENDER.sessions = () => `
  <div class="page-head"><div><h1>Sessions</h1><p>${L('Connexions ouvertes, transferts en cours, actions immédiates', 'Open connections, current transfers, immediate actions')}</p></div></div>
  <div class="card flush" id="sessions-table">${sessionsTable()}</div>`;

function limitSummary(l) {
  const p = [];
  if (l.quotaMB) p.push(`quota ${fmtBytes(l.quotaMB * 1048576, 0)}`);
  if (l.downKBps) p.push(`↓ ${l.downKBps} ${L('Ko/s', 'KB/s')}`);
  if (l.upKBps) p.push(`↑ ${l.upKBps} ${L('Ko/s', 'KB/s')}`);
  if (l.dailyDownloadMB) p.push(`↓ ${l.dailyDownloadMB} ${L('Mo/j', 'MB/d')}`);
  if (l.dailyUploadMB) p.push(`↑ ${l.dailyUploadMB} ${L('Mo/j', 'MB/d')}`);
  if (l.maxSessions) p.push(`${l.maxSessions} session(s)`);
  if (l.allowedHours && l.allowedHours.enabled) p.push(`${l.allowedHours.start}–${l.allowedHours.end}`);
  return p;
}

RENDER.users = () => {
  const { users, groups } = S.state;
  const usage = Object.fromEntries((S.stats ? S.stats.byUser : []).map((u) => [u.user, u]));
  const rows = users.map((u) => {
    const online = S.sessions.filter((s) => s.user === u.name).length;
    const gnames = u.groups.map((id) => groups.find((g) => g.id === id)).filter(Boolean).map((g) => g.name);
    const lim = limitSummary(u.limits);
    const us = usage[u.name];
    const disk = S.diskUsage[u.id];
    const quota = u.limits.quotaMB ? u.limits.quotaMB * 1048576 : 0;
    const pct = quota && disk !== undefined ? (disk / quota) * 100 : null;
    return `<tr>
      <td><div class="user-cell">${avatar(u.name)}<div><div style="font-weight:600">${esc(u.name)}</div><div class="muted" style="font-size:12px">${esc(u.description || '')}</div></div></div></td>
      <td>${!u.enabled ? `<span class="badge bad">${L('Désactivé', 'Disabled')}</span>` : online ? `<span class="badge good">${L('En ligne', 'Online')} · ${online}</span>` : `<span class="badge">${L('Hors ligne', 'Offline')}</span>`}</td>
      <td><div class="chips">${gnames.map((n) => `<span class="badge info">${esc(n)}</span>`).join('') || '<span class="muted">—</span>'}</div></td>
      <td><div class="chips">${u.mounts.map((m) => `<span class="badge mono" title="${esc(m.localPath)}">${esc(m.virtualPath)}</span>`).join('') || `<span class="muted">${L('via groupes', 'via groups')}</span>`}</div></td>
      <td>${lim.length ? `<div class="muted" style="font-size:12px">${esc(lim.join(' · '))}</div>` : `<span class="muted">${L('hérite / illimité', 'inherited / unlimited')}</span>`}
        ${pct !== null ? `<div style="display:flex;gap:8px;align-items:center;margin-top:5px"><div class="progress ${pct > 90 ? 'bad' : pct > 75 ? 'warn' : ''}" style="flex:1;min-width:80px"><div style="width:${Math.min(100, pct)}%"></div></div><span class="muted" style="font-size:11.5px">${Math.round(pct)} %</span></div>` : ''}</td>
      <td class="num">${us ? `<div>↓ ${fmtBytes(us.down)}</div><div class="muted">↑ ${fmtBytes(us.up)}</div>` : '<span class="muted">—</span>'}</td>
      <td class="actions">
        <button class="btn sm" data-action="edit-user" data-id="${u.id}">${icon('edit')}${L('Modifier', 'Edit')}</button>
        ${online ? `<button class="btn sm icon" data-action="kick-user" data-id="${u.id}" title="${L('Déconnecter toutes ses sessions', 'Disconnect all their sessions')}">${icon('kick')}</button>` : ''}
        <button class="btn sm danger icon" data-action="delete-user" data-id="${u.id}" title="${L('Supprimer', 'Delete')}">${icon('trash')}</button></td></tr>`;
  });
  return `
  <div class="page-head"><div><h1>${L('Utilisateurs', 'Users')}</h1><p>${L('Comptes, dossiers accessibles, quotas et restrictions', 'Accounts, accessible folders, quotas and restrictions')}</p></div><span class="spacer"></span>
    <button class="btn" data-action="import-open">${icon('export')}${L('Importer depuis FileZilla', 'Import from FileZilla')}</button>
    <button class="btn primary" data-action="new-user">${icon('plus')}${L('Nouvel utilisateur', 'New user')}</button></div>
  <div class="card flush">${users.length ? `<div class="table-wrap"><table><thead><tr><th>${L('Utilisateur', 'User')}</th><th>${L('Statut', 'Status')}</th><th>${L('Groupes', 'Groups')}</th><th>${L('Dossiers', 'Folders')}</th><th>${L('Limites', 'Limits')}</th><th class="num">${L("Aujourd'hui", 'Today')}</th><th></th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`
    : `<div class="empty">${icon('users')}${L('Aucun utilisateur. Créez le premier compte pour autoriser des connexions.', 'No users. Create the first account to allow connections.')}</div>`}</div>`;
};

RENDER.groups = () => {
  const { groups, users } = S.state;
  return `
  <div class="page-head"><div><h1>${L('Groupes', 'Groups')}</h1><p>${L("Dossiers et limites partagés ; les réglages d'un utilisateur priment sur ceux de ses groupes", "Shared folders and limits; a user's own settings override those of their groups")}</p></div><span class="spacer"></span>
    <button class="btn primary" data-action="new-group">${icon('plus')}${L('Nouveau groupe', 'New group')}</button></div>
  <div class="card flush">${groups.length ? `<div class="table-wrap"><table><thead><tr><th>${L('Groupe', 'Group')}</th><th>${L('Membres', 'Members')}</th><th>${L('Dossiers', 'Folders')}</th><th>${L('Limites', 'Limits')}</th><th></th></tr></thead><tbody>
    ${groups.map((g) => {
      const members = users.filter((u) => u.groups.includes(g.id));
      return `<tr><td><div style="font-weight:600">${esc(g.name)}</div><div class="muted" style="font-size:12px">${esc(g.description)}</div></td>
        <td><div class="chips">${members.map((u) => `<span class="badge">${esc(u.name)}</span>`).join('') || `<span class="muted">${L('aucun', 'none')}</span>`}</div></td>
        <td><div class="chips">${g.mounts.map((m) => `<span class="badge mono" title="${esc(m.localPath)}">${esc(m.virtualPath)}</span>`).join('') || '<span class="muted">—</span>'}</div></td>
        <td class="muted" style="font-size:12px">${esc(limitSummary(g.limits).join(' · ') || L('illimité', 'unlimited'))}</td>
        <td class="actions"><button class="btn sm" data-action="edit-group" data-id="${g.id}">${icon('edit')}${L('Modifier', 'Edit')}</button>
          <button class="btn sm danger icon" data-action="delete-group" data-id="${g.id}">${icon('trash')}</button></td></tr>`;
    }).join('')}</tbody></table></div>` : `<div class="empty">${icon('groups')}${L('Aucun groupe', 'No groups')}</div>`}</div>`;
};

RENDER.security = () => {
  const d = S.securityDraft;
  const bans = S.state.bans;
  return `
  <div class="page-head"><div><h1>${L('Sécurité', 'Security')}</h1><p>${L('Filtrage IP, protection contre les attaques par force brute, bannissements', 'IP filtering, brute-force protection, bans')}</p></div><span class="spacer"></span>
    <button class="btn primary" data-action="save-security">${L('Enregistrer', 'Save')}</button></div>
  <div class="grid cols-2">
    <div class="card">
      <div class="section-title">${L('Filtrage des adresses', 'Address filtering')}</div>
      <div class="form-grid">
        <label class="field">${L('Liste blanche', 'Allow list')} <span class="hint">${L('Si non vide, seules ces adresses peuvent se connecter. Une IP ou un CIDR par ligne (ex. 192.168.1.0/24).', 'If not empty, only these addresses can connect. One IP or CIDR per line (e.g. 192.168.1.0/24).')}</span>
          <textarea rows="7" data-sec-lines="allowList">${esc(d.allowList.join('\n'))}</textarea></label>
        <label class="field">${L('Liste noire', 'Deny list')} <span class="hint">${L('Toujours refusées. Une IP ou un CIDR par ligne.', 'Always refused. One IP or CIDR per line.')}</span>
          <textarea rows="7" data-sec-lines="denyList">${esc(d.denyList.join('\n'))}</textarea></label>
      </div>
      <div class="section-title">${L('Anti-bruteforce', 'Brute-force protection')}</div>
      <label class="switch" style="margin-bottom:14px"><input type="checkbox" data-sec="bruteforce.enabled" ${d.bruteforce.enabled ? 'checked' : ''}>${L("Bannir automatiquement les adresses qui échouent à s'identifier", 'Automatically ban addresses that fail to log in')}</label>
      <div class="form-grid">
        <label class="field">${L('Échecs tolérés', 'Allowed failures')}<input type="number" min="1" data-sec="bruteforce.maxFailures" value="${d.bruteforce.maxFailures}"></label>
        <label class="field">${L('Sur une fenêtre de (min)', 'Within a window of (min)')}<input type="number" min="1" data-sec="bruteforce.windowMin" value="${d.bruteforce.windowMin}"></label>
        <label class="field">${L('Durée du bannissement (min)', 'Ban duration (min)')}<input type="number" min="0" data-sec="bruteforce.banMin" value="${d.bruteforce.banMin}"><span class="hint">${L('0 = permanent', '0 = permanent')}</span></label>
      </div>
    </div>
    <div class="card flush">
      <div class="card-head"><h2>${L('Adresses bannies', 'Banned addresses')}</h2><span class="sub">${bans.length}</span><span class="spacer"></span><button class="btn sm" data-action="ban-ip" data-ip="">${icon('ban')}${L('Bannir une adresse', 'Ban an address')}</button></div>
      ${bans.length ? `<div class="table-wrap"><table><thead><tr><th>${L('Adresse', 'Address')}</th><th>${L('Motif', 'Reason')}</th><th>${L("Jusqu'à", 'Until')}</th><th></th></tr></thead><tbody>
        ${bans.map((b) => `<tr><td class="mono">${esc(b.ip)}</td><td class="muted">${esc(b.reason)}</td><td class="muted">${b.until ? fmtDateTime(b.until) : L('permanent', 'permanent')}</td>
          <td class="actions"><button class="btn sm" data-action="unban" data-ip="${esc(b.ip)}">${L('Débannir', 'Unban')}</button></td></tr>`).join('')}
      </tbody></table></div>` : `<div class="empty">${icon('shield')}${L('Aucune adresse bannie', 'No banned addresses')}</div>`}
    </div>
  </div>`;
};

RENDER.logs = () => {
  const f = S.logs.filter;
  const rows = S.logs.rows;
  return `
  <div class="page-head"><div><h1>${L("Journal d'audit", 'Audit log')}</h1><p>${L(`Toutes les connexions, transferts et opérations, conservés ${S.state.settings.logRetentionDays} jours`, `All connections, transfers and operations, kept ${S.state.settings.logRetentionDays} days`)}</p></div><span class="spacer"></span>
    <button class="btn" data-action="export-logs">${icon('export')}${L('Exporter CSV', 'Export CSV')}</button></div>
  <div class="filters">
    <label class="field">${L('Du', 'From')}<input type="date" data-log="from" value="${f.from}"></label>
    <label class="field">${L('Au', 'To')}<input type="date" data-log="to" value="${f.to}"></label>
    <label class="field">${L('Catégorie', 'Category')}<select data-log="category">${Object.entries(EV_CATEGORIES).map(([k, c]) => `<option value="${k}" ${f.category === k ? 'selected' : ''}>${c.label}</option>`).join('')}</select></label>
    <label class="field">${L('Utilisateur', 'User')}<select data-log="user"><option value="">${L('Tous', 'All')}</option>${S.state.users.map((u) => `<option ${f.user === u.name ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>
    <label class="field">${L('Adresse IP', 'IP address')}<input type="text" data-log="ip" value="${esc(f.ip)}" placeholder="${L('ex.', 'e.g.')} 192.168."></label>
    <label class="field" style="flex:1">${L('Recherche', 'Search')}<input type="text" data-log="text" value="${esc(f.text)}" placeholder="${L('nom de fichier, message…', 'file name, message…')}"></label>
    <button class="btn primary" data-action="search-logs">${icon('search')}${L('Rechercher', 'Search')}</button>
  </div>
  <div class="card flush">${rows === null ? `<div class="empty">${L('Chargement…', 'Loading…')}</div>` : rows.length ? `
    <div class="table-wrap" style="max-height:calc(100vh - 290px)"><table><thead><tr><th>Date</th><th>${L('Événement', 'Event')}</th><th>${L('Utilisateur', 'User')}</th><th>${L('Adresse', 'Address')}</th><th>${L('Chemin', 'Path')}</th><th class="num">${L('Taille', 'Size')}</th><th class="num">${L('Durée', 'Duration')}</th><th>${L('Détail', 'Detail')}</th></tr></thead><tbody>
    ${rows.map((e) => {
      const d = EV[e.type] || { i: 'info', c: '' };
      return `<tr><td class="muted" style="white-space:nowrap">${fmtDateTime(e.ts)}</td>
        <td><span style="display:inline-flex;align-items:center;gap:8px;white-space:nowrap"><span class="ev-icon ${d.c}" style="width:22px;height:22px">${icon(d.i)}</span>${esc(e.type)}</span></td>
        <td>${esc(e.user || '')}</td><td class="mono">${esc(e.ip || '')}</td>
        <td class="mono ellipsis" title="${esc(e.path || '')}${e.target ? ' → ' + esc(e.target) : ''}">${esc(e.path || '')}${e.target ? ' → ' + esc(e.target) : ''}</td>
        <td class="num">${e.bytes !== undefined ? fmtBytes(e.bytes) : ''}</td>
        <td class="num muted">${e.durationMs !== undefined ? fmtDur(e.durationMs) : ''}</td>
        <td>${e.ok === false ? `<span class="badge bad">${L('échec', 'failed')}</span> ` : ''}<span class="muted">${esc(e.message || '')}</span></td></tr>`;
    }).join('')}</tbody></table></div>
    <div class="muted" style="padding:10px 14px;font-size:12px">${L(`${rows.length} événement(s)`, `${rows.length} event(s)`)}${rows.length >= 2000 ? L(' — limité aux 2000 plus récents, affinez les filtres ou exportez', ' — limited to the 2000 most recent, refine the filters or export') : ''}</div>`
    : `<div class="empty">${icon('logs')}${L('Aucun événement pour ces critères', 'No events match these criteria')}</div>`}</div>`;
};

function serviceCard() {
  const a = S.state.app;
  const st = a.service.state;
  const busy = a.busy ? `<div class="callout">${icon('clock')}${esc(a.busy)} — ${SVC.prompt}</div>` : '';
  if (a.mode === 'local') {
    return `<div class="card" style="margin-bottom:14px"><div class="card-head"><h2>${L('Exécution', 'Execution')}</h2><span class="badge warn">${L("Dans l'application", 'In the application')}</span></div>
      ${busy}
      <p class="muted" style="margin:0 0 12px">${L(`Le serveur FTP tourne dans cette fenêtre : il s'arrête si l'application est quittée ou si la session ${OS_NAME} est fermée.
      En service, il démarre avec la machine, sans session ouverte ; cette console sert alors uniquement à l'administrer.`, `The FTP server runs in this window: it stops when the application quits or the ${OS_NAME} session closes.
      As a service, it starts with the machine, without a logged-in session; this console is then only used to administer it.`)}</p>
      <button class="btn primary" data-action="service-install" ${a.busy ? 'disabled' : ''}>${icon('power')}${SVC.install}</button>
      <span class="muted" style="font-size:12px;margin-left:10px">${L('Demande une autorisation administrateur.', 'Requires administrator permission.')}${a.packaged ? '' : L(' Mode développement : le service exécutera les fichiers de ce dossier.', ' Development mode: the service will run the files in this folder.')}</span></div>`;
  }
  return `<div class="card" style="margin-bottom:14px"><div class="card-head"><h2>${L('Exécution', 'Execution')}</h2><span class="badge ${st === 'running' ? 'good' : 'warn'}">${SVC.name} · ${esc(SVC_LABEL[st] || st)}</span></div>
    ${busy}
    <p class="muted" style="margin:0 0 12px">${L(`Le serveur tourne dans le service « ServerFTP » (${SVC.account}, démarrage automatique). Fermer cette console ne l'arrête pas.`, `The server runs in the "ServerFTP" service (${SVC.account}, automatic start). Closing this console does not stop it.`)}</p>
    <div class="btn-row">
      ${st === 'running' ? `<button class="btn" data-action="service-stop">${icon('stop')}${L('Arrêter le service', 'Stop the service')}</button>` : `<button class="btn primary" data-action="service-start">${icon('play')}${L('Démarrer le service', 'Start the service')}</button>`}
      <button class="btn danger" data-action="service-uninstall" ${a.busy ? 'disabled' : ''}>${icon('trash')}${L('Désinstaller le service', 'Uninstall the service')}</button>
    </div></div>`;
}

function consoleCard() {
  const a = S.state.app;
  return `<div class="card" style="margin-bottom:14px"><div class="card-head"><h2>Console</h2></div>
    <label class="switch"><input type="checkbox" data-action="login-item" ${a.loginItem ? 'checked' : ''} ${a.packaged ? '' : 'disabled'}>
      ${L("Afficher l'icône ServerFTP dans la zone de notification à l'ouverture de session (sans ouvrir la fenêtre)", 'Show the ServerFTP icon in the notification area at sign-in (without opening the window)')}</label>
    <div class="muted" style="font-size:12px;margin-top:6px">${a.packaged
      ? (a.mode === 'service' ? L(`Le serveur FTP, lui, démarre avec ${OS_NAME} grâce au service, même sans session ouverte.`, `The FTP server itself starts with ${OS_NAME} through the service, even without a logged-in session.`) : L(`Pour que le serveur démarre avec ${OS_NAME} sans session ouverte, installez-le comme service ci-dessus.`, `To start the server with ${OS_NAME} without a logged-in session, install it as a service above.`))
      : L('Disponible dans la version installée.', 'Available in the installed version.')} ${L('Fermer la fenêtre la réduit dans la zone de notification.', 'Closing the window minimizes it to the notification area.')}</div></div>`;
}

RENDER.settings = () => {
  const d = S.settingsDraft;
  const tls = S.state.status.tls;
  const fld = (k, label, type = 'text', hint = '', attrs = '') => `<label class="field">${label}<input type="${type}" data-set="${k}" value="${esc(d[k])}" ${attrs}>${hint ? `<span class="hint">${hint}</span>` : ''}</label>`;
  return `
  <div class="page-head"><div><h1>${L('Paramètres', 'Settings')}</h1><p>${L('Réseau, chiffrement et comportement du serveur', 'Network, encryption and server behaviour')}</p></div><span class="spacer"></span>
    <button class="btn" data-action="ftptest-open">${icon('shield')}${L('Tester depuis Internet', 'Test from the internet')}</button>
    ${S.state.status.running ? `<button class="btn" data-action="server-restart">${icon('restart')}${L('Redémarrer le serveur', 'Restart the server')}</button>` : ''}
    <button class="btn primary" data-action="save-settings">${L('Enregistrer', 'Save')}</button></div>
  ${serviceCard()}
  ${consoleCard()}
  <div class="grid cols-2">
    <div class="card">
      <div class="section-title">${L('Réseau', 'Network')}</div>
      <div class="form-grid">
        ${fld('host', L("Adresse d'écoute", 'Listen address'), 'text', L('0.0.0.0 = toutes les interfaces', '0.0.0.0 = all interfaces'))}
        ${fld('port', L('Port de contrôle', 'Control port'), 'number', L('Standard : 21', 'Standard: 21'), 'min="1" max="65535"')}
        ${fld('pasvMin', L('Ports passifs — début', 'Passive ports — start'), 'number', L('À ouvrir dans le pare-feu / routeur', 'To open in the firewall / router'), 'min="1024" max="65535"')}
        ${fld('pasvMax', L('Ports passifs — fin', 'Passive ports — end'), 'number', '', 'min="1024" max="65535"')}
        ${fld('publicIp', L('IP publique (NAT)', 'Public IP (NAT)'), 'text', L('Annoncée aux clients externes en mode passif. Vide = IP locale.', 'Announced to external clients in passive mode. Empty = local IP.'))}
        ${fld('banner', L("Message d'accueil", 'Welcome message'))}
      </div>
      <label class="switch" style="margin-top:16px"><input type="checkbox" data-set="allowActiveMode" ${d.allowActiveMode ? 'checked' : ''}>${L("Autoriser le mode actif (PORT/EPRT) — uniquement vers l'IP du client", "Allow active mode (PORT/EPRT) — only to the client's IP")}</label>
      <div class="section-title">Sessions</div>
      <div class="form-grid">
        ${fld('maxSessions', L('Sessions simultanées max (serveur)', 'Max concurrent sessions (server)'), 'number', '', 'min="1"')}
        ${fld('idleTimeoutSec', L('Déconnexion après inactivité (s)', 'Disconnect after inactivity (s)'), 'number', L('0 = jamais', '0 = never'), 'min="0"')}
        ${fld('logRetentionDays', L('Conservation du journal (jours)', 'Log retention (days)'), 'number', L('0 = illimitée', '0 = unlimited'), 'min="0"')}
      </div>
      <div class="section-title">Application</div>
      <div style="display:flex;flex-direction:column;gap:12px">
        <label class="switch"><input type="checkbox" data-set="autostart" ${d.autostart ? 'checked' : ''}>${L("Démarrer le serveur à l'ouverture de l'application", 'Start the server when the application opens')}</label>
        <label class="switch"><input type="checkbox" data-set="minimizeToTray" ${d.minimizeToTray ? 'checked' : ''}>${L('Fermer la fenêtre réduit dans la zone de notification (le serveur continue)', 'Closing the window minimizes to the notification area (the server keeps running)')}</label>
      </div>
    </div>
    <div class="card">
      <div class="section-title">${L('Chiffrement FTPS (TLS explicite)', 'FTPS encryption (explicit TLS)')}</div>
      <label class="field" style="margin-bottom:14px">Mode<select data-set="tlsMode">
        <option value="off" ${d.tlsMode === 'off' ? 'selected' : ''}>${L('Désactivé — FTP en clair uniquement', 'Disabled — plain FTP only')}</option>
        <option value="allow" ${d.tlsMode === 'allow' ? 'selected' : ''}>${L('Optionnel — le client choisit', 'Optional — the client chooses')}</option>
        <option value="require" ${d.tlsMode === 'require' ? 'selected' : ''}>${L('Obligatoire — identifiants et données chiffrés', 'Required — credentials and data encrypted')}</option></select></label>
      ${d.tlsMode === 'allow' ? `<div class="callout warn">${icon('alert')}${L('En mode optionnel, un client peut envoyer son mot de passe en clair.', 'In optional mode, a client can send its password in clear text.')}</div>` : ''}
      <div class="form-grid">
        <label class="field wide">${L('Certificat (PEM)', 'Certificate (PEM)')}<div class="input-group"><input type="text" data-set="certFile" value="${esc(d.certFile)}" placeholder="${L('vide = certificat auto-signé généré', 'empty = generated self-signed certificate')}"><button class="btn" data-action="pick-file" data-key="certFile">${icon('folder')}</button></div></label>
        <label class="field wide">${L('Clé privée (PEM)', 'Private key (PEM)')}<div class="input-group"><input type="text" data-set="keyFile" value="${esc(d.keyFile)}"><button class="btn" data-action="pick-file" data-key="keyFile">${icon('folder')}</button></div></label>
      </div>
      ${tls ? `<div class="section-title">${L('Certificat actif', 'Active certificate')}</div>
        <table><tbody>
          <tr><td class="muted">${L('Sujet', 'Subject')}</td><td class="mono">${esc(tls.subject)}</td></tr>
          <tr><td class="muted">${L('Validité', 'Validity')}</td><td>${esc(new Date(tls.validFrom).toLocaleDateString(LOCALE))} → ${esc(new Date(tls.validTo).toLocaleDateString(LOCALE))}</td></tr>
          <tr><td class="muted">Type</td><td>${tls.selfSigned ? `<span class="badge warn">${L('auto-signé', 'self-signed')}</span>` : `<span class="badge good">${L('signé par une autorité', 'CA-signed')}</span>`}</td></tr>
          <tr><td class="muted">${L('Empreinte SHA-256', 'SHA-256 fingerprint')}</td><td class="mono" style="font-size:11px;word-break:break-all">${esc(tls.fingerprint256)}</td></tr>
        </tbody></table>
        ${tls.source === 'auto-signé' ? `<div class="btn-row" style="margin-top:12px"><button class="btn sm" data-action="regen-cert">${icon('restart')}${L('Régénérer le certificat auto-signé', 'Regenerate the self-signed certificate')}</button></div>` : ''}`
        : S.state.status.tlsError ? `<div class="callout warn">${icon('alert')}${esc(S.state.status.tlsError)}</div>` : `<div class="muted">${L('Le certificat est chargé au démarrage du serveur.', 'The certificate is loaded when the server starts.')}</div>`}
      <div class="section-title">${L('Données', 'Data')}</div>
      <div class="muted mono" style="font-size:12px;margin-bottom:10px;word-break:break-all">${esc(S.state.dataDir)}</div>
      <button class="btn sm" data-action="open-data">${icon('folder')}${L('Ouvrir le dossier de données', 'Open the data folder')}</button>
    </div>
  </div>`;
};

// ============================================================ modales
// ---------------------------------------------------------------- import FileZilla
async function importOpen() {
  S.imp = { step: 'loading', text: L('Recherche de FileZilla Server…', 'Looking for FileZilla Server…') };
  renderModal();
  try {
    const d = await api.call('import:detect');
    if (d.readable) return importPreview(d.dir);
    S.imp = { step: d.exists ? 'needAdmin' : 'notFound', detect: d };
  } catch (e) {
    S.imp = { step: 'error', error: e.message };
  }
  renderModal();
}

async function importPreview(dir) {
  S.imp = { step: 'loading', text: L('Lecture de la configuration…', 'Reading the configuration…') };
  renderModal();
  try {
    const p = await api.call('import:preview', dir);
    S.imp = { step: 'preview', dir, preview: p, overwrite: false, network: !!networkDiff(p).length, selected: new Set(p.users.filter((u) => u.importable && !u.exists).map((u) => u.name)) };
  } catch (e) {
    S.imp = { step: 'error', error: e.message };
  }
  renderModal();
}

const NET_LABEL = L({ port: "Port d'écoute", pasv: 'Ports passifs', publicIp: 'IP publique' }, { port: 'Listen port', pasv: 'Passive ports', publicIp: 'Public IP' });

// Réglages réseau FileZilla différents des réglages actuels : [{ key, from, to }]
function networkDiff(p) {
  const n = p.network;
  const c = p.currentNetwork;
  if (!n) return [];
  const out = [];
  if (n.port !== undefined && n.port !== c.port) out.push({ key: 'port', from: c.port, to: n.port });
  if (n.pasvMin !== undefined && (n.pasvMin !== c.pasvMin || n.pasvMax !== c.pasvMax)) out.push({ key: 'pasv', from: `${c.pasvMin}-${c.pasvMax}`, to: `${n.pasvMin}-${n.pasvMax}` });
  if (n.publicIp !== undefined && n.publicIp !== c.publicIp) out.push({ key: 'publicIp', from: c.publicIp || L('(aucune)', '(none)'), to: n.publicIp });
  return out;
}

function importClose() {
  if (S.impCopied) { api.call('import:cleanup').catch(() => {}); S.impCopied = false; }
  S.imp = null;
  renderModal();
  if (S.page === 'users') loadDisk();
}

function permShort(p) {
  if (p.write && p.mkdir) return L('lecture/écriture', 'read/write');
  if (p.write) return L('écriture sans sous-dossiers', 'write without subfolders');
  return L('lecture seule', 'read only');
}

function renderImportModal() {
  const imp = S.imp;
  let body = '';
  let foot = `<button class="btn ghost" data-action="import-cancel">${L('Fermer', 'Close')}</button>`;
  if (imp.step === 'loading') {
    body = `<div class="empty">${icon('clock')}${esc(imp.text)}</div>`;
  } else if (imp.step === 'error') {
    body = `<div class="callout warn">${icon('alert')}${esc(imp.error)}</div>
      <button class="btn" data-action="import-pick">${icon('folder')}${L('Choisir le dossier de configuration…', 'Choose the configuration folder…')}</button>`;
  } else if (imp.step === 'notFound') {
    body = `${imp.detect.dir ? `<p>${L('Aucune configuration trouvée dans', 'No configuration found in')} <span class="mono">${esc(imp.detect.dir)}</span>.</p>` : ''}
      <p class="muted">${L('Indiquez le dossier qui contient', 'Select the folder that contains')} <span class="mono">users.xml</span> (FileZilla Server 1.x).</p>
      <button class="btn" data-action="import-pick">${icon('folder')}${L('Choisir le dossier…', 'Choose the folder…')}</button>`;
  } else if (imp.step === 'needAdmin') {
    body = `<p>${L('FileZilla Server est installé :', 'FileZilla Server is installed:')} <span class="mono">${esc(imp.detect.dir)}</span></p>
      <div class="callout">${icon('lock')}${L(`Ce dossier n'est lisible que par les administrateurs. ServerFTP va en copier <span class="mono">users.xml</span> et <span class="mono">groups.xml</span> le temps de l'import (copie supprimée ensuite).`, `This folder is readable by administrators only. ServerFTP will copy <span class="mono">users.xml</span> and <span class="mono">groups.xml</span> for the duration of the import (the copy is deleted afterwards).`)}</div>
      <div class="btn-row"><button class="btn primary" data-action="import-elevate">${icon('shield')}${L('Autoriser la lecture', 'Allow reading')}</button>
      <button class="btn ghost" data-action="import-pick">${L('Choisir un autre dossier…', 'Choose another folder…')}</button></div>`;
  } else if (imp.step === 'preview') {
    const p = imp.preview;
    const n = imp.selected.size;
    body = `<p class="muted" style="margin-top:0">${L('Source :', 'Source:')} <span class="mono">${esc(p.dir)}</span> · ${L(`${p.users.length} utilisateur(s), ${p.groups.length} groupe(s). Les mots de passe sont repris tels quels (empreintes), puis convertis au format ServerFTP à la première connexion.`, `${p.users.length} user(s), ${p.groups.length} group(s). Passwords are carried over as-is (hashes), then converted to the ServerFTP format at first login.`)}</p>
      ${p.missingFolders.length ? `<div class="callout warn">${icon('alert')}<div>${L(`${p.missingFolders.length} dossier(s) introuvable(s) sur ce poste :`, `${p.missingFolders.length} folder(s) not found on this machine:`)} ${p.missingFolders.slice(0, 4).map((f) => `<span class="mono">${esc(f)}</span>`).join(', ')}${p.missingFolders.length > 4 ? '…' : ''}</div></div>` : ''}
      ${p.groups.length ? `<div class="section-title">${L('Groupes', 'Groups')}</div><div class="chips">${p.groups.map((g) => `<span class="badge info" title="${esc(g.mounts.map((m) => `${m.virtualPath} → ${m.localPath}`).join('\n'))}">${esc(g.name)} · ${L(`${g.mounts.length} dossier(s)`, `${g.mounts.length} folder(s)`)}${g.exists ? L(' · existe', ' · exists') : ''}</span>`).join('')}</div>` : ''}
      <div class="section-title">${L('Utilisateurs', 'Users')}</div>
      <div class="table-wrap" style="max-height:46vh"><table><thead><tr><th></th><th>${L('Compte', 'Account')}</th><th>${L('Mot de passe', 'Password')}</th><th>${L('Dossiers', 'Folders')}</th><th>${L('Remarques', 'Notes')}</th></tr></thead><tbody>
      ${p.users.map((u) => `<tr>
        <td><label class="check"><input type="checkbox" data-action="import-toggle" data-name="${esc(u.name)}" ${imp.selected.has(u.name) ? 'checked' : ''} ${u.importable ? '' : 'disabled'}></label></td>
        <td><div style="font-weight:600">${esc(u.name)}</div><div class="chips" style="margin-top:3px">${u.enabled ? '' : `<span class="badge bad">${L('désactivé', 'disabled')}</span>`}${u.exists ? `<span class="badge warn">${L('existe déjà', 'already exists')}</span>` : ''}${u.groups.map((g) => `<span class="badge info">${esc(g)}</span>`).join('')}</div></td>
        <td>${u.passwordHash === undefined && u.passwordKind ? `<span class="badge ${['PBKDF2-SHA256'].includes(u.passwordKind) ? 'good' : u.passwordKind === 'aucun' || u.passwordKind === 'compte Windows' ? 'bad' : 'warn'}">${esc(PW_KIND[u.passwordKind] || u.passwordKind)}</span>` : ''}</td>
        <td>${u.mounts.map((m) => `<div class="mono" style="font-size:12px" title="${esc(m.localPath)}">${esc(m.virtualPath)} <span class="muted">→ ${esc(m.localPath)}</span></div><div class="muted" style="font-size:11.5px">${permShort(m.perms)}</div>`).join('') || `<span class="muted">${L('via groupes', 'via groups')}</span>`}</td>
        <td class="muted" style="font-size:12px;max-width:260px">${u.warnings.map((w) => `<div>• ${esc(w)}</div>`).join('')}</td></tr>`).join('')}
      </tbody></table></div>
      <label class="check" style="margin-top:14px"><input type="checkbox" data-action="import-overwrite" ${imp.overwrite ? 'checked' : ''}>${L('Remplacer les comptes et groupes portant déjà le même nom', 'Replace accounts and groups that already have the same name')}</label>
      ${(() => {
        const diff = networkDiff(p);
        if (!p.network) return `<div class="muted" style="font-size:12px;margin-top:10px">${L('Réglages réseau : settings.xml absent ou illisible, non repris.', 'Network settings: settings.xml missing or unreadable, not imported.')}</div>`;
        if (!diff.length) return `<div class="muted" style="font-size:12px;margin-top:10px">${L('Réglages réseau : identiques à ceux de FileZilla.', "Network settings: identical to FileZilla's.")}</div>`;
        return `<div class="section-title">${L('Réglages réseau de FileZilla', 'FileZilla network settings')}</div>
          <table style="max-width:560px"><tbody>${diff.map((d) => `<tr><td class="muted">${NET_LABEL[d.key]}</td><td class="mono">${esc(d.from)}</td><td>→</td><td class="mono" style="font-weight:600">${esc(d.to)}</td></tr>`).join('')}</tbody></table>
          <label class="check" style="margin-top:10px"><input type="checkbox" data-action="import-network" ${imp.network ? 'checked' : ''}>${L('Reprendre ces réglages (la redirection de ports de la box est faite pour eux)', 'Use these settings (the router port forwarding is set up for them)')}</label>`;
      })()}`;
    foot = `${imp.error ? `<span class="err">${esc(imp.error)}</span>` : ''}<button class="btn ghost" data-action="import-cancel">${L('Annuler', 'Cancel')}</button>
      <button class="btn primary" data-action="import-apply" ${n ? '' : 'disabled'}>${L(`Importer ${n} compte(s)`, `Import ${n} account(s)`)}</button>`;
  }
  return `<div class="modal-backdrop"><div class="modal" style="width:min(1060px, calc(100vw - 60px))">
    <div class="modal-head"><h2>${L('Importer depuis FileZilla Server', 'Import from FileZilla Server')}</h2></div>
    <div class="modal-body">${body}</div>
    <div class="modal-foot">${foot}</div></div></div>`;
}

function renderModal() {
  const root = $('#modal-root');
  if (S.ftptest) {
    root.innerHTML = renderFtptestModal();
    const log = $('#ft-log');
    if (log) log.scrollTop = log.scrollHeight;
  } else if (S.imp) root.innerHTML = renderImportModal();
  else if (S.edit) root.innerHTML = renderEditModal();
  else if (S.modal) root.innerHTML = `<div class="modal-backdrop" data-action="modal-backdrop"><div class="modal small">${S.modal.html()}</div></div>`;
  else root.innerHTML = '';
}

// ---------------------------------------------------------------- test ftptest.net
function ftptestOpen() {
  const st = S.state.settings;
  S.ftptest = { hosts: st.publicIp || '', port: String(st.port), protocol: st.tlsMode === 'off' ? '0' : '1', log: [], results: [], error: '' };
  renderModal();
}

function ftptestClose() {
  if (S.state.ftptestRunning) return;
  S.ftptest = null;
  renderModal();
}

const FT_CLASS = { success: 'good', warning: 'warn', error: 'bad', command: 'cmd', reply: 'reply', listing: 'muted', status: 'status' };

function ftLine(e) {
  return `<div class="ft-line ft-${FT_CLASS[e.kind] || 'status'}">${e.host ? `<b>${esc(e.host)} :</b> ` : ''}${esc(e.text)}</div>`;
}

function renderFtptestModal() {
  const f = S.ftptest;
  const running = !!S.state.ftptestRunning;
  const dis = running ? 'disabled' : '';
  const serverOff = !S.state.status.running;
  return `<div class="modal-backdrop"><div class="modal" style="width:min(900px, calc(100vw - 60px))">
    <div class="modal-head"><h2>${L('Tester depuis Internet', 'Test from the internet')}</h2></div>
    <div class="modal-body">
      <p class="muted" style="margin-top:0">${L("ftptest.net se connecte au serveur depuis Internet avec un compte temporaire (lecture seule, dossier vide, mot de passe aléatoire), liste un dossier en mode passif, puis le compte est supprimé. Les identifiants du compte temporaire sont envoyés à ftptest.net.", 'ftptest.net connects to the server from the internet with a temporary account (read-only, empty folder, random password), lists a folder in passive mode, then the account is deleted. The temporary account credentials are sent to ftptest.net.')}</p>
      <div class="form-grid">
        <label class="field wide">${L('Hôte(s)', 'Host(s)')}<input type="text" data-ft="hosts" value="${esc(f.hosts)}" ${dis} placeholder="${L('IP publique ou nom de domaine ; plusieurs séparés par des virgules', 'Public IP or domain name; several separated by commas')}"></label>
        <label class="field">Port<input type="number" data-ft="port" value="${esc(f.port)}" min="1" max="65535" ${dis}></label>
        <label class="field">${L('Chiffrement', 'Encryption')}<select data-ft="protocol" ${dis}>
          <option value="1" ${f.protocol === '1' ? 'selected' : ''}>${L('TLS explicite (FTPS)', 'Explicit TLS (FTPS)')}</option>
          <option value="0" ${f.protocol === '0' ? 'selected' : ''}>${L('Repli en FTP clair autorisé', 'Fallback to plain FTP allowed')}</option></select></label>
      </div>
      ${serverOff ? `<div class="callout warn" style="margin-top:12px">${icon('alert')}${L('Le serveur FTP est arrêté : le démarrer avant le test.', 'The FTP server is stopped: start it before the test.')}</div>` : ''}
      ${f.results.length ? `<div class="section-title">${L('Résultat', 'Result')}</div>${f.results.map(ftLine).join('')}` : ''}
      <div class="section-title">${L('Journal du test', 'Test log')}</div>
      <div class="ft-log" id="ft-log">${f.log.length ? f.log.map(ftLine).join('') : `<span class="muted">${L('Aucun test lancé.', 'No test run yet.')}</span>`}</div>
    </div>
    <div class="modal-foot">${f.error ? `<span class="err">${esc(f.error)}</span>` : ''}
      <button class="btn ghost" data-action="ftptest-close" ${dis}>${L('Fermer', 'Close')}</button>
      ${running ? `<button class="btn danger" data-action="ftptest-stop">${L('Arrêter le test', 'Stop the test')}</button>`
        : `<button class="btn primary" data-action="ftptest-start" ${serverOff ? 'disabled' : ''}>${L('Lancer le test', 'Start the test')}</button>`}
    </div></div></div>`;
}

// Types de mot de passe FileZilla (valeurs internes du module d'import)
const PW_KIND = { aucun: L('aucun', 'none'), 'compte Windows': L('compte Windows', 'Windows account') };
const PERMS = [['list', L('Lister', 'List')], ['read', L('Télécharger', 'Download')], ['write', L('Envoyer / écraser', 'Upload / overwrite')], ['delete', L('Supprimer', 'Delete')], ['rename', L('Renommer', 'Rename')], ['mkdir', L('Créer des dossiers', 'Create folders')]];
const LIMITS = [
  ['quotaMB', L('Quota disque (Mo)', 'Disk quota (MB)'), L('Taille max. des dossiers accessibles en écriture', 'Max size of the writable folders')],
  ['dailyDownloadMB', L('Téléchargement max / jour (Mo)', 'Max download / day (MB)'), L('Volume sortant', 'Outbound volume')],
  ['dailyUploadMB', L('Envoi max / jour (Mo)', 'Max upload / day (MB)'), L('Volume entrant', 'Inbound volume')],
  ['downKBps', L('Débit descendant (Ko/s)', 'Download rate (KB/s)'), L('Partagé entre les transferts', 'Shared between transfers')],
  ['upKBps', L('Débit montant (Ko/s)', 'Upload rate (KB/s)'), L('Partagé entre les transferts', 'Shared between transfers')],
  ['maxSessions', L('Sessions simultanées', 'Concurrent sessions'), ''],
];
const DAYS = L(['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'], ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);

function renderEditModal() {
  const { kind, obj, tab, error } = S.edit;
  const isUser = kind === 'user';
  const tabs = isUser
    ? [['general', L('Général', 'General')], ['mounts', L('Dossiers & droits', 'Folders & permissions')], ['limits', L('Limites', 'Limits')], ['access', L('Accès', 'Access')]]
    : [['general', L('Général', 'General')], ['mounts', L('Dossiers & droits', 'Folders & permissions')], ['limits', L('Limites & horaires', 'Limits & hours')]];
  let body = '';
  if (tab === 'general') {
    body = `<div class="form-grid">
      <label class="field">${isUser ? L("Nom d'utilisateur", 'User name') : L('Nom du groupe', 'Group name')}<input type="text" data-bind="name" value="${esc(obj.name)}" autofocus></label>
      ${isUser ? `<label class="field">${obj.id ? L('Nouveau mot de passe', 'New password') : L('Mot de passe', 'Password')}<input type="password" data-bind="password" value="${esc(obj.password || '')}" placeholder="${obj.id ? L('laisser vide pour conserver', 'leave empty to keep') : ''}" autocomplete="new-password"></label>` : ''}
      <label class="field wide">Description<input type="text" data-bind="description" value="${esc(obj.description)}"></label></div>
      ${isUser ? `<div style="margin-top:16px"><label class="switch"><input type="checkbox" data-bind="enabled" ${obj.enabled ? 'checked' : ''}>${L('Compte actif', 'Account enabled')}</label></div>
      <div class="section-title" style="margin-top:22px">${L('Groupes', 'Groups')}</div>
      ${S.state.groups.length ? `<div style="display:flex;gap:18px;flex-wrap:wrap">${S.state.groups.map((g) => `<label class="check"><input type="checkbox" data-group="${g.id}" ${obj.groups.includes(g.id) ? 'checked' : ''}>${esc(g.name)}</label>`).join('')}</div>`
        : `<div class="muted">${L('Aucun groupe défini.', 'No groups defined.')}</div>`}` : ''}`;
  } else if (tab === 'mounts') {
    body = `<div class="callout">${icon('info')}${L('Chaque dossier local est exposé sous un chemin virtuel. Le client ne voit jamais les chemins locaux.', 'Each local folder is exposed under a virtual path. The client never sees local paths.')} ${isUser ? L("Un dossier défini ici remplace celui d'un groupe au même chemin virtuel.", "A folder defined here replaces a group's folder at the same virtual path.") : ''}</div>
      ${obj.mounts.map((m, i) => `<div class="mount-row">
        <input type="text" class="mono" data-bind="mounts.${i}.virtualPath" value="${esc(m.virtualPath)}" placeholder="${L('/chemin', '/path')}">
        <div class="input-group"><input type="text" class="mono" data-bind="mounts.${i}.localPath" value="${esc(m.localPath)}" placeholder="D:\\Partage\\..."><button class="btn" data-action="pick-folder" data-index="${i}">${icon('folder')}</button></div>
        <button class="btn danger icon" data-action="remove-mount" data-index="${i}" title="${L('Retirer', 'Remove')}">${icon('x')}</button>
        <div class="mount-perms">${PERMS.map(([k, l]) => `<label class="check"><input type="checkbox" data-bind="mounts.${i}.perms.${k}" ${m.perms[k] ? 'checked' : ''}>${l}</label>`).join('')}
          <span class="perm-preset"><button class="btn sm ghost" data-action="perm-preset" data-index="${i}" data-preset="ro">${L('Lecture seule', 'Read only')}</button><button class="btn sm ghost" data-action="perm-preset" data-index="${i}" data-preset="rw">${L('Complet', 'Full')}</button><button class="btn sm ghost" data-action="perm-preset" data-index="${i}" data-preset="drop">${L('Dépôt', 'Drop box')}</button></span></div>
      </div>`).join('') || `<div class="empty">${L('Aucun dossier.', 'No folders.')}</div>`}
      <button class="btn" data-action="add-mount">${icon('plus')}${L('Ajouter un dossier', 'Add a folder')}</button>`;
  } else if (tab === 'limits') {
    const h = obj.limits.allowedHours;
    body = `<div class="callout">${icon('info')}${isUser ? L('Champ vide = hérite du groupe. 0 = illimité.', 'Empty field = inherited from the group. 0 = unlimited.') : L('Champ vide ou 0 = illimité.', 'Empty field or 0 = unlimited.')}</div>
      <div class="form-grid">${LIMITS.map(([k, l, hint]) => `<label class="field">${l}<input type="number" min="0" data-bind="limits.${k}" data-nullable="1" value="${obj.limits[k] ?? ''}" placeholder="${isUser ? L('hérite', 'inherited') : L('illimité', 'unlimited')}">${hint ? `<span class="hint">${hint}</span>` : ''}</label>`).join('')}</div>
      <div class="section-title" style="margin-top:22px">${L('Plage horaire de connexion', 'Login hours')}</div>
      <label class="switch" style="margin-bottom:12px"><input type="checkbox" data-bind="limits.allowedHours.enabled" ${h.enabled ? 'checked' : ''}>${L('Restreindre les connexions à certains horaires', 'Restrict logins to certain hours')}</label>
      ${h.enabled ? `<div style="display:flex;gap:16px;align-items:flex-end;flex-wrap:wrap">
        <div style="display:flex;gap:12px">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<label class="check"><input type="checkbox" data-day="${d}" ${h.days.includes(d) ? 'checked' : ''}>${DAYS[d]}</label>`).join('')}</div>
        <label class="field">${L('De', 'From')}<input type="time" data-bind="limits.allowedHours.start" value="${h.start}"></label>
        <label class="field">${L('À', 'To')}<input type="time" data-bind="limits.allowedHours.end" value="${h.end}"></label></div>
        <div class="muted" style="font-size:12px;margin-top:8px">${L('Les sessions ouvertes sont fermées à la fin de la plage.', 'Open sessions are closed at the end of the window.')}</div>` : ''}`;
  } else if (tab === 'access') {
    body = `<label class="field">${L('Adresses autorisées pour ce compte', 'Allowed addresses for this account')}<span class="hint">${L('Vide = toutes (sous réserve des règles globales). Une IP ou un CIDR par ligne.', 'Empty = all (subject to the global rules). One IP or CIDR per line.')}</span>
      <textarea rows="8" data-bind-lines="allowedIps" placeholder="203.0.113.10&#10;192.168.1.0/24">${esc(obj.allowedIps.join('\n'))}</textarea></label>`;
  }
  return `<div class="modal-backdrop"><div class="modal">
    <div class="modal-head">${isUser ? avatar(obj.name || '?') : ''}<h2>${obj.id ? L(`Modifier ${esc(obj.name)}`, `Edit ${esc(obj.name)}`) : isUser ? L('Nouvel utilisateur', 'New user') : L('Nouveau groupe', 'New group')}</h2></div>
    <div class="modal-body"><div class="tabs">${tabs.map(([k, l]) => `<button class="tab ${tab === k ? 'active' : ''}" data-action="edit-tab" data-tab="${k}">${l}</button>`).join('')}</div>${body}</div>
    <div class="modal-foot">${error ? `<span class="err">${esc(error)}</span>` : ''}<button class="btn ghost" data-action="edit-cancel">${L('Annuler', 'Cancel')}</button><button class="btn primary" data-action="edit-save">${L('Enregistrer', 'Save')}</button></div>
  </div></div>`;
}

const NEW_MOUNT = L('/nouveau', '/new');

function emptyLimits() {
  return { maxSessions: null, quotaMB: null, dailyDownloadMB: null, dailyUploadMB: null, downKBps: null, upKBps: null, allowedHours: { enabled: false, days: [1, 2, 3, 4, 5], start: '08:00', end: '20:00' } };
}

function openEdit(kind, obj) {
  S.edit = { kind, obj, tab: 'general', error: null };
  renderModal();
}

function setPath(obj, p, v) {
  const keys = p.split('.');
  let o = obj;
  for (let i = 0; i < keys.length - 1; i++) o = o[keys[i]];
  o[keys[keys.length - 1]] = v;
}

function confirmModal({ title, text, label = L('Confirmer', 'Confirm'), danger = false, extra = '' }) {
  return new Promise((resolve) => {
    S.modal = {
      html: () => `<div class="modal-head"><h2>${esc(title)}</h2></div><div class="modal-body">${text}${extra}</div>
        <div class="modal-foot"><button class="btn ghost" data-action="modal-cancel">${L('Annuler', 'Cancel')}</button><button class="btn ${danger ? 'danger' : 'primary'}" data-action="modal-ok">${esc(label)}</button></div>`,
      resolve,
    };
    renderModal();
  });
}

// ============================================================ actions
const ACTIONS = {
  nav: (d) => nav(d.page),
  'server-start': () => call('server:start').then(() => toast(L('Serveur démarré', 'Server started'))),
  'server-stop': () => call('server:stop').then(() => toast(L('Serveur arrêté', 'Server stopped'))),
  'server-restart': () => call('server:restart').then(() => toast(L('Serveur redémarré', 'Server restarted'))),

  'kick-session': (d) => call('sessions:kick', Number(d.id)),
  'kick-user': (d) => call('users:kick', d.id),
  'ban-ip': async (d) => {
    const ok = await confirmModal({
      title: L('Bannir une adresse', 'Ban an address'),
      text: '<div class="form-grid">',
      extra: `<label class="field">${L('Adresse IP ou CIDR', 'IP address or CIDR')}<input type="text" id="ban-ip" class="mono" value="${esc(d.ip)}"></label>
        <label class="field">${L('Durée', 'Duration')}<select id="ban-min"><option value="60">${L('1 heure', '1 hour')}</option><option value="1440">${L('24 heures', '24 hours')}</option><option value="10080">${L('7 jours', '7 days')}</option><option value="0">${L('Permanent', 'Permanent')}</option></select></label>
        <label class="field wide">${L('Motif', 'Reason')}<input type="text" id="ban-reason" value="${L('manuel', 'manual')}"></label></div>`,
      label: L('Bannir', 'Ban'),
      danger: true,
    });
    if (ok) { await call('bans:add', ok.ip, ok.min, ok.reason); toast(L(`${ok.ip} banni`, `${ok.ip} banned`)); }
  },
  unban: (d) => call('bans:remove', d.ip).then(() => toast(L(`${d.ip} débanni`, `${d.ip} unbanned`))),

  'modal-ok': () => {
    const m = S.modal;
    const val = $('#ban-ip') ? { ip: $('#ban-ip').value.trim(), min: $('#ban-min').value, reason: $('#ban-reason').value } : true;
    S.modal = null;
    renderModal();
    m.resolve(val);
  },
  'modal-cancel': () => { const m = S.modal; S.modal = null; renderModal(); m.resolve(false); },

  'new-user': () => openEdit('user', { name: '', password: '', description: '', enabled: true, groups: [], mounts: [], limits: emptyLimits(), allowedIps: [] }),
  'edit-user': (d) => openEdit('user', { ...clone(S.state.users.find((u) => u.id === d.id)), password: '' }),
  'delete-user': async (d) => {
    const u = S.state.users.find((x) => x.id === d.id);
    if (await confirmModal({ title: L(`Supprimer ${u.name} ?`, `Delete ${u.name}?`), text: `<p>${L('Le compte est supprimé et ses sessions ouvertes sont fermées. Les fichiers ne sont pas touchés.', 'The account is deleted and its open sessions are closed. Files are not touched.')}</p>`, label: L('Supprimer', 'Delete'), danger: true })) {
      await call('users:delete', d.id);
      toast(L(`${u.name} supprimé`, `${u.name} deleted`));
    }
  },
  'new-group': () => openEdit('group', { name: '', description: '', mounts: [], limits: { ...emptyLimits(), maxSessions: null } }),
  'edit-group': (d) => openEdit('group', clone(S.state.groups.find((g) => g.id === d.id))),
  'delete-group': async (d) => {
    const g = S.state.groups.find((x) => x.id === d.id);
    if (await confirmModal({ title: L(`Supprimer le groupe ${g.name} ?`, `Delete group ${g.name}?`), text: `<p>${L('Les membres perdent les dossiers et limites hérités de ce groupe.', 'Members lose the folders and limits inherited from this group.')}</p>`, label: L('Supprimer', 'Delete'), danger: true })) {
      await call('groups:delete', d.id);
    }
  },
  'edit-tab': (d) => { S.edit.tab = d.tab; renderModal(); },
  'edit-cancel': () => { S.edit = null; renderModal(); },
  'edit-save': async () => {
    const { kind, obj } = S.edit;
    try {
      await api.call(kind === 'user' ? 'users:save' : 'groups:save', obj);
      toast(L(`${obj.name} enregistré`, `${obj.name} saved`));
      S.edit = null;
      renderModal();
      if (kind === 'user') loadDisk();
    } catch (e) {
      S.edit.error = e.message;
      renderModal();
    }
  },
  'add-mount': () => {
    const first = S.edit.obj.mounts.length === 0;
    S.edit.obj.mounts.push({ virtualPath: first ? '/' : NEW_MOUNT, localPath: '', perms: { list: true, read: true, write: false, delete: false, rename: false, mkdir: false } });
    renderModal();
  },
  'remove-mount': (d) => { S.edit.obj.mounts.splice(Number(d.index), 1); renderModal(); },
  'pick-folder': async (d) => {
    const p = await call('dialog:folder');
    if (!p) return;
    const m = S.edit.obj.mounts[Number(d.index)];
    m.localPath = p;
    if (m.virtualPath === NEW_MOUNT) m.virtualPath = '/' + p.split(/[\\/]/).filter(Boolean).pop().replace(/[:]/g, '');
    renderModal();
  },
  'perm-preset': (d) => {
    const m = S.edit.obj.mounts[Number(d.index)];
    const P = {
      ro: { list: true, read: true, write: false, delete: false, rename: false, mkdir: false },
      rw: { list: true, read: true, write: true, delete: true, rename: true, mkdir: true },
      drop: { list: true, read: false, write: true, delete: false, rename: false, mkdir: true },
    };
    m.perms = { ...P[d.preset] };
    renderModal();
  },

  'save-security': async () => {
    await call('security:save', S.securityDraft);
    toast(L('Sécurité enregistrée', 'Security saved'));
  },
  'save-settings': async () => {
    const r = await call('settings:save', S.settingsDraft);
    toast(r.restartNeeded ? L('Enregistré — redémarrez le serveur pour appliquer le réseau/TLS', 'Saved — restart the server to apply network/TLS') : L('Paramètres enregistrés', 'Settings saved'));
  },
  'pick-file': async (d) => {
    const p = await call('dialog:file');
    if (p) { S.settingsDraft[d.key] = p; render(); }
  },
  'regen-cert': async () => {
    if (await confirmModal({ title: L('Régénérer le certificat ?', 'Regenerate the certificate?'), text: `<p>${L("Les clients ayant mémorisé l'ancien certificat afficheront un avertissement à la prochaine connexion.", 'Clients that remembered the old certificate will show a warning at the next connection.')}</p>`, label: L('Régénérer', 'Regenerate') })) {
      await call('tls:regenerate');
      await refreshState();
      toast(L('Certificat régénéré', 'Certificate regenerated'));
    }
  },
  'open-data': () => call('open:dataDir'),
  'toggle-theme': () => setTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light'),
  'toggle-lang': () => setLang(LANG === 'en' ? 'fr' : 'en'),

  'service-install': async () => {
    const ok = await confirmModal({
      title: L(`${SVC.install} ?`, `${SVC.install}?`),
      text: SVC.confirm,
      label: L('Installer', 'Install'),
    });
    if (!ok) return;
    await call('service:install');
    toast(L('Service installé et démarré', 'Service installed and started'));
  },
  'service-uninstall': async () => {
    const ok = await confirmModal({
      title: L('Désinstaller le service ?', 'Uninstall the service?'),
      text: `<p>${L("Le service est arrêté et supprimé. Le serveur FTP reviendra dans l'application (configuration conservée).", 'The service is stopped and removed. The FTP server will move back into the application (configuration kept).')}</p>`,
      label: L('Désinstaller', 'Uninstall'),
      danger: true,
    });
    if (!ok) return;
    await call('service:uninstall');
    toast(L('Service désinstallé', 'Service uninstalled'));
  },
  'service-start': () => call('service:start').then(() => toast(L('Service démarré', 'Service started'))),
  'service-stop': async () => {
    if (await confirmModal({ title: L('Arrêter le service ?', 'Stop the service?'), text: `<p>${L('Toutes les sessions FTP seront fermées.', 'All FTP sessions will be closed.')}</p>`, label: L('Arrêter', 'Stop'), danger: true })) {
      await call('service:stop');
      toast(L('Service arrêté', 'Service stopped'));
    }
  },

  // ----- Import FileZilla
  'import-open': () => importOpen(),
  'ftptest-open': () => ftptestOpen(),
  'ftptest-close': () => ftptestClose(),
  'ftptest-start': async () => {
    const f = S.ftptest;
    f.error = '';
    f.log = [];
    f.results = [];
    try {
      await api.call('ftptest:start', { hosts: f.hosts, port: f.port, protocol: f.protocol });
    } catch (e) {
      f.error = e.message;
    }
    renderModal();
  },
  'ftptest-stop': () => api.call('ftptest:stop').catch(() => {}),
  'import-elevate': async () => {
    S.imp = { step: 'loading', text: L('Copie de la configuration FileZilla (autorisation administrateur)…', 'Copying the FileZilla configuration (administrator permission)…') };
    renderModal();
    try {
      const dir = await api.call('import:copyElevated');
      S.impCopied = true;
      await importPreview(dir);
    } catch (e) {
      S.imp = { step: 'error', error: e.message };
      renderModal();
    }
  },
  'import-pick': async () => {
    const dir = await call('dialog:folder');
    if (dir) await importPreview(dir);
  },
  'import-toggle': (d, el) => {
    if (el.checked) S.imp.selected.add(d.name); else S.imp.selected.delete(d.name);
    renderModal();
  },
  'import-overwrite': (_d, el) => { S.imp.overwrite = el.checked; renderModal(); },
  'import-network': (_d, el) => { S.imp.network = el.checked; renderModal(); },
  'login-item': async (_d, el) => {
    try {
      const v = await api.call('app:setLoginItem', el.checked);
      toast(v ? L("Icône affichée à l'ouverture de session", 'Icon shown at sign-in') : L("Icône non lancée à l'ouverture de session", 'Icon not launched at sign-in'));
    } catch (e) {
      el.checked = !el.checked;
      toast(e.message, 'error');
    }
  },
  'import-cancel': () => importClose(),
  'import-apply': async () => {
    const imp = S.imp;
    try {
      const r = await api.call('import:apply', imp.dir, { overwrite: imp.overwrite, users: [...imp.selected], network: imp.network });
      toast(L(
        `Import terminé : ${r.users} utilisateur(s), ${r.groups} groupe(s)${r.skipped.length ? `, ${r.skipped.length} ignoré(s) (existants)` : ''}${r.networkChanged.length ? ', réglages réseau repris' : ''}`,
        `Import complete: ${r.users} user(s), ${r.groups} group(s)${r.skipped.length ? `, ${r.skipped.length} skipped (existing)` : ''}${r.networkChanged.length ? ', network settings imported' : ''}`,
      ));
      if (r.restartNeeded) toast(L("Port d'écoute modifié : redémarrez le serveur (Paramètres) pour l'appliquer.", 'Listen port changed: restart the server (Settings) to apply it.'));
      importClose();
    } catch (e) {
      imp.error = e.message;
      renderModal();
    }
  },

  'search-logs': () => runLogQuery(),
  'export-logs': async () => {
    const r = await call('audit:export', logQuery());
    if (r) toast(L(`${r.count} événement(s) exporté(s)`, `${r.count} event(s) exported`));
  },
};

document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-action]');
  if (!el) return;
  if (el.dataset.action === 'modal-backdrop' && ev.target !== el) return;
  const fn = ACTIONS[el.dataset.action];
  if (fn) Promise.resolve(fn(el.dataset, el)).catch(() => {});
});

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') {
    if (S.modal) ACTIONS['modal-cancel']();
    else if (S.ftptest) ftptestClose();
    else if (S.imp) importClose();
    else if (S.edit) ACTIONS['edit-cancel']();
  }
  if (ev.key === 'Enter' && ev.target.dataset && ev.target.dataset.log) runLogQuery();
});

// Liaison des champs de formulaire
function onField(ev) {
  const el = ev.target;
  const ds = el.dataset;
  if (S.ftptest && ds.ft) { S.ftptest[ds.ft] = el.value; return; }
  if (S.edit) {
    const o = S.edit.obj;
    if (ds.bind) {
      let v = el.type === 'checkbox' ? el.checked : el.value;
      if (el.type === 'number') v = el.value === '' ? (ds.nullable ? null : 0) : Number(el.value);
      setPath(o, ds.bind, v);
      if (el.type === 'checkbox' && ds.bind === 'limits.allowedHours.enabled') renderModal();
    } else if (ds.group) {
      o.groups = el.checked ? [...new Set([...o.groups, ds.group])] : o.groups.filter((g) => g !== ds.group);
    } else if (ds.day) {
      const h = o.limits.allowedHours;
      const d = Number(ds.day);
      h.days = el.checked ? [...new Set([...h.days, d])] : h.days.filter((x) => x !== d);
    } else if (ds.bindLines) {
      o[ds.bindLines] = el.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    }
    return;
  }
  if (ds.set) {
    S.settingsDraft[ds.set] = el.type === 'checkbox' ? el.checked : el.value;
    if (ds.set === 'tlsMode' && ev.type === 'change') render();
  } else if (ds.sec) {
    const v = el.type === 'checkbox' ? el.checked : Number(el.value);
    setPath(S.securityDraft, ds.sec, v);
  } else if (ds.secLines) {
    S.securityDraft[ds.secLines] = el.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  } else if (ds.log) {
    S.logs.filter[ds.log] = el.value;
  }
}
document.addEventListener('input', onField);
document.addEventListener('change', onField);

// ============================================================ données
function logQuery() {
  const f = S.logs.filter;
  return { from: f.from, to: f.to, type: EV_CATEGORIES[f.category].types || undefined, user: f.user || undefined, ip: f.ip || undefined, text: f.text || undefined, limit: 2000 };
}

async function runLogQuery() {
  S.logs.rows = null;
  if (S.page === 'logs') render();
  S.logs.rows = await call('audit:query', logQuery()).catch(() => []);
  if (S.page === 'logs') render();
}

async function loadStats() {
  S.stats = await api.call('stats');
  if (!S.live.length) S.live = S.stats.recent;
  if ((S.page === 'dashboard' || S.page === 'users') && !S.edit && !S.modal) render();
}

async function loadDisk() {
  for (const u of S.state.users) {
    if (!u.limits.quotaMB) continue;
    S.diskUsage[u.id] = await api.call('users:disk', u.id).catch(() => undefined);
  }
  if (S.page === 'users' && !S.edit) render();
}

async function refreshState() {
  S.state = await api.call('state');
  if (S.state.offline) return;
  // La langue de référence est celle de la configuration (partagée avec le service)
  const lang = S.state.settings.lang;
  if ((lang === 'fr' || lang === 'en') && lang !== LANG) {
    try { localStorage.setItem('lang', lang); } catch { /* ignoré */ }
    api.call('app:reload');
    return new Promise(() => {}); // rechargement en cours
  }
  if (S.securityDraft === null) S.securityDraft = clone(S.state.security);
  if (S.settingsDraft === null) S.settingsDraft = clone(S.state.settings);
}

api.on('tick', (t) => {
  S.sessions = t.sessions;
  S.rate.push(t.rate);
  if (S.rate.length > LIVE_N) S.rate.shift();
  if (S.state) S.state.status = t.status;
  renderNav();
  renderServerPill();
  if (S.page === 'dashboard') {
    const tiles = $('#tiles');
    if (tiles) tiles.innerHTML = dashTiles();
    drawLiveChart();
  } else if (S.page === 'sessions') {
    const box = $('#sessions-table');
    if (box) box.innerHTML = sessionsTable();
  }
});

api.on('audit', (e) => {
  S.live.unshift(e);
  if (S.live.length > 200) S.live.pop();
  const box = $('#live-events');
  if (box) box.innerHTML = S.live.slice(0, 40).map(eventRow).join('');
});

api.on('state', (st) => {
  const wasOffline = S.state && S.state.offline;
  S.state = st;
  if (st.offline || wasOffline) {
    if (!st.offline) { S.settingsDraft = clone(st.settings); S.securityDraft = clone(st.security); }
    render();
    return;
  }
  // Ne pas écraser un formulaire en cours d'édition
  if (['users', 'groups', 'dashboard', 'settings'].includes(S.page)) render();
  else { renderNav(); renderServerPill(); }
  if (S.page === 'security') { S.securityDraft = clone(st.security); render(); }
});

api.on('toast', (t) => toast(t.text, t.kind));

api.on('ftptest', (e) => {
  const f = S.ftptest;
  if (!f) return;
  if (e.type === 'result') f.results.push(e);
  if (e.type === 'log' || e.type === 'end') {
    f.log.push(e);
    const box = $('#ft-log');
    if (box && e.type === 'log') {
      if (f.log.length === 1) box.innerHTML = '';
      box.insertAdjacentHTML('beforeend', ftLine(e));
      box.scrollTop = box.scrollHeight;
      return;
    }
  }
  renderModal();
});

let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (S.page === 'dashboard') { drawLiveChart(); drawDailyChart(); } }, 100);
});

setInterval(() => {
  if (S.state && !S.state.offline && (S.page === 'dashboard' || S.page === 'users')) {
    api.call('stats').then((s) => { S.stats = s; if (S.page === 'dashboard') drawDailyChart(); }, () => {});
  }
}, 10000);

// Point d'entrée pour la vérification automatisée (captures d'écran)
window.__nav = (p) => {
  if (/^theme[:-]/.test(p)) { setTheme(p.slice(6)); return; }
  S.edit = null;
  S.modal = null;
  if (p === 'user-edit') {
    nav('users');
    const u = S.state.users[0];
    if (u) { openEdit('user', { ...clone(u), password: '' }); S.edit.tab = 'mounts'; renderModal(); }
    return;
  }
  nav(p);
};

// ---------------------------------------------------------------- thème
function renderThemeToggle() {
  const light = document.documentElement.dataset.theme === 'light';
  // Le bouton indique le thème vers lequel il bascule
  $('#theme-toggle').innerHTML = light
    ? `<svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>${L('Mode sombre', 'Dark mode')}`
    : `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>${L('Mode clair', 'Light mode')}`;
}

// ---------------------------------------------------------------- langue
// Le bouton indique la langue vers laquelle il bascule. La langue est enregistrée dans la
// configuration (réponses FTP, journal, zone de notification), puis l'interface est rechargée.
function renderLangToggle() {
  $('#lang-toggle').innerHTML = `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>${LANG === 'en' ? 'Français' : 'English'}`;
  $('#lang-toggle').title = L('Langue de l’interface et des messages du serveur', 'Language of the interface and server messages');
  $('#brand-sub').textContent = L("Console d'administration", 'Administration console');
}

async function setLang(l) {
  if (S.state && !S.state.offline) await call('settings:save', { lang: l });
  try { localStorage.setItem('lang', l); } catch { /* ignoré */ }
  await call('app:reload');
}

function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('theme', t); } catch { /* ignoré */ }
  renderThemeToggle();
  api.call('app:setTheme', t).catch(() => {});
  if (S.page === 'dashboard') { drawLiveChart(); drawDailyChart(); }
}

(async () => {
  renderThemeToggle();
  renderLangToggle();
  api.call('app:setTheme', document.documentElement.dataset.theme).catch(() => {});
  await refreshState();
  nav('dashboard');
})();
