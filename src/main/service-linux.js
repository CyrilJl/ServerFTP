'use strict';
// Service systemd "serverftp" : exécuté sous le compte de l'utilisateur, avec le droit
// d'ouvrir les ports < 1024 (CAP_NET_BIND_SERVICE). Installation via pkexec (polkit).
// Une règle polkit autorise ensuite cet utilisateur à démarrer/arrêter le service sans mot de passe
// (polkit >= 0.106 ; sinon chaque démarrage/arrêt redemande l'autorisation).
const fs = require('fs');
const path = require('path');
const { L } = require('../i18n');
const { run, shq, paths, currentUser, elevate: elevateSh } = require('./service-posix');

const NAME = 'serverftp';
const UNIT = `/etc/systemd/system/${NAME}.service`;
const RULE = '/etc/polkit-1/rules.d/50-serverftp.rules';

const elevate = (dataDir, name, script) => elevateSh({
  dataDir, name, script,
  elevator: (file) => ['pkexec', ['/bin/sh', file]],
  // 126 : fenêtre d'authentification fermée ou refusée ; 127 : non autorisé
  cancelled: (r) => r.code === 126 || r.code === 127,
  missing: L('pkexec est introuvable : installez polkit (paquet « polkit » ou « policykit-1 »).', 'pkexec not found: install polkit (package "polkit" or "policykit-1").'),
});

const STATE = { active: 'running', reloading: 'running', activating: 'starting', deactivating: 'stopping', inactive: 'stopped', failed: 'stopped' };

async function status() {
  if (!fs.existsSync(UNIT)) return { installed: false, state: 'absent' };
  const r = await run('systemctl', ['show', NAME, '-p', 'ActiveState']);
  const m = /ActiveState=(\S+)/.exec(r.stdout);
  return { installed: true, state: (m && STATE[m[1]]) || 'unknown' };
}

// Valeur entre guillemets pour un fichier d'unité : \ " échappés, % et $ doublés (spécificateurs, variables)
const sdq = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%').replace(/\$/g, '$$$$')}"`;
const envLine = (dataDir) => `Environment=${sdq(`FTPSERVER_DATA=${dataDir}`)}`;

function unitText({ dataDir, execPath, hostScript, user }) {
  return `[Unit]
Description=ServerFTP (FTP/FTPS)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${user}
Environment="ELECTRON_RUN_AS_NODE=1"
${envLine(dataDir)}
WorkingDirectory=${paths(dataDir).dir.replace(/%/g, '%%')}
ExecStart=${sdq(execPath)} ${sdq(hostScript)}
AmbientCapabilities=CAP_NET_BIND_SERVICE
Restart=on-failure
RestartSec=10
TimeoutStopSec=15

[Install]
WantedBy=multi-user.target
`;
}

function ruleText(user) {
  return `// ServerFTP : ${user} peut démarrer et arrêter le service sans mot de passe.
polkit.addRule(function (action, subject) {
  if (action.id == "org.freedesktop.systemd1.manage-units" &&
      action.lookup("unit") == "${NAME}.service" &&
      subject.user == ${JSON.stringify(user)}) {
    return polkit.Result.YES;
  }
});
`;
}

async function install({ dataDir, execPath, hostScript }) {
  // Un AppImage est monté dans un dossier temporaire différent à chaque lancement : chemin inutilisable par systemd.
  if (process.env.APPIMAGE) throw new Error(L('Le service demande la version installée par paquet (.deb ou .rpm), pas l\'AppImage.', 'The service requires the package install (.deb or .rpm), not the AppImage.'));
  const user = currentUser();
  const p = paths(dataDir);
  fs.mkdirSync(p.dir, { recursive: true });
  const unit = path.join(p.dir, `${NAME}.service`);
  const rule = path.join(p.dir, `${NAME}.rules`);
  fs.writeFileSync(unit, unitText({ dataDir, execPath, hostScript, user }));
  fs.writeFileSync(rule, ruleText(user));
  try {
    await elevate(dataDir, 'install', `
install -m 644 ${shq(unit)} ${shq(UNIT)}
if [ -d /etc/polkit-1/rules.d ]; then install -m 644 ${shq(rule)} ${shq(RULE)}; fi
systemctl daemon-reload
systemctl enable ${NAME}.service
systemctl restart ${NAME}.service`);
  } finally {
    fs.rmSync(unit, { force: true });
    fs.rmSync(rule, { force: true });
  }
}

async function uninstall({ dataDir }) {
  await elevate(dataDir, 'uninstall', `
systemctl disable --now ${NAME}.service || true
rm -f ${shq(UNIT)} ${shq(RULE)}
systemctl daemon-reload
systemctl reset-failed ${NAME}.service 2>/dev/null || true`);
}

async function control(action, dataDir) {
  if (action !== 'start' && action !== 'stop') throw new Error(`action inconnue : ${action}`);
  // Sans demande de mot de passe : autorisé par la règle polkit si elle est prise en charge
  const r = await run('systemctl', ['--no-ask-password', action, `${NAME}.service`]);
  if (r.code === 0) return;
  await elevate(dataDir, action, `systemctl ${action} ${NAME}.service`);
}

function ownsDataDir(dataDir) {
  try { return fs.readFileSync(UNIT, 'utf8').includes(envLine(dataDir)); } catch { return false; }
}

module.exports = { NAME, status, install, uninstall, control, ownsDataDir, paths, unitText, ruleText };
