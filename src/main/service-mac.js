'use strict';
// Service launchd "fr.serverftp.service" (LaunchDaemon) : démarre avec la machine, exécuté sous
// le compte de l'utilisateur. macOS autorise les ports < 1024 sans root depuis 10.14.
// Chaque opération (installation, démarrage, arrêt) passe par l'invite administrateur.
const fs = require('fs');
const path = require('path');
const { L } = require('../i18n');
const { run, shq, paths, currentUser, elevate: elevateSh } = require('./service-posix');

const LABEL = 'fr.serverftp.service';
const PLIST = `/Library/LaunchDaemons/${LABEL}.plist`;
const FIREWALL = '/usr/libexec/ApplicationFirewall/socketfilterfw';

// Chaîne AppleScript entre guillemets
const asq = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

const elevate = (dataDir, name, script) => elevateSh({
  dataDir, name, script,
  elevator: (file) => ['osascript', ['-e', `do shell script "/bin/sh " & quoted form of ${asq(file)} with administrator privileges`]],
  cancelled: (r) => /-128\b/.test(r.stderr), // « User canceled »
  missing: 'osascript introuvable',
});

async function status() {
  if (!fs.existsSync(PLIST)) return { installed: false, state: 'absent' };
  const r = await run('launchctl', ['print', `system/${LABEL}`]);
  if (r.code !== 0) return { installed: true, state: 'stopped' }; // installé mais non chargé
  const m = /^\s*state = (.+)$/m.exec(r.stdout);
  const s = m ? m[1].trim() : '';
  const state = s === 'running' ? 'running' : s === 'not running' ? 'stopped' : /spawn/.test(s) ? 'starting' : 'unknown';
  return { installed: true, state };
}

const xmlEsc = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const dataLine = (dataDir) => `<key>FTPSERVER_DATA</key><string>${xmlEsc(dataDir)}</string>`;

function plistText({ dataDir, execPath, hostScript, user }) {
  const p = paths(dataDir);
  const log = path.posix.join(p.logs, 'service.log');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>${xmlEsc(execPath)}</string><string>${xmlEsc(hostScript)}</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>ELECTRON_RUN_AS_NODE</key><string>1</string>${dataLine(dataDir)}</dict>
  <key>UserName</key><string>${xmlEsc(user)}</string>
  <key>WorkingDirectory</key><string>${xmlEsc(p.dir)}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ExitTimeOut</key><integer>15</integer>
  <key>StandardOutPath</key><string>${xmlEsc(log)}</string>
  <key>StandardErrorPath</key><string>${xmlEsc(log)}</string>
</dict>
</plist>
`;
}

const bootstrap = `launchctl enable system/${LABEL}
launchctl bootstrap system ${shq(PLIST)} 2>/dev/null || launchctl kickstart system/${LABEL}`;

async function install({ dataDir, execPath, hostScript }) {
  const user = currentUser();
  const p = paths(dataDir);
  fs.mkdirSync(p.logs, { recursive: true });
  const tmp = path.join(p.dir, `${LABEL}.plist`);
  fs.writeFileSync(tmp, plistText({ dataDir, execPath, hostScript, user }));
  try {
    await elevate(dataDir, 'install', `
launchctl bootout system/${LABEL} 2>/dev/null || true
install -m 644 -o root -g wheel ${shq(tmp)} ${shq(PLIST)}
# Pare-feu applicatif : connexions entrantes autorisées pour l'exécutable du service
if [ -x ${FIREWALL} ]; then ${FIREWALL} --add ${shq(execPath)} >/dev/null 2>&1 || true; ${FIREWALL} --unblockapp ${shq(execPath)} >/dev/null 2>&1 || true; fi
${bootstrap}`);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

async function uninstall({ dataDir }) {
  await elevate(dataDir, 'uninstall', `
launchctl bootout system/${LABEL} 2>/dev/null || true
rm -f ${shq(PLIST)}`);
}

async function control(action, dataDir) {
  if (action === 'start') return elevate(dataDir, 'start', bootstrap);
  if (action === 'stop') return elevate(dataDir, 'stop', `launchctl bootout system/${LABEL} 2>/dev/null || true`);
  throw new Error(`action inconnue : ${action}`);
}

function ownsDataDir(dataDir) {
  try { return fs.readFileSync(PLIST, 'utf8').includes(dataLine(dataDir)); } catch { return false; }
}

module.exports = { LABEL, status, install, uninstall, control, ownsDataDir, paths, plistText };
