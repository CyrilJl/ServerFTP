'use strict';
/* global api */

// ============================================================ utilitaires
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function fmtBytes(n, dec = 1) {
  n = Number(n) || 0;
  const u = ['o', 'Ko', 'Mo', 'Go', 'To'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${i === 0 ? n : n.toFixed(n >= 100 ? 0 : dec)} ${u[i]}`.replace('.', ',');
}
const fmtRate = (n) => `${fmtBytes(n)}/s`;
function fmtDur(ms) {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${String(s % 60).padStart(2, '0')}`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ${String(m % 60).padStart(2, '0')}`;
  return `${Math.floor(h / 24)} j ${h % 24} h`;
}
const fmtTime = (ts) => new Date(ts).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const fmtDateTime = (ts) => new Date(ts).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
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
  dashboard: { title: 'Tableau de bord', icon: 'dashboard' },
  sessions: { title: 'Sessions', icon: 'sessions' },
  users: { title: 'Utilisateurs', icon: 'users' },
  groups: { title: 'Groupes', icon: 'groups' },
  security: { title: 'Sécurité', icon: 'shield' },
  logs: { title: 'Journal', icon: 'logs' },
  settings: { title: 'Paramètres', icon: 'settings' },
};

// ============================================================ événements serveur
const EV = {
  connect: { i: 'login', c: '', t: (e) => `Connexion depuis ${e.ip}` },
  login: { i: 'login', c: 'good', t: (e) => `${e.user} s'est connecté${e.message === 'TLS' ? ' (TLS)' : ''}` },
  login_failed: { i: 'lock', c: 'bad', t: (e) => `Échec d'identification : ${e.user || '?'}` },
  login_denied: { i: 'lock', c: 'warn', t: (e) => `Connexion refusée : ${e.user || '?'}` },
  disconnect: { i: 'kick', c: '', t: (e) => `${e.user || e.ip} déconnecté` },
  download: { i: 'down', c: 'down', t: (e) => `${e.user} a téléchargé ${e.path}` },
  upload: { i: 'up', c: 'up', t: (e) => `${e.user} a envoyé ${e.path}` },
  delete: { i: 'trash', c: 'warn', t: (e) => `${e.user} a supprimé ${e.path}` },
  rmdir: { i: 'trash', c: 'warn', t: (e) => `${e.user} a supprimé le dossier ${e.path}` },
  mkdir: { i: 'folder', c: '', t: (e) => `${e.user} a créé ${e.path}` },
  rename: { i: 'rename', c: '', t: (e) => `${e.user} a renommé ${e.path} → ${e.target}` },
  ban: { i: 'ban', c: 'bad', t: (e) => `IP bannie : ${e.ip}` },
  unban: { i: 'shield', c: 'good', t: (e) => `IP débannie : ${e.ip}` },
  rejected: { i: 'ban', c: 'bad', t: (e) => `Connexion rejetée : ${e.ip}` },
  kick: { i: 'kick', c: 'warn', t: (e) => `Session fermée : ${e.user || e.ip}` },
  limit: { i: 'alert', c: 'warn', t: (e) => `Limite atteinte : ${e.user}` },
  security: { i: 'shield', c: 'bad', t: (e) => `Alerte sécurité : ${e.ip}` },
  error: { i: 'alert', c: 'bad', t: () => 'Erreur serveur' },
  server_start: { i: 'play', c: 'good', t: () => 'Serveur démarré' },
  server_stop: { i: 'stop', c: 'warn', t: () => 'Serveur arrêté' },
};
const EV_CATEGORIES = {
  '': { label: 'Tous les événements', types: null },
  transfers: { label: 'Transferts', types: 'upload,download' },
  connections: { label: 'Connexions', types: 'connect,login,login_failed,login_denied,disconnect,kick' },
  files: { label: 'Opérations fichiers', types: 'delete,rmdir,mkdir,rename' },
  security: { label: 'Sécurité', types: 'login_failed,login_denied,ban,unban,rejected,security,limit,kick' },
  server: { label: 'Serveur & erreurs', types: 'server_start,server_stop,error' },
};

function evDetail(e) {
  const parts = [];
  if (e.bytes !== undefined) parts.push(fmtBytes(e.bytes));
  if (e.durationMs !== undefined && (e.type === 'upload' || e.type === 'download')) parts.push(fmtDur(e.durationMs));
  if (e.ok === false) parts.push('échec');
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
  const where = a.mode === 'service' ? 'Service Windows' : 'Application';
  if (S.state.offline) {
    $('#server-pill').innerHTML = `<div class="server-card"><div class="server-line"><span class="dot off"></span>Service injoignable</div>
      <div class="server-meta">${esc(SVC_LABEL[a.service && a.service.state] || '')}</div></div>`;
    return;
  }
  const s = S.state.status;
  $('#server-pill').innerHTML = `<div class="server-card">
    <div class="server-line"><span class="dot ${s.running ? 'on' : 'off'}"></span>${s.running ? 'Serveur en marche' : 'Serveur arrêté'}</div>
    <div class="server-meta">${where} · ${s.running ? `port ${s.port} · ${fmtDur(Date.now() - s.startedAt)}` : esc(s.lastError || 'aucune connexion acceptée')}</div>
    ${s.running
      ? `<button class="btn sm danger" style="width:100%;justify-content:center" data-action="server-stop">${icon('stop')}Arrêter</button>`
      : `<button class="btn sm good" style="width:100%;justify-content:center" data-action="server-start">${icon('play')}Démarrer</button>`}
  </div>`;
}

const SVC_LABEL = { absent: 'non installé', stopped: 'arrêté', starting: 'démarrage…', stopping: 'arrêt…', running: 'en marche', unknown: 'état inconnu' };

function renderOffline() {
  const a = S.state.app;
  const st = a.service.state;
  return `<div class="page-head"><div><h1>Service ServerFTP</h1><p>La console est connectée au service Windows, qui ne répond pas.</p></div></div>
  <div class="card" style="max-width:640px">
    <div class="server-line" style="font-size:15px;margin-bottom:8px"><span class="dot ${st === 'running' ? 'on' : 'off'}"></span>Service : ${esc(SVC_LABEL[st] || st)}</div>
    <p class="muted">${a.busy ? esc(a.busy) : st === 'running' ? "Le service tourne mais son API d'administration ne répond pas encore. Nouvelle tentative toutes les 2 secondes." : 'Démarrez le service pour reprendre le contrôle du serveur FTP.'}</p>
    <div class="btn-row" style="margin-top:14px">
      ${st !== 'running' ? `<button class="btn primary" data-action="service-start">${icon('play')}Démarrer le service</button>` : ''}
      <button class="btn danger" data-action="service-uninstall">${icon('trash')}Désinstaller le service</button>
      <button class="btn ghost" data-action="open-data">${icon('folder')}Journaux du service</button>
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
  { key: 'down', label: 'Sortant (téléchargements)', short: 'Sortant', color: 'var(--series-down)' },
  { key: 'up', label: 'Entrant (envois)', short: 'Entrant', color: 'var(--series-up)' },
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
  const L = 62, R = 12, T = 10, B = 24;
  const pw = W - L - R, ph = H - T - B;
  const data = S.rate.slice(-LIVE_N);
  const off = LIVE_N - data.length;
  const max = niceBytesMax(Math.max(1, ...data.map((d) => Math.max(d.up, d.down))));
  const x = (i) => L + ((i + off) / (LIVE_N - 1)) * pw;
  const y = (v) => T + ph - (v / max) * ph;
  let g = '';
  for (let k = 0; k <= 4; k++) {
    const v = (max * k) / 4;
    g += `<line class="grid-line" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>`;
    g += `<text class="axis-text" x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${fmtRate(v)}</text>`;
  }
  for (let m = 5; m >= 0; m--) {
    const xx = L + ((LIVE_N - 1 - m * 60) / (LIVE_N - 1)) * pw;
    g += `<text class="axis-text" x="${xx}" y="${H - 6}" text-anchor="${m === 0 ? 'end' : m === 5 ? 'start' : 'middle'}">${m === 0 ? 'maintenant' : `-${m} min`}</text>`;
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
    const hx = L + (hi / (LIVE_N - 1)) * pw;
    hover = `<line class="crosshair" x1="${hx}" x2="${hx}" y1="${T}" y2="${T + ph}"/>` +
      SERIES.map((s) => `<circle cx="${hx}" cy="${y(d[s.key])}" r="4.5" fill="${s.color}" stroke="var(--panel)" stroke-width="2"/>`).join('');
    const left = hx + 170 > W ? hx - 178 : hx + 12;
    tip = `<div class="tooltip" style="left:${left}px;top:${T + 8}px"><div class="tt-title">${fmtTime(d.t)}</div>
      ${SERIES.map((s) => `<div class="tt-row"><i class="swatch" style="background:${s.color}"></i>${s.short}<b>${fmtRate(d[s.key])}</b></div>`).join('')}</div>`;
  }
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}">${g}${lines}${hover}
    <rect x="${L}" y="${T}" width="${pw}" height="${ph}" fill="transparent" data-hit="live"/></svg>${tip}`;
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
  const L = 56, R = 8, T = 10, B = 24;
  const pw = W - L - R, ph = H - T - B;
  const data = S.stats.daily;
  const max = niceBytesMax(Math.max(1, ...data.map((d) => Math.max(d.up, d.down))));
  const y = (v) => T + ph - (v / max) * ph;
  const gw = pw / data.length;
  const bw = Math.max(2, Math.min(14, (gw - 6) / 2 - 1));
  let g = '';
  for (let k = 0; k <= 4; k++) {
    const v = (max * k) / 4;
    g += `<line class="grid-line" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>`;
    g += `<text class="axis-text" x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${fmtBytes(v, 0)}</text>`;
  }
  let bars = '';
  data.forEach((d, i) => {
    const cx = L + gw * i + gw / 2;
    bars += `<path d="${topRoundedRect(cx - bw - 1, y(d.down), bw, ph + T - y(d.down), 3)}" fill="var(--series-down)"/>`;
    bars += `<path d="${topRoundedRect(cx + 1, y(d.up), bw, ph + T - y(d.up), 3)}" fill="var(--series-up)"/>`;
    if (i % 5 === 4 || i === data.length - 1) {
      g += `<text class="axis-text" x="${cx}" y="${H - 6}" text-anchor="middle">${d.day.slice(8)}/${d.day.slice(5, 7)}</text>`;
    }
    if (S.dailyHover === i) bars = `<rect x="${L + gw * i}" y="${T}" width="${gw}" height="${ph}" fill="var(--chart-hover)"/>` + bars;
  });
  let tip = '';
  const d = data[S.dailyHover];
  if (d) {
    const cx = L + gw * S.dailyHover + gw / 2;
    const left = cx + 180 > W ? cx - 190 : cx + 14;
    tip = `<div class="tooltip" style="left:${left}px;top:${T + 8}px"><div class="tt-title">${new Date(d.day + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
      ${SERIES.map((s) => `<div class="tt-row"><i class="swatch" style="background:${s.color}"></i>${s.short}<b>${fmtBytes(d[s.key])}</b></div>`).join('')}
      <div class="tt-row muted">Fichiers transférés<b>${d.files}</b></div></div>`;
  }
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}">${g}${bars}
    <rect x="${L}" y="${T}" width="${pw}" height="${ph}" fill="transparent" data-hit="daily"/></svg>${tip}`;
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
    <div class="card tile"><div class="tile-label"><span class="dot ${st.running ? 'on' : 'off'}"></span>Serveur</div>
      <div class="tile-value">${st.running ? 'En marche' : 'Arrêté'}</div>
      <div class="tile-foot">${st.running ? `${esc(st.host)}:${st.port} · TLS ${S.state.settings.tlsMode === 'off' ? 'désactivé' : S.state.settings.tlsMode === 'require' ? 'obligatoire' : 'optionnel'}` : esc(st.lastError || '—')}</div></div>
    <div class="card tile"><div class="tile-label">Sessions actives</div>
      <div class="tile-value">${S.sessions.length}</div>
      <div class="tile-foot">${authed} identifiée(s) · ${transfers} transfert(s)</div></div>
    <div class="card tile"><div class="tile-label"><i class="swatch" style="background:var(--series-down)"></i>Débit sortant</div>
      <div class="tile-value">${fmtRate(avg('down')).replace(/ (\S+)$/, '<small>$1</small>')}</div>
      <div class="tile-foot">Aujourd'hui : ${fmtBytes(today.down)}</div></div>
    <div class="card tile"><div class="tile-label"><i class="swatch" style="background:var(--series-up)"></i>Débit entrant</div>
      <div class="tile-value">${fmtRate(avg('up')).replace(/ (\S+)$/, '<small>$1</small>')}</div>
      <div class="tile-foot">Aujourd'hui : ${fmtBytes(today.up)}</div></div>
    <div class="card tile"><div class="tile-label">Fichiers transférés</div>
      <div class="tile-value">${today.files}</div>
      <div class="tile-foot">aujourd'hui</div></div>
    <div class="card tile"><div class="tile-label">IP bannies</div>
      <div class="tile-value">${S.state.bans.length}</div>
      <div class="tile-foot">${S.state.security.bruteforce.enabled ? `auto après ${S.state.security.bruteforce.maxFailures} échecs` : 'anti-bruteforce désactivé'}</div></div>`;
}

RENDER.dashboard = () => {
  const by = S.stats ? S.stats.byUser.sort((a, b) => b.down + b.up - (a.down + a.up)).slice(0, 8) : [];
  return `
  <div class="page-head"><div><h1>Tableau de bord</h1><p>Activité du serveur en temps réel</p></div></div>
  <div class="grid tiles" id="tiles">${dashTiles()}</div>
  <div class="grid cols-2">
    <div class="card"><div class="card-head"><h2>Débit en temps réel</h2><span class="sub">5 dernières minutes</span><span class="spacer"></span>${legend()}</div>
      <div class="chart" id="live-chart"></div></div>
    <div class="card"><div class="card-head"><h2>Activité récente</h2><span class="spacer"></span><button class="btn sm ghost" data-action="nav" data-page="logs">Journal complet</button></div>
      <div class="events" id="live-events">${S.live.length ? S.live.slice(0, 40).map(eventRow).join('') : `<div class="empty">${icon('logs')}Aucun événement pour l'instant</div>`}</div></div>
    <div class="card"><div class="card-head"><h2>Volume par jour</h2><span class="sub">30 derniers jours</span><span class="spacer"></span>${legend()}</div>
      <div class="chart" id="daily-chart"></div></div>
    <div class="card flush"><div class="card-head"><h2>Utilisateurs les plus actifs</h2><span class="sub">aujourd'hui</span></div>
      <div class="table-wrap"><table><thead><tr><th>Utilisateur</th><th class="num">Sortant</th><th class="num">Entrant</th><th class="num">Fichiers</th></tr></thead><tbody>
      ${by.length ? by.map((u) => `<tr><td><div class="user-cell">${avatar(u.user)}${esc(u.user)}</div></td><td class="num">${fmtBytes(u.down)}</td><td class="num">${fmtBytes(u.up)}</td><td class="num">${u.files}</td></tr>`).join('')
        : '<tr><td colspan="4" class="empty">Aucun transfert aujourd\'hui</td></tr>'}
      </tbody></table></div></div>
  </div>`;
};
AFTER.dashboard = () => { drawLiveChart(); drawDailyChart(); };

function sessionsTable() {
  if (!S.sessions.length) return `<div class="empty">${icon('sessions')}Aucune session ouverte</div>`;
  return `<div class="table-wrap"><table><thead><tr>
    <th>Utilisateur / adresse</th><th>Connexion</th><th>Dossier / commande</th><th>Transfert en cours</th><th class="num">Volume session</th><th></th></tr></thead><tbody>
    ${S.sessions.map((s) => {
      const t = s.transfer;
      const pct = t && t.size ? Math.min(100, (t.bytes / t.size) * 100) : null;
      return `<tr>
        <td><div class="user-cell">${avatar(s.user || '?')}<div><div>${s.user ? esc(s.user) : '<span class="muted">(non identifié)</span>'}</div><div class="muted mono" style="font-size:11.5px">${esc(s.ip)}:${s.port}</div></div></div></td>
        <td>${s.secure ? `<span class="badge good">${icon('lock')}TLS${s.prot === 'P' ? ' + données' : ''}</span>` : `<span class="badge warn">${icon('unlock')}En clair</span>`}
          <div class="muted" style="font-size:12px;margin-top:3px">depuis ${fmtDur(Date.now() - s.connectedAt)}</div></td>
        <td><div class="mono ellipsis" style="max-width:220px" title="${esc(s.cwd)}">${esc(s.cwd)}</div><div class="muted mono ellipsis" style="font-size:11.5px;max-width:220px" title="${esc(s.lastCommand)}">${esc(s.lastCommand)}</div></td>
        <td style="width:300px">${t ? `<div style="display:flex;align-items:center;gap:6px"><span class="badge ${t.dir === 'up' ? 'up' : 'info'}">${icon(t.dir)}${t.dir === 'up' ? 'Envoi' : 'Téléchargement'}</span><span class="mono ellipsis" style="max-width:150px" title="${esc(t.path)}">${esc(t.path.split('/').pop())}</span></div>
          <div class="progress ${t.dir === 'up' ? 'up' : ''}" style="margin-top:6px"><div style="width:${pct ?? 100}%;${pct === null ? 'opacity:.35' : ''}"></div></div>
          <div class="muted" style="font-size:12px;margin-top:3px;white-space:nowrap">${fmtBytes(t.bytes)}${t.size ? ` / ${fmtBytes(t.size)}` : ''} · ${fmtRate(t.speed)}</div>` : '<span class="muted">—</span>'}</td>
        <td class="num"><div>↓ ${fmtBytes(s.totalDown)}</div><div class="muted">↑ ${fmtBytes(s.totalUp)}</div></td>
        <td class="actions"><button class="btn sm icon" data-action="kick-session" data-id="${s.id}" title="Déconnecter la session">${icon('kick')}</button>
          <button class="btn sm danger icon" data-action="ban-ip" data-ip="${esc(s.ip)}" title="Bannir l'IP">${icon('ban')}</button></td>
      </tr>`;
    }).join('')}</tbody></table></div>`;
}

RENDER.sessions = () => `
  <div class="page-head"><div><h1>Sessions</h1><p>Connexions ouvertes, transferts en cours, actions immédiates</p></div></div>
  <div class="card flush" id="sessions-table">${sessionsTable()}</div>`;

function limitSummary(l) {
  const p = [];
  if (l.quotaMB) p.push(`quota ${fmtBytes(l.quotaMB * 1048576, 0)}`);
  if (l.downKBps) p.push(`↓ ${l.downKBps} Ko/s`);
  if (l.upKBps) p.push(`↑ ${l.upKBps} Ko/s`);
  if (l.dailyDownloadMB) p.push(`↓ ${l.dailyDownloadMB} Mo/j`);
  if (l.dailyUploadMB) p.push(`↑ ${l.dailyUploadMB} Mo/j`);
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
      <td>${!u.enabled ? '<span class="badge bad">Désactivé</span>' : online ? `<span class="badge good">En ligne · ${online}</span>` : '<span class="badge">Hors ligne</span>'}</td>
      <td><div class="chips">${gnames.map((n) => `<span class="badge info">${esc(n)}</span>`).join('') || '<span class="muted">—</span>'}</div></td>
      <td><div class="chips">${u.mounts.map((m) => `<span class="badge mono" title="${esc(m.localPath)}">${esc(m.virtualPath)}</span>`).join('') || '<span class="muted">via groupes</span>'}</div></td>
      <td>${lim.length ? `<div class="muted" style="font-size:12px">${esc(lim.join(' · '))}</div>` : '<span class="muted">hérite / illimité</span>'}
        ${pct !== null ? `<div style="display:flex;gap:8px;align-items:center;margin-top:5px"><div class="progress ${pct > 90 ? 'bad' : pct > 75 ? 'warn' : ''}" style="flex:1;min-width:80px"><div style="width:${Math.min(100, pct)}%"></div></div><span class="muted" style="font-size:11.5px">${Math.round(pct)} %</span></div>` : ''}</td>
      <td class="num">${us ? `<div>↓ ${fmtBytes(us.down)}</div><div class="muted">↑ ${fmtBytes(us.up)}</div>` : '<span class="muted">—</span>'}</td>
      <td class="actions">
        <button class="btn sm" data-action="edit-user" data-id="${u.id}">${icon('edit')}Modifier</button>
        ${online ? `<button class="btn sm icon" data-action="kick-user" data-id="${u.id}" title="Déconnecter toutes ses sessions">${icon('kick')}</button>` : ''}
        <button class="btn sm danger icon" data-action="delete-user" data-id="${u.id}" title="Supprimer">${icon('trash')}</button></td></tr>`;
  });
  return `
  <div class="page-head"><div><h1>Utilisateurs</h1><p>Comptes, dossiers accessibles, quotas et restrictions</p></div><span class="spacer"></span>
    <button class="btn" data-action="import-open">${icon('export')}Importer depuis FileZilla</button>
    <button class="btn primary" data-action="new-user">${icon('plus')}Nouvel utilisateur</button></div>
  <div class="card flush">${users.length ? `<div class="table-wrap"><table><thead><tr><th>Utilisateur</th><th>Statut</th><th>Groupes</th><th>Dossiers</th><th>Limites</th><th class="num">Aujourd'hui</th><th></th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`
    : `<div class="empty">${icon('users')}Aucun utilisateur. Créez le premier compte pour autoriser des connexions.</div>`}</div>`;
};

RENDER.groups = () => {
  const { groups, users } = S.state;
  return `
  <div class="page-head"><div><h1>Groupes</h1><p>Dossiers et limites partagés ; les réglages d'un utilisateur priment sur ceux de ses groupes</p></div><span class="spacer"></span>
    <button class="btn primary" data-action="new-group">${icon('plus')}Nouveau groupe</button></div>
  <div class="card flush">${groups.length ? `<div class="table-wrap"><table><thead><tr><th>Groupe</th><th>Membres</th><th>Dossiers</th><th>Limites</th><th></th></tr></thead><tbody>
    ${groups.map((g) => {
      const members = users.filter((u) => u.groups.includes(g.id));
      return `<tr><td><div style="font-weight:600">${esc(g.name)}</div><div class="muted" style="font-size:12px">${esc(g.description)}</div></td>
        <td><div class="chips">${members.map((u) => `<span class="badge">${esc(u.name)}</span>`).join('') || '<span class="muted">aucun</span>'}</div></td>
        <td><div class="chips">${g.mounts.map((m) => `<span class="badge mono" title="${esc(m.localPath)}">${esc(m.virtualPath)}</span>`).join('') || '<span class="muted">—</span>'}</div></td>
        <td class="muted" style="font-size:12px">${esc(limitSummary(g.limits).join(' · ') || 'illimité')}</td>
        <td class="actions"><button class="btn sm" data-action="edit-group" data-id="${g.id}">${icon('edit')}Modifier</button>
          <button class="btn sm danger icon" data-action="delete-group" data-id="${g.id}">${icon('trash')}</button></td></tr>`;
    }).join('')}</tbody></table></div>` : `<div class="empty">${icon('groups')}Aucun groupe</div>`}</div>`;
};

RENDER.security = () => {
  const d = S.securityDraft;
  const bans = S.state.bans;
  return `
  <div class="page-head"><div><h1>Sécurité</h1><p>Filtrage IP, protection contre les attaques par force brute, bannissements</p></div><span class="spacer"></span>
    <button class="btn primary" data-action="save-security">Enregistrer</button></div>
  <div class="grid cols-2">
    <div class="card">
      <div class="section-title">Filtrage des adresses</div>
      <div class="form-grid">
        <label class="field">Liste blanche <span class="hint">Si non vide, seules ces adresses peuvent se connecter. Une IP ou un CIDR par ligne (ex. 192.168.1.0/24).</span>
          <textarea rows="7" data-sec-lines="allowList">${esc(d.allowList.join('\n'))}</textarea></label>
        <label class="field">Liste noire <span class="hint">Toujours refusées. Une IP ou un CIDR par ligne.</span>
          <textarea rows="7" data-sec-lines="denyList">${esc(d.denyList.join('\n'))}</textarea></label>
      </div>
      <div class="section-title">Anti-bruteforce</div>
      <label class="switch" style="margin-bottom:14px"><input type="checkbox" data-sec="bruteforce.enabled" ${d.bruteforce.enabled ? 'checked' : ''}>Bannir automatiquement les adresses qui échouent à s'identifier</label>
      <div class="form-grid">
        <label class="field">Échecs tolérés<input type="number" min="1" data-sec="bruteforce.maxFailures" value="${d.bruteforce.maxFailures}"></label>
        <label class="field">Sur une fenêtre de (min)<input type="number" min="1" data-sec="bruteforce.windowMin" value="${d.bruteforce.windowMin}"></label>
        <label class="field">Durée du bannissement (min)<input type="number" min="0" data-sec="bruteforce.banMin" value="${d.bruteforce.banMin}"><span class="hint">0 = permanent</span></label>
      </div>
    </div>
    <div class="card flush">
      <div class="card-head"><h2>Adresses bannies</h2><span class="sub">${bans.length}</span><span class="spacer"></span><button class="btn sm" data-action="ban-ip" data-ip="">${icon('ban')}Bannir une adresse</button></div>
      ${bans.length ? `<div class="table-wrap"><table><thead><tr><th>Adresse</th><th>Motif</th><th>Jusqu'à</th><th></th></tr></thead><tbody>
        ${bans.map((b) => `<tr><td class="mono">${esc(b.ip)}</td><td class="muted">${esc(b.reason)}</td><td class="muted">${b.until ? fmtDateTime(b.until) : 'permanent'}</td>
          <td class="actions"><button class="btn sm" data-action="unban" data-ip="${esc(b.ip)}">Débannir</button></td></tr>`).join('')}
      </tbody></table></div>` : `<div class="empty">${icon('shield')}Aucune adresse bannie</div>`}
    </div>
  </div>`;
};

RENDER.logs = () => {
  const f = S.logs.filter;
  const rows = S.logs.rows;
  return `
  <div class="page-head"><div><h1>Journal d'audit</h1><p>Toutes les connexions, transferts et opérations, conservés ${S.state.settings.logRetentionDays} jours</p></div><span class="spacer"></span>
    <button class="btn" data-action="export-logs">${icon('export')}Exporter CSV</button></div>
  <div class="filters">
    <label class="field">Du<input type="date" data-log="from" value="${f.from}"></label>
    <label class="field">Au<input type="date" data-log="to" value="${f.to}"></label>
    <label class="field">Catégorie<select data-log="category">${Object.entries(EV_CATEGORIES).map(([k, c]) => `<option value="${k}" ${f.category === k ? 'selected' : ''}>${c.label}</option>`).join('')}</select></label>
    <label class="field">Utilisateur<select data-log="user"><option value="">Tous</option>${S.state.users.map((u) => `<option ${f.user === u.name ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>
    <label class="field">Adresse IP<input type="text" data-log="ip" value="${esc(f.ip)}" placeholder="ex. 192.168."></label>
    <label class="field" style="flex:1">Recherche<input type="text" data-log="text" value="${esc(f.text)}" placeholder="nom de fichier, message…"></label>
    <button class="btn primary" data-action="search-logs">${icon('search')}Rechercher</button>
  </div>
  <div class="card flush">${rows === null ? '<div class="empty">Chargement…</div>' : rows.length ? `
    <div class="table-wrap" style="max-height:calc(100vh - 290px)"><table><thead><tr><th>Date</th><th>Événement</th><th>Utilisateur</th><th>Adresse</th><th>Chemin</th><th class="num">Taille</th><th class="num">Durée</th><th>Détail</th></tr></thead><tbody>
    ${rows.map((e) => {
      const d = EV[e.type] || { i: 'info', c: '' };
      return `<tr><td class="muted" style="white-space:nowrap">${fmtDateTime(e.ts)}</td>
        <td><span style="display:inline-flex;align-items:center;gap:8px;white-space:nowrap"><span class="ev-icon ${d.c}" style="width:22px;height:22px">${icon(d.i)}</span>${esc(e.type)}</span></td>
        <td>${esc(e.user || '')}</td><td class="mono">${esc(e.ip || '')}</td>
        <td class="mono ellipsis" title="${esc(e.path || '')}${e.target ? ' → ' + esc(e.target) : ''}">${esc(e.path || '')}${e.target ? ' → ' + esc(e.target) : ''}</td>
        <td class="num">${e.bytes !== undefined ? fmtBytes(e.bytes) : ''}</td>
        <td class="num muted">${e.durationMs !== undefined ? fmtDur(e.durationMs) : ''}</td>
        <td>${e.ok === false ? '<span class="badge bad">échec</span> ' : ''}<span class="muted">${esc(e.message || '')}</span></td></tr>`;
    }).join('')}</tbody></table></div>
    <div class="muted" style="padding:10px 14px;font-size:12px">${rows.length} événement(s)${rows.length >= 2000 ? ' — limité aux 2000 plus récents, affinez les filtres ou exportez' : ''}</div>`
    : `<div class="empty">${icon('logs')}Aucun événement pour ces critères</div>`}</div>`;
};

function serviceCard() {
  const a = S.state.app;
  const st = a.service.state;
  const busy = a.busy ? `<div class="callout">${icon('clock')}${esc(a.busy)} — validez l'invite Windows (UAC) si elle apparaît.</div>` : '';
  if (a.mode === 'local') {
    return `<div class="card" style="margin-bottom:14px"><div class="card-head"><h2>Exécution</h2><span class="badge warn">Dans l'application</span></div>
      ${busy}
      <p class="muted" style="margin:0 0 12px">Le serveur FTP tourne dans cette fenêtre : il s'arrête si l'application est quittée ou si la session Windows est fermée.
      En service Windows, il démarre avec la machine, sans session ouverte ; cette console sert alors uniquement à l'administrer.</p>
      <button class="btn primary" data-action="service-install" ${a.busy ? 'disabled' : ''}>${icon('power')}Installer comme service Windows</button>
      <span class="muted" style="font-size:12px;margin-left:10px">Demande une autorisation administrateur.${a.packaged ? '' : ' Mode développement : le service exécutera les fichiers de ce dossier.'}</span></div>`;
  }
  return `<div class="card" style="margin-bottom:14px"><div class="card-head"><h2>Exécution</h2><span class="badge ${st === 'running' ? 'good' : 'warn'}">Service Windows · ${esc(SVC_LABEL[st] || st)}</span></div>
    ${busy}
    <p class="muted" style="margin:0 0 12px">Le serveur tourne dans le service « ServerFTP » (compte SYSTEM, démarrage automatique). Fermer cette console ne l'arrête pas.</p>
    <div class="btn-row">
      ${st === 'running' ? `<button class="btn" data-action="service-stop">${icon('stop')}Arrêter le service</button>` : `<button class="btn primary" data-action="service-start">${icon('play')}Démarrer le service</button>`}
      <button class="btn danger" data-action="service-uninstall" ${a.busy ? 'disabled' : ''}>${icon('trash')}Désinstaller le service</button>
    </div></div>`;
}

function consoleCard() {
  const a = S.state.app;
  return `<div class="card" style="margin-bottom:14px"><div class="card-head"><h2>Console</h2></div>
    <label class="switch"><input type="checkbox" data-action="login-item" ${a.loginItem ? 'checked' : ''} ${a.packaged ? '' : 'disabled'}>
      Afficher l'icône ServerFTP dans la zone de notification à l'ouverture de session (sans ouvrir la fenêtre)</label>
    <div class="muted" style="font-size:12px;margin-top:6px">${a.packaged
      ? (a.mode === 'service' ? 'Le serveur FTP, lui, démarre avec Windows grâce au service, même sans session ouverte.' : 'Pour que le serveur démarre avec Windows sans session ouverte, installez-le comme service ci-dessus.')
      : 'Disponible dans la version installée.'} Fermer la fenêtre la réduit dans la zone de notification.</div></div>`;
}

RENDER.settings = () => {
  const d = S.settingsDraft;
  const tls = S.state.status.tls;
  const fld = (k, label, type = 'text', hint = '', attrs = '') => `<label class="field">${label}<input type="${type}" data-set="${k}" value="${esc(d[k])}" ${attrs}>${hint ? `<span class="hint">${hint}</span>` : ''}</label>`;
  return `
  <div class="page-head"><div><h1>Paramètres</h1><p>Réseau, chiffrement et comportement du serveur</p></div><span class="spacer"></span>
    ${S.state.status.running ? `<button class="btn" data-action="server-restart">${icon('restart')}Redémarrer le serveur</button>` : ''}
    <button class="btn primary" data-action="save-settings">Enregistrer</button></div>
  ${serviceCard()}
  ${consoleCard()}
  <div class="grid cols-2">
    <div class="card">
      <div class="section-title">Réseau</div>
      <div class="form-grid">
        ${fld('host', 'Adresse d\'écoute', 'text', '0.0.0.0 = toutes les interfaces')}
        ${fld('port', 'Port de contrôle', 'number', 'Standard : 21', 'min="1" max="65535"')}
        ${fld('pasvMin', 'Ports passifs — début', 'number', 'À ouvrir dans le pare-feu / routeur', 'min="1024" max="65535"')}
        ${fld('pasvMax', 'Ports passifs — fin', 'number', '', 'min="1024" max="65535"')}
        ${fld('publicIp', 'IP publique (NAT)', 'text', 'Annoncée aux clients externes en mode passif. Vide = IP locale.')}
        ${fld('banner', 'Message d\'accueil')}
      </div>
      <label class="switch" style="margin-top:16px"><input type="checkbox" data-set="allowActiveMode" ${d.allowActiveMode ? 'checked' : ''}>Autoriser le mode actif (PORT/EPRT) — uniquement vers l'IP du client</label>
      <div class="section-title">Sessions</div>
      <div class="form-grid">
        ${fld('maxSessions', 'Sessions simultanées max (serveur)', 'number', '', 'min="1"')}
        ${fld('idleTimeoutSec', 'Déconnexion après inactivité (s)', 'number', '0 = jamais', 'min="0"')}
        ${fld('logRetentionDays', 'Conservation du journal (jours)', 'number', '0 = illimitée', 'min="0"')}
      </div>
      <div class="section-title">Application</div>
      <div style="display:flex;flex-direction:column;gap:12px">
        <label class="switch"><input type="checkbox" data-set="autostart" ${d.autostart ? 'checked' : ''}>Démarrer le serveur à l'ouverture de l'application</label>
        <label class="switch"><input type="checkbox" data-set="minimizeToTray" ${d.minimizeToTray ? 'checked' : ''}>Fermer la fenêtre réduit dans la zone de notification (le serveur continue)</label>
      </div>
    </div>
    <div class="card">
      <div class="section-title">Chiffrement FTPS (TLS explicite)</div>
      <label class="field" style="margin-bottom:14px">Mode<select data-set="tlsMode">
        <option value="off" ${d.tlsMode === 'off' ? 'selected' : ''}>Désactivé — FTP en clair uniquement</option>
        <option value="allow" ${d.tlsMode === 'allow' ? 'selected' : ''}>Optionnel — le client choisit</option>
        <option value="require" ${d.tlsMode === 'require' ? 'selected' : ''}>Obligatoire — identifiants et données chiffrés</option></select></label>
      ${d.tlsMode === 'allow' ? `<div class="callout warn">${icon('alert')}En mode optionnel, un client peut envoyer son mot de passe en clair.</div>` : ''}
      <div class="form-grid">
        <label class="field wide">Certificat (PEM)<div class="input-group"><input type="text" data-set="certFile" value="${esc(d.certFile)}" placeholder="vide = certificat auto-signé généré"><button class="btn" data-action="pick-file" data-key="certFile">${icon('folder')}</button></div></label>
        <label class="field wide">Clé privée (PEM)<div class="input-group"><input type="text" data-set="keyFile" value="${esc(d.keyFile)}"><button class="btn" data-action="pick-file" data-key="keyFile">${icon('folder')}</button></div></label>
      </div>
      ${tls ? `<div class="section-title">Certificat actif</div>
        <table><tbody>
          <tr><td class="muted">Sujet</td><td class="mono">${esc(tls.subject)}</td></tr>
          <tr><td class="muted">Validité</td><td>${esc(new Date(tls.validFrom).toLocaleDateString('fr-FR'))} → ${esc(new Date(tls.validTo).toLocaleDateString('fr-FR'))}</td></tr>
          <tr><td class="muted">Type</td><td>${tls.selfSigned ? '<span class="badge warn">auto-signé</span>' : '<span class="badge good">signé par une autorité</span>'}</td></tr>
          <tr><td class="muted">Empreinte SHA-256</td><td class="mono" style="font-size:11px;word-break:break-all">${esc(tls.fingerprint256)}</td></tr>
        </tbody></table>
        ${tls.source === 'auto-signé' ? `<div class="btn-row" style="margin-top:12px"><button class="btn sm" data-action="regen-cert">${icon('restart')}Régénérer le certificat auto-signé</button></div>` : ''}`
        : S.state.status.tlsError ? `<div class="callout warn">${icon('alert')}${esc(S.state.status.tlsError)}</div>` : '<div class="muted">Le certificat est chargé au démarrage du serveur.</div>'}
      <div class="section-title">Données</div>
      <div class="muted mono" style="font-size:12px;margin-bottom:10px;word-break:break-all">${esc(S.state.dataDir)}</div>
      <button class="btn sm" data-action="open-data">${icon('folder')}Ouvrir le dossier de données</button>
    </div>
  </div>`;
};

// ============================================================ modales
// ---------------------------------------------------------------- import FileZilla
async function importOpen() {
  S.imp = { step: 'loading', text: 'Recherche de FileZilla Server…' };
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
  S.imp = { step: 'loading', text: 'Lecture de la configuration…' };
  renderModal();
  try {
    const p = await api.call('import:preview', dir);
    S.imp = { step: 'preview', dir, preview: p, overwrite: false, network: !!networkDiff(p).length, selected: new Set(p.users.filter((u) => u.importable && !u.exists).map((u) => u.name)) };
  } catch (e) {
    S.imp = { step: 'error', error: e.message };
  }
  renderModal();
}

const NET_LABEL = { port: "Port d'écoute", pasv: 'Ports passifs', publicIp: 'IP publique' };

// Réglages réseau FileZilla différents des réglages actuels : [{ key, from, to }]
function networkDiff(p) {
  const n = p.network;
  const c = p.currentNetwork;
  if (!n) return [];
  const out = [];
  if (n.port !== undefined && n.port !== c.port) out.push({ key: 'port', from: c.port, to: n.port });
  if (n.pasvMin !== undefined && (n.pasvMin !== c.pasvMin || n.pasvMax !== c.pasvMax)) out.push({ key: 'pasv', from: `${c.pasvMin}-${c.pasvMax}`, to: `${n.pasvMin}-${n.pasvMax}` });
  if (n.publicIp !== undefined && n.publicIp !== c.publicIp) out.push({ key: 'publicIp', from: c.publicIp || '(aucune)', to: n.publicIp });
  return out;
}

function importClose() {
  if (S.impCopied) { api.call('import:cleanup').catch(() => {}); S.impCopied = false; }
  S.imp = null;
  renderModal();
  if (S.page === 'users') loadDisk();
}

function permShort(p) {
  if (p.write && p.mkdir) return 'lecture/écriture';
  if (p.write) return 'écriture sans sous-dossiers';
  return 'lecture seule';
}

function renderImportModal() {
  const imp = S.imp;
  let body = '';
  let foot = `<button class="btn ghost" data-action="import-cancel">Fermer</button>`;
  if (imp.step === 'loading') {
    body = `<div class="empty">${icon('clock')}${esc(imp.text)}</div>`;
  } else if (imp.step === 'error') {
    body = `<div class="callout warn">${icon('alert')}${esc(imp.error)}</div>
      <button class="btn" data-action="import-pick">${icon('folder')}Choisir le dossier de configuration…</button>`;
  } else if (imp.step === 'notFound') {
    body = `<p>Aucune configuration trouvée dans <span class="mono">${esc(imp.detect.dir)}</span>.</p>
      <p class="muted">Indiquez le dossier qui contient <span class="mono">users.xml</span> (FileZilla Server 1.x).</p>
      <button class="btn" data-action="import-pick">${icon('folder')}Choisir le dossier…</button>`;
  } else if (imp.step === 'needAdmin') {
    body = `<p>FileZilla Server est installé : <span class="mono">${esc(imp.detect.dir)}</span></p>
      <div class="callout">${icon('lock')}Ce dossier n'est lisible que par les administrateurs. ServerFTP va en copier <span class="mono">users.xml</span> et <span class="mono">groups.xml</span> le temps de l'import (copie supprimée ensuite).</div>
      <div class="btn-row"><button class="btn primary" data-action="import-elevate">${icon('shield')}Autoriser la lecture</button>
      <button class="btn ghost" data-action="import-pick">Choisir un autre dossier…</button></div>`;
  } else if (imp.step === 'preview') {
    const p = imp.preview;
    const n = imp.selected.size;
    body = `<p class="muted" style="margin-top:0">Source : <span class="mono">${esc(p.dir)}</span> · ${p.users.length} utilisateur(s), ${p.groups.length} groupe(s). Les mots de passe sont repris tels quels (empreintes), puis convertis au format ServerFTP à la première connexion.</p>
      ${p.missingFolders.length ? `<div class="callout warn">${icon('alert')}<div>${p.missingFolders.length} dossier(s) introuvable(s) sur ce poste : ${p.missingFolders.slice(0, 4).map((f) => `<span class="mono">${esc(f)}</span>`).join(', ')}${p.missingFolders.length > 4 ? '…' : ''}</div></div>` : ''}
      ${p.groups.length ? `<div class="section-title">Groupes</div><div class="chips">${p.groups.map((g) => `<span class="badge info" title="${esc(g.mounts.map((m) => `${m.virtualPath} → ${m.localPath}`).join('\n'))}">${esc(g.name)} · ${g.mounts.length} dossier(s)${g.exists ? ' · existe' : ''}</span>`).join('')}</div>` : ''}
      <div class="section-title">Utilisateurs</div>
      <div class="table-wrap" style="max-height:46vh"><table><thead><tr><th></th><th>Compte</th><th>Mot de passe</th><th>Dossiers</th><th>Remarques</th></tr></thead><tbody>
      ${p.users.map((u) => `<tr>
        <td><label class="check"><input type="checkbox" data-action="import-toggle" data-name="${esc(u.name)}" ${imp.selected.has(u.name) ? 'checked' : ''} ${u.importable ? '' : 'disabled'}></label></td>
        <td><div style="font-weight:600">${esc(u.name)}</div><div class="chips" style="margin-top:3px">${u.enabled ? '' : '<span class="badge bad">désactivé</span>'}${u.exists ? '<span class="badge warn">existe déjà</span>' : ''}${u.groups.map((g) => `<span class="badge info">${esc(g)}</span>`).join('')}</div></td>
        <td>${u.passwordHash === undefined && u.passwordKind ? `<span class="badge ${['PBKDF2-SHA256'].includes(u.passwordKind) ? 'good' : u.passwordKind === 'aucun' || u.passwordKind === 'compte Windows' ? 'bad' : 'warn'}">${esc(u.passwordKind)}</span>` : ''}</td>
        <td>${u.mounts.map((m) => `<div class="mono" style="font-size:12px" title="${esc(m.localPath)}">${esc(m.virtualPath)} <span class="muted">→ ${esc(m.localPath)}</span></div><div class="muted" style="font-size:11.5px">${permShort(m.perms)}</div>`).join('') || '<span class="muted">via groupes</span>'}</td>
        <td class="muted" style="font-size:12px;max-width:260px">${u.warnings.map((w) => `<div>• ${esc(w)}</div>`).join('')}</td></tr>`).join('')}
      </tbody></table></div>
      <label class="check" style="margin-top:14px"><input type="checkbox" data-action="import-overwrite" ${imp.overwrite ? 'checked' : ''}>Remplacer les comptes et groupes portant déjà le même nom</label>
      ${(() => {
        const diff = networkDiff(p);
        if (!p.network) return '<div class="muted" style="font-size:12px;margin-top:10px">Réglages réseau : settings.xml absent ou illisible, non repris.</div>';
        if (!diff.length) return '<div class="muted" style="font-size:12px;margin-top:10px">Réglages réseau : identiques à ceux de FileZilla.</div>';
        return `<div class="section-title">Réglages réseau de FileZilla</div>
          <table style="max-width:560px"><tbody>${diff.map((d) => `<tr><td class="muted">${NET_LABEL[d.key]}</td><td class="mono">${esc(d.from)}</td><td>→</td><td class="mono" style="font-weight:600">${esc(d.to)}</td></tr>`).join('')}</tbody></table>
          <label class="check" style="margin-top:10px"><input type="checkbox" data-action="import-network" ${imp.network ? 'checked' : ''}>Reprendre ces réglages (la redirection de ports de la box est faite pour eux)</label>`;
      })()}`;
    foot = `${imp.error ? `<span class="err">${esc(imp.error)}</span>` : ''}<button class="btn ghost" data-action="import-cancel">Annuler</button>
      <button class="btn primary" data-action="import-apply" ${n ? '' : 'disabled'}>Importer ${n} compte(s)</button>`;
  }
  return `<div class="modal-backdrop"><div class="modal" style="width:min(1060px, calc(100vw - 60px))">
    <div class="modal-head"><h2>Importer depuis FileZilla Server</h2></div>
    <div class="modal-body">${body}</div>
    <div class="modal-foot">${foot}</div></div></div>`;
}

function renderModal() {
  const root = $('#modal-root');
  if (S.imp) root.innerHTML = renderImportModal();
  else if (S.edit) root.innerHTML = renderEditModal();
  else if (S.modal) root.innerHTML = `<div class="modal-backdrop" data-action="modal-backdrop"><div class="modal small">${S.modal.html()}</div></div>`;
  else root.innerHTML = '';
}

const PERMS = [['list', 'Lister'], ['read', 'Télécharger'], ['write', 'Envoyer / écraser'], ['delete', 'Supprimer'], ['rename', 'Renommer'], ['mkdir', 'Créer des dossiers']];
const LIMITS = [
  ['quotaMB', 'Quota disque (Mo)', 'Taille max. des dossiers accessibles en écriture'],
  ['dailyDownloadMB', 'Téléchargement max / jour (Mo)', 'Volume sortant'],
  ['dailyUploadMB', 'Envoi max / jour (Mo)', 'Volume entrant'],
  ['downKBps', 'Débit descendant (Ko/s)', 'Partagé entre les transferts'],
  ['upKBps', 'Débit montant (Ko/s)', 'Partagé entre les transferts'],
  ['maxSessions', 'Sessions simultanées', ''],
];
const DAYS = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];

function renderEditModal() {
  const { kind, obj, tab, error } = S.edit;
  const isUser = kind === 'user';
  const tabs = isUser ? [['general', 'Général'], ['mounts', 'Dossiers & droits'], ['limits', 'Limites'], ['access', 'Accès']] : [['general', 'Général'], ['mounts', 'Dossiers & droits'], ['limits', 'Limites & horaires']];
  let body = '';
  if (tab === 'general') {
    body = `<div class="form-grid">
      <label class="field">${isUser ? "Nom d'utilisateur" : 'Nom du groupe'}<input type="text" data-bind="name" value="${esc(obj.name)}" autofocus></label>
      ${isUser ? `<label class="field">${obj.id ? 'Nouveau mot de passe' : 'Mot de passe'}<input type="password" data-bind="password" value="${esc(obj.password || '')}" placeholder="${obj.id ? 'laisser vide pour conserver' : ''}" autocomplete="new-password"></label>` : ''}
      <label class="field wide">Description<input type="text" data-bind="description" value="${esc(obj.description)}"></label></div>
      ${isUser ? `<div style="margin-top:16px"><label class="switch"><input type="checkbox" data-bind="enabled" ${obj.enabled ? 'checked' : ''}>Compte actif</label></div>
      <div class="section-title" style="margin-top:22px">Groupes</div>
      ${S.state.groups.length ? `<div style="display:flex;gap:18px;flex-wrap:wrap">${S.state.groups.map((g) => `<label class="check"><input type="checkbox" data-group="${g.id}" ${obj.groups.includes(g.id) ? 'checked' : ''}>${esc(g.name)}</label>`).join('')}</div>`
        : '<div class="muted">Aucun groupe défini.</div>'}` : ''}`;
  } else if (tab === 'mounts') {
    body = `<div class="callout">${icon('info')}Chaque dossier local est exposé sous un chemin virtuel. Le client ne voit jamais les chemins Windows. ${isUser ? 'Un dossier défini ici remplace celui d\'un groupe au même chemin virtuel.' : ''}</div>
      ${obj.mounts.map((m, i) => `<div class="mount-row">
        <input type="text" class="mono" data-bind="mounts.${i}.virtualPath" value="${esc(m.virtualPath)}" placeholder="/chemin">
        <div class="input-group"><input type="text" class="mono" data-bind="mounts.${i}.localPath" value="${esc(m.localPath)}" placeholder="D:\\Partage\\..."><button class="btn" data-action="pick-folder" data-index="${i}">${icon('folder')}</button></div>
        <button class="btn danger icon" data-action="remove-mount" data-index="${i}" title="Retirer">${icon('x')}</button>
        <div class="mount-perms">${PERMS.map(([k, l]) => `<label class="check"><input type="checkbox" data-bind="mounts.${i}.perms.${k}" ${m.perms[k] ? 'checked' : ''}>${l}</label>`).join('')}
          <span class="perm-preset"><button class="btn sm ghost" data-action="perm-preset" data-index="${i}" data-preset="ro">Lecture seule</button><button class="btn sm ghost" data-action="perm-preset" data-index="${i}" data-preset="rw">Complet</button><button class="btn sm ghost" data-action="perm-preset" data-index="${i}" data-preset="drop">Dépôt</button></span></div>
      </div>`).join('') || '<div class="empty">Aucun dossier.</div>'}
      <button class="btn" data-action="add-mount">${icon('plus')}Ajouter un dossier</button>`;
  } else if (tab === 'limits') {
    const h = obj.limits.allowedHours;
    body = `<div class="callout">${icon('info')}${isUser ? 'Champ vide = hérite du groupe. 0 = illimité.' : 'Champ vide ou 0 = illimité.'}</div>
      <div class="form-grid">${LIMITS.map(([k, l, hint]) => `<label class="field">${l}<input type="number" min="0" data-bind="limits.${k}" data-nullable="1" value="${obj.limits[k] ?? ''}" placeholder="${isUser ? 'hérite' : 'illimité'}">${hint ? `<span class="hint">${hint}</span>` : ''}</label>`).join('')}</div>
      <div class="section-title" style="margin-top:22px">Plage horaire de connexion</div>
      <label class="switch" style="margin-bottom:12px"><input type="checkbox" data-bind="limits.allowedHours.enabled" ${h.enabled ? 'checked' : ''}>Restreindre les connexions à certains horaires</label>
      ${h.enabled ? `<div style="display:flex;gap:16px;align-items:flex-end;flex-wrap:wrap">
        <div style="display:flex;gap:12px">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<label class="check"><input type="checkbox" data-day="${d}" ${h.days.includes(d) ? 'checked' : ''}>${DAYS[d]}</label>`).join('')}</div>
        <label class="field">De<input type="time" data-bind="limits.allowedHours.start" value="${h.start}"></label>
        <label class="field">À<input type="time" data-bind="limits.allowedHours.end" value="${h.end}"></label></div>
        <div class="muted" style="font-size:12px;margin-top:8px">Les sessions ouvertes sont fermées à la fin de la plage.</div>` : ''}`;
  } else if (tab === 'access') {
    body = `<label class="field">Adresses autorisées pour ce compte<span class="hint">Vide = toutes (sous réserve des règles globales). Une IP ou un CIDR par ligne.</span>
      <textarea rows="8" data-bind-lines="allowedIps" placeholder="203.0.113.10&#10;192.168.1.0/24">${esc(obj.allowedIps.join('\n'))}</textarea></label>`;
  }
  return `<div class="modal-backdrop"><div class="modal">
    <div class="modal-head">${isUser ? avatar(obj.name || '?') : ''}<h2>${obj.id ? `Modifier ${esc(obj.name)}` : isUser ? 'Nouvel utilisateur' : 'Nouveau groupe'}</h2></div>
    <div class="modal-body"><div class="tabs">${tabs.map(([k, l]) => `<button class="tab ${tab === k ? 'active' : ''}" data-action="edit-tab" data-tab="${k}">${l}</button>`).join('')}</div>${body}</div>
    <div class="modal-foot">${error ? `<span class="err">${esc(error)}</span>` : ''}<button class="btn ghost" data-action="edit-cancel">Annuler</button><button class="btn primary" data-action="edit-save">Enregistrer</button></div>
  </div></div>`;
}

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

function confirmModal({ title, text, label = 'Confirmer', danger = false, extra = '' }) {
  return new Promise((resolve) => {
    S.modal = {
      html: () => `<div class="modal-head"><h2>${esc(title)}</h2></div><div class="modal-body">${text}${extra}</div>
        <div class="modal-foot"><button class="btn ghost" data-action="modal-cancel">Annuler</button><button class="btn ${danger ? 'danger' : 'primary'}" data-action="modal-ok">${esc(label)}</button></div>`,
      resolve,
    };
    renderModal();
  });
}

// ============================================================ actions
const ACTIONS = {
  nav: (d) => nav(d.page),
  'server-start': () => call('server:start').then(() => toast('Serveur démarré')),
  'server-stop': () => call('server:stop').then(() => toast('Serveur arrêté')),
  'server-restart': () => call('server:restart').then(() => toast('Serveur redémarré')),

  'kick-session': (d) => call('sessions:kick', Number(d.id)),
  'kick-user': (d) => call('users:kick', d.id),
  'ban-ip': async (d) => {
    const ok = await confirmModal({
      title: 'Bannir une adresse',
      text: '<div class="form-grid">',
      extra: `<label class="field">Adresse IP ou CIDR<input type="text" id="ban-ip" class="mono" value="${esc(d.ip)}"></label>
        <label class="field">Durée<select id="ban-min"><option value="60">1 heure</option><option value="1440">24 heures</option><option value="10080">7 jours</option><option value="0">Permanent</option></select></label>
        <label class="field wide">Motif<input type="text" id="ban-reason" value="manuel"></label></div>`,
      label: 'Bannir',
      danger: true,
    });
    if (ok) { await call('bans:add', ok.ip, ok.min, ok.reason); toast(`${ok.ip} banni`); }
  },
  unban: (d) => call('bans:remove', d.ip).then(() => toast(`${d.ip} débanni`)),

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
    if (await confirmModal({ title: `Supprimer ${u.name} ?`, text: '<p>Le compte est supprimé et ses sessions ouvertes sont fermées. Les fichiers ne sont pas touchés.</p>', label: 'Supprimer', danger: true })) {
      await call('users:delete', d.id);
      toast(`${u.name} supprimé`);
    }
  },
  'new-group': () => openEdit('group', { name: '', description: '', mounts: [], limits: { ...emptyLimits(), maxSessions: null } }),
  'edit-group': (d) => openEdit('group', clone(S.state.groups.find((g) => g.id === d.id))),
  'delete-group': async (d) => {
    const g = S.state.groups.find((x) => x.id === d.id);
    if (await confirmModal({ title: `Supprimer le groupe ${g.name} ?`, text: '<p>Les membres perdent les dossiers et limites hérités de ce groupe.</p>', label: 'Supprimer', danger: true })) {
      await call('groups:delete', d.id);
    }
  },
  'edit-tab': (d) => { S.edit.tab = d.tab; renderModal(); },
  'edit-cancel': () => { S.edit = null; renderModal(); },
  'edit-save': async () => {
    const { kind, obj } = S.edit;
    try {
      await api.call(kind === 'user' ? 'users:save' : 'groups:save', obj);
      toast(`${obj.name} enregistré`);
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
    S.edit.obj.mounts.push({ virtualPath: first ? '/' : '/nouveau', localPath: '', perms: { list: true, read: true, write: false, delete: false, rename: false, mkdir: false } });
    renderModal();
  },
  'remove-mount': (d) => { S.edit.obj.mounts.splice(Number(d.index), 1); renderModal(); },
  'pick-folder': async (d) => {
    const p = await call('dialog:folder');
    if (!p) return;
    const m = S.edit.obj.mounts[Number(d.index)];
    m.localPath = p;
    if (m.virtualPath === '/nouveau') m.virtualPath = '/' + p.split(/[\\/]/).filter(Boolean).pop().replace(/[:]/g, '');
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
    toast('Sécurité enregistrée');
  },
  'save-settings': async () => {
    const r = await call('settings:save', S.settingsDraft);
    toast(r.restartNeeded ? 'Enregistré — redémarrez le serveur pour appliquer le réseau/TLS' : 'Paramètres enregistrés');
  },
  'pick-file': async (d) => {
    const p = await call('dialog:file');
    if (p) { S.settingsDraft[d.key] = p; render(); }
  },
  'regen-cert': async () => {
    if (await confirmModal({ title: 'Régénérer le certificat ?', text: '<p>Les clients ayant mémorisé l\'ancien certificat afficheront un avertissement à la prochaine connexion.</p>', label: 'Régénérer' })) {
      await call('tls:regenerate');
      await refreshState();
      toast('Certificat régénéré');
    }
  },
  'open-data': () => call('open:dataDir'),
  'toggle-theme': () => setTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light'),

  'service-install': async () => {
    const ok = await confirmModal({
      title: 'Installer le service Windows ?',
      text: `<p>Le serveur sera arrêté quelques secondes, puis relancé par le service « ServerFTP » (démarrage automatique avec Windows, compte SYSTEM).</p>
        <p class="muted">Windows va demander une autorisation administrateur. Le compte SYSTEM doit pouvoir lire les dossiers partagés (c'est le cas des disques locaux, pas des lecteurs réseau mappés).</p>`,
      label: 'Installer',
    });
    if (!ok) return;
    await call('service:install');
    toast('Service installé et démarré');
  },
  'service-uninstall': async () => {
    const ok = await confirmModal({
      title: 'Désinstaller le service ?',
      text: "<p>Le service est arrêté et supprimé. Le serveur FTP reviendra dans l'application (configuration conservée).</p>",
      label: 'Désinstaller',
      danger: true,
    });
    if (!ok) return;
    await call('service:uninstall');
    toast('Service désinstallé');
  },
  'service-start': () => call('service:start').then(() => toast('Service démarré')),
  'service-stop': async () => {
    if (await confirmModal({ title: 'Arrêter le service ?', text: '<p>Toutes les sessions FTP seront fermées.</p>', label: 'Arrêter', danger: true })) {
      await call('service:stop');
      toast('Service arrêté');
    }
  },

  // ----- Import FileZilla
  'import-open': () => importOpen(),
  'import-elevate': async () => {
    S.imp = { step: 'loading', text: 'Copie de la configuration FileZilla (autorisation administrateur)…' };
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
      toast(v ? "Icône affichée à l'ouverture de session" : "Icône non lancée à l'ouverture de session");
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
      toast(`Import terminé : ${r.users} utilisateur(s), ${r.groups} groupe(s)${r.skipped.length ? `, ${r.skipped.length} ignoré(s) (existants)` : ''}${r.networkChanged.length ? ', réglages réseau repris' : ''}`);
      if (r.restartNeeded) toast("Port d'écoute modifié : redémarrez le serveur (Paramètres) pour l'appliquer.");
      importClose();
    } catch (e) {
      imp.error = e.message;
      renderModal();
    }
  },

  'search-logs': () => runLogQuery(),
  'export-logs': async () => {
    const r = await call('audit:export', logQuery());
    if (r) toast(`${r.count} événement(s) exporté(s)`);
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
    else if (S.imp) importClose();
    else if (S.edit) ACTIONS['edit-cancel']();
  }
  if (ev.key === 'Enter' && ev.target.dataset && ev.target.dataset.log) runLogQuery();
});

// Liaison des champs de formulaire
function onField(ev) {
  const el = ev.target;
  const ds = el.dataset;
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
    ? `<svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>Mode sombre`
    : `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>Mode clair`;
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
  api.call('app:setTheme', document.documentElement.dataset.theme).catch(() => {});
  await refreshState();
  nav('dashboard');
})();
