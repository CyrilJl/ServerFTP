'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const { app, BrowserWindow, ipcMain, dialog, Tray, Menu, nativeImage, shell } = require('electron');
const { createEngine } = require('../engine');
const { AdminApi } = require('../engine/admin');
const { Audit } = require('../engine/audit');
const fzimport = require('../engine/fzimport');
const { RemoteAdmin } = require('./remote');
const service = require('./service');
const { drawIcon } = require('./icon');
const { L, setLang } = require('../i18n');

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';

// Même dossier de données pour l'application et le service.
// Windows : ProgramData (service en SYSTEM). Linux / macOS : dossier de l'utilisateur, le service
// s'exécutant sous son compte (~/.config/ServerFTP/data, ~/Library/Application Support/ServerFTP/data).
const dataDir = process.env.FTPSERVER_DATA
  ? path.resolve(process.env.FTPSERVER_DATA)
  : !app.isPackaged
    ? path.join(__dirname, '..', '..', 'data')
    : IS_WIN
      ? path.join(process.env.ProgramData || 'C:\\ProgramData', 'ServerFTP')
      : path.join(app.getPath('userData'), 'data');
fs.mkdirSync(dataDir, { recursive: true });
// Mots de passe, clé TLS et jeton d'administration : dossier réservé à l'utilisateur
if (!IS_WIN && app.isPackaged) { try { fs.chmodSync(dataDir, 0o700); } catch { /* pas propriétaire */ } }

// En développement, profil séparé : ne pas entrer en conflit avec la version installée
// (verrou d'instance unique, stockage local).
if (!app.isPackaged) app.setPath('userData', path.join(app.getPath('appData'), 'ServerFTP-dev'));

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let win = null;
let tray = null;
let quitting = false;

// Backend : AdminApi en mémoire (mode local) ou RemoteAdmin (mode service)
let mode = 'local';
let backend = null;
let engine = null;
let svc = { installed: false, state: 'absent' };
let busy = null; // opération de service en cours (texte affiché)

// WinSW : service Windows uniquement
const winswPath = () => (app.isPackaged
  ? path.join(process.resourcesPath, 'winsw.exe')
  : path.join(__dirname, '..', '..', 'node_modules', 'node-windows', 'bin', 'winsw', 'winsw.exe'));
const hostScript = () => path.join(app.getAppPath(), 'src', 'service', 'host.js');

function makeIcon(size) {
  return nativeImage.createFromBitmap(drawIcon(size, 'bgra'), { width: size, height: size });
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

// Lancement à l'ouverture de session : icône dans la zone de notification, sans fenêtre.
const LOGIN_ARGS = ['--hidden'];
const startHidden = process.argv.includes('--hidden');

// Linux : Electron ne gère pas l'ouverture de session, fichier .desktop de démarrage automatique (XDG).
const autostartFile = () => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', 'serverftp.desktop');
// Argument du champ Exec entre guillemets, \ " ` $ échappés (spécification Desktop Entry)
const desktopArg = (s) => `"${String(s).replace(/[\\"`$]/g, (c) => `\\${c}`)}"`;

function loginItemEnabled() {
  if (!app.isPackaged) return false;
  if (process.platform === 'linux') return fs.existsSync(autostartFile());
  return app.getLoginItemSettings({ args: LOGIN_ARGS }).openAtLogin;
}

function setLoginItem(enabled) {
  if (!app.isPackaged) throw new Error(L('Disponible uniquement dans la version installée.', 'Only available in the installed version.'));
  if (process.platform === 'linux') {
    const f = autostartFile();
    if (enabled) {
      // AppImage : execPath pointe dans un montage temporaire, APPIMAGE vers le fichier lui-même
      const exe = process.env.APPIMAGE || process.execPath;
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, `[Desktop Entry]\nType=Application\nName=ServerFTP\nExec=${desktopArg(exe)} ${LOGIN_ARGS.join(' ')}\nIcon=serverftp\nTerminal=false\nX-GNOME-Autostart-enabled=true\n`);
    } else {
      fs.rmSync(f, { force: true });
    }
  } else {
    app.setLoginItemSettings({ openAtLogin: !!enabled, args: LOGIN_ARGS });
  }
  return loginItemEnabled();
}

// Premier lancement de la version installée : activé par défaut (une seule fois, l'utilisateur
// peut ensuite le désactiver dans Paramètres).
function initLoginItem() {
  if (!app.isPackaged) return;
  const flag = path.join(app.getPath('userData'), 'login-item-initialized');
  if (fs.existsSync(flag)) return;
  setLoginItem(true);
  fs.writeFileSync(flag, new Date().toISOString());
}

function appInfo() {
  return { mode, service: svc, connected: mode === 'local' || (backend && backend.connected), busy, dataDir, packaged: app.isPackaged, loginItem: loginItemEnabled(), platform: process.platform };
}

async function fullState() {
  if (mode === 'service' && !backend.connected) return { offline: true, app: appInfo() };
  const st = await backend.call('state');
  if (st.settings) setLang(st.settings.lang);
  return { ...st, app: appInfo() };
}

async function pushState() {
  try { send('state', await fullState()); } catch { send('state', { offline: true, app: appInfo() }); }
  updateTray();
}

function wire(src) {
  src.on('tick', (t) => send('tick', t));
  src.on('audit', (e) => send('audit', e));
  src.on('ftptest', (e) => send('ftptest', e));
  src.on('state', (st) => {
    if (st.settings) setLang(st.settings.lang); // mode service : la langue vient de la configuration du service
    send('state', { ...st, app: appInfo() });
    updateTray();
  });
  src.on('connected', () => pushState());
  src.on('disconnected', () => pushState());
}

async function useLocal() {
  engine = createEngine(dataDir);
  backend = new AdminApi(engine, { version: app.getVersion() });
  backend.connected = true;
  wire(backend);
  mode = 'local';
  if (engine.store.settings.autostart) {
    engine.server.start().catch((e) => send('toast', { kind: 'error', text: L(`Démarrage impossible : ${e.message}`, `Cannot start: ${e.message}`) }));
  }
}

async function stopLocal() {
  if (!engine) return;
  backend.removeAllListeners();
  await engine.server.close().catch(() => {});
  engine.audit.close();
  engine = null;
}

function useRemote() {
  backend = new RemoteAdmin(dataDir);
  wire(backend);
  mode = 'service';
  backend.connect();
}

function waitConnected(ms) {
  return new Promise((resolve) => {
    if (backend.connected) return resolve(true);
    const t = setTimeout(() => resolve(false), ms);
    backend.once('connected', () => { clearTimeout(t); resolve(true); });
  });
}

async function refreshService() {
  const before = JSON.stringify(svc);
  svc = await service.status();
  if (JSON.stringify(svc) !== before) pushState();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#111316',
    title: 'ServerFTP',
    icon: makeIcon(64),
    // macOS : boutons de fenêtre natifs en haut à gauche ; Windows / Linux : dessinés par Electron à droite
    ...(IS_MAC
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 13 } }
      : { titleBarStyle: 'hidden', titleBarOverlay: { color: '#111316', symbolColor: '#c9ced6', height: 40 } }),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, '..', 'ui', 'index.html'));
  win.once('ready-to-show', () => { if (!startHidden) win.show(); });
  win.on('close', (e) => {
    // Fermer la fenêtre la cache (icône dans la zone de notification). En mode application,
    // le réglage "minimizeToTray" désactivé fait quitter, ce qui arrête le serveur.
    const hide = mode === 'service' || (engine && engine.store.settings.minimizeToTray);
    if (!quitting && hide) {
      e.preventDefault();
      win.hide();
    }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

function serviceLabel() {
  if (IS_WIN) return L('service Windows', 'Windows service');
  return IS_MAC ? L('service launchd', 'launchd service') : L('service systemd', 'systemd service');
}

async function updateTray() {
  if (!tray) return;
  let running = false;
  try { running = backend && backend.connected ? (await backend.call('state')).status.running : false; } catch { /* hors ligne */ }
  const where = mode === 'service' ? serviceLabel() : L('application', 'application');
  tray.setToolTip(`ServerFTP — ${running ? L('en marche', 'running') : L('arrêté', 'stopped')} (${where})`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: L('Ouvrir ServerFTP', 'Open ServerFTP'), click: () => { if (!win || win.isDestroyed()) createWindow(); win.show(); win.focus(); } },
    { type: 'separator' },
    running
      ? { label: L('Arrêter le serveur FTP', 'Stop the FTP server'), click: () => backend.call('server:stop') }
      : { label: L('Démarrer le serveur FTP', 'Start the FTP server'), enabled: !!(backend && backend.connected), click: () => backend.call('server:start').catch((e) => dialog.showErrorBox('ServerFTP', e.message)) },
    { type: 'separator' },
    { label: mode === 'service' ? L('Quitter la console (le service continue)', 'Quit the console (the service keeps running)') : L('Quitter (arrête le serveur)', 'Quit (stops the server)'), click: () => { quitting = true; app.quit(); } },
  ]));
}

// ---------------------------------------------------------------- IPC
const LOCAL = {
  state: () => fullState(),

  'dialog:folder': async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  },
  'dialog:file': async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'PEM', extensions: ['pem', 'crt', 'key', 'cer'] }] });
    return r.canceled ? null : r.filePaths[0];
  },
  'open:dataDir': () => shell.openPath(dataDir),
  // Changement de langue : la navigation étant bloquée côté page, le rechargement part d'ici
  'app:reload': () => { win.webContents.reload(); updateTray(); },
  'app:setLoginItem': async (enabled) => { const v = setLoginItem(enabled); await pushState(); return v; },
  // Boutons de fenêtre Windows et fond de la fenêtre assortis au thème de l'interface
  'app:setTheme': (t) => {
    const light = t === 'light';
    const bg = light ? '#f3f4f6' : '#111316';
    win.setBackgroundColor(bg);
    if (!IS_MAC) win.setTitleBarOverlay({ color: bg, symbolColor: light ? '#3c434d' : '#c9ced6', height: 40 });
  },

  'audit:export': async (q) => {
    const rows = await backend.call('audit:query', [{ ...q, limit: 50000 }]);
    const r = await dialog.showSaveDialog(win, {
      title: L('Exporter le journal', 'Export the log'),
      defaultPath: `${L('journal-ftp', 'ftp-log')}-${q.from || ''}_${q.to || ''}.csv`,
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    });
    if (r.canceled) return null;
    fs.writeFileSync(r.filePath, Audit.toCsv(rows));
    return { file: r.filePath, count: rows.length };
  },

  // ----- Service Windows
  'service:status': async () => { await refreshService(); return svc; },
  'service:install': async () => {
    busy = L('Installation du service…', 'Installing the service…');
    await pushState();
    const wasLocal = mode === 'local';
    try {
      if (wasLocal) await stopLocal(); // libère le port FTP avant le démarrage du service
      await service.install({ dataDir, winsw: winswPath(), execPath: process.execPath, hostScript: hostScript() });
      svc = await service.status();
      useRemote();
      if (!(await waitConnected(20000))) {
        const logs = process.platform === 'linux' ? `journalctl -u ${service.NAME}` : path.join(dataDir, 'service', 'logs');
        throw new Error(L(`Service installé mais l'API d'administration ne répond pas (voir ${logs}).`, `Service installed but the admin API does not respond (see ${logs}).`));
      }
    } catch (e) {
      // Si le service a malgré tout été enregistré, la console se connecte à lui :
      // ne jamais faire tourner deux moteurs sur les mêmes données.
      svc = await service.status();
      if (svc.installed) { if (mode !== 'service') useRemote(); } else if (!engine) await useLocal();
      throw e;
    } finally {
      busy = null;
      await refreshService();
      await pushState();
    }
  },
  'service:uninstall': async () => {
    busy = L('Désinstallation du service…', 'Uninstalling the service…');
    await pushState();
    try {
      await service.uninstall({ dataDir });
      if (backend && backend.close) backend.close();
      await useLocal();
    } finally {
      busy = null;
      await refreshService();
      await pushState();
    }
  },
  'service:start': async () => { await service.control('start', dataDir); await refreshService(); },
  'service:stop': async () => { await service.control('stop', dataDir); await refreshService(); },

  // ----- Import FileZilla
  'import:copyElevated': async () => {
    if (!service.copyFileZillaConfig) throw new Error(L('Copie avec élévation disponible sous Windows uniquement.', 'Elevated copy is only available on Windows.'));
    const target = path.join(dataDir, 'fz-import');
    await service.copyFileZillaConfig({ dataDir, source: fzimport.defaultDir(), target });
    return target;
  },
  'import:cleanup': () => fs.rmSync(path.join(dataDir, 'fz-import'), { recursive: true, force: true }),
};

function registerIpc() {
  ipcMain.handle('rpc', async (_e, method, args) => {
    try {
      const fn = LOCAL[method];
      const data = fn ? await fn(...(args || [])) : await backend.call(method, args || []);
      return { ok: true, data };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });
}

app.whenReady().then(async () => {
  if (IS_WIN) app.setAppUserModelId('ServerFTP');
  registerIpc();
  try { initLoginItem(); } catch { /* non bloquant */ }
  svc = await service.status();
  // SERVERFTP_REMOTE=1 : se connecter à un hôte lancé à la main (tests, sans service installé)
  // Le service n'est utilisé que s'il travaille sur ce dossier de données.
  const serviceUsesMyData = svc.installed && service.ownsDataDir(dataDir);
  if (serviceUsesMyData || process.env.SERVERFTP_REMOTE) useRemote(); else await useLocal();
  createWindow();
  // Linux : 'double-click' n'est pas émis ; le menu contextuel donne accès à la fenêtre
  tray = new Tray(makeIcon(IS_WIN ? 16 : IS_MAC ? 18 : 22));
  tray.on('double-click', () => { if (!win || win.isDestroyed()) createWindow(); win.show(); win.focus(); });
  updateTray();
  setInterval(() => { refreshService(); }, 5000);
  if (process.env.SERVERFTP_SCREENSHOTS) runScreenshots(process.env.SERVERFTP_SCREENSHOTS);
});

app.on('second-instance', () => { if (win) { win.show(); win.focus(); } });
// macOS : clic sur l'icône du Dock
app.on('activate', () => { if (!app.isReady()) return; if (!win || win.isDestroyed()) createWindow(); win.show(); win.focus(); });
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { if (quitting) app.quit(); });
app.on('will-quit', async (e) => {
  if (app._cleaned) return;
  e.preventDefault();
  app._cleaned = true;
  if (mode === 'local') await stopLocal();
  else if (backend) backend.close();
  if (tray) tray.destroy();
  app.exit(0); // un second app.quit() est ignoré une fois will-quit annulé
});

// Mode vérification : capture chaque page puis quitte.
async function runScreenshots(dir) {
  fs.mkdirSync(dir, { recursive: true });
  // Fenêtre en arrière-plan : sans ceci, Chromium peut ne pas repeindre et capturePage
  // renvoie l'image précédente.
  win.webContents.setBackgroundThrottling(false);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await wait(Number(process.env.SERVERFTP_SCREENSHOT_DELAY || 6000));
  const pages = (process.env.SERVERFTP_PAGES || 'dashboard,sessions,users,user-edit,groups,security,logs,settings').split(',');
  for (const p of pages) {
    await win.webContents.executeJavaScript(`window.__nav(${JSON.stringify(p)})`);
    await wait(1500);
    win.webContents.invalidate();
    await wait(300);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(dir, `${p}.png`), img.toPNG());
  }
  quitting = true;
  app.quit();
}
