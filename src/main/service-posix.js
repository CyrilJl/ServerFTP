'use strict';
// Outils communs aux services Linux (systemd) et macOS (launchd) : exécution de commandes,
// script shell lancé avec les droits administrateur (pkexec / osascript).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { L } = require('../i18n');

function run(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { encoding: 'utf8' }, (err, stdout, stderr) => {
      // err.code : code de sortie (nombre) ou erreur système (ex. 'ENOENT' si la commande manque)
      resolve({ code: err ? (err.code ?? -1) : 0, stdout: stdout || '', stderr: stderr || '' });
    });
  });
}

// Argument shell entre apostrophes
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

// Chemins POSIX (aussi sous Windows, pour les tests des fichiers générés)
function paths(dataDir) {
  const dir = path.posix.join(dataDir, 'service');
  return { dir, logs: path.posix.join(dir, 'logs') };
}

// Compte qui exécutera le service : l'utilisateur de la console, comme en mode application.
// Le service voit ainsi les mêmes dossiers et les fichiers de données gardent le même propriétaire.
function currentUser() {
  const u = os.userInfo();
  if (u.uid === 0) throw new Error(L("Lancez ServerFTP avec votre compte, pas en root : le service s'exécutera sous ce compte.", 'Run ServerFTP with your own account, not as root: the service will run under this account.'));
  return u.username;
}

// Lance un script /bin/sh en root. `elevator(file)` donne [commande, arguments] ;
// `cancelled(r)` reconnaît un refus ou une annulation de l'utilisateur.
async function elevate({ dataDir, name, script, elevator, cancelled, missing }) {
  const p = paths(dataDir);
  fs.mkdirSync(p.dir, { recursive: true });
  const file = path.join(p.dir, `${name}.sh`);
  const log = path.join(p.dir, `${name}.log`);
  fs.rmSync(log, { force: true });
  fs.writeFileSync(file, `#!/bin/sh\nexec 2>>${shq(log)}\nset -e\n${script}\n`, { mode: 0o600 });
  const [cmd, args] = elevator(file);
  const r = await run(cmd, args);
  fs.rmSync(file, { force: true });
  if (r.code === 'ENOENT') throw new Error(missing);
  if (r.code !== 0 && cancelled(r)) throw new Error(L('Opération annulée (autorisation administrateur refusée).', 'Operation cancelled (administrator permission denied).'));
  if (r.code !== 0) {
    let detail = '';
    try { detail = fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).pop() || ''; } catch { /* pas de journal */ }
    throw new Error(L(`Échec : ${detail || r.stderr.trim() || `code ${r.code}`}`, `Failed: ${detail || r.stderr.trim() || `code ${r.code}`}`));
  }
  fs.rmSync(log, { force: true });
}

module.exports = { run, shq, paths, currentUser, elevate };
