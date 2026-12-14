'use strict';
// Installation et pilotage du service Windows "ServerFTP" via WinSW.
// Les opérations d'installation passent par une invite UAC (PowerShell élevé).
const fs = require('fs');
const path = require('path');
const { L } = require('../i18n');
const { execFile } = require('child_process');

const NAME = 'ServerFTP';

function run(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, encoding: 'utf8' }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, stdout: stdout || '', stderr: stderr || '' });
    });
  });
}

const STATES = ['STOPPED', 'START_PENDING', 'STOP_PENDING', 'RUNNING', 'CONTINUE_PENDING', 'PAUSE_PENDING', 'PAUSED'];

// absent | stopped | starting | stopping | running | unknown
async function status() {
  const r = await run('sc.exe', ['query', NAME]);
  if (r.code === 1060) return { installed: false, state: 'absent' };
  const m = new RegExp(`\\b\\d\\s+(${STATES.join('|')})\\b`).exec(r.stdout);
  const map = { STOPPED: 'stopped', START_PENDING: 'starting', STOP_PENDING: 'stopping', RUNNING: 'running' };
  return { installed: true, state: m ? map[m[1]] || 'unknown' : 'unknown' };
}

async function userSid() {
  const r = await run('whoami', ['/user', '/fo', 'csv', '/nh']);
  const m = /"(S-1-[\d-]+)"/.exec(r.stdout);
  if (!m) throw new Error(L("Impossible de déterminer le SID de l'utilisateur.", "Cannot determine the user's SID."));
  return m[1];
}

const xmlEsc = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const psEsc = (s) => String(s).replace(/'/g, "''");

function paths(dataDir) {
  const dir = path.join(dataDir, 'service');
  return { dir, exe: path.join(dir, 'ServerFTP-service.exe'), xml: path.join(dir, 'ServerFTP-service.xml') };
}

function writeWrapper({ dataDir, winsw, execPath, hostScript }) {
  const p = paths(dataDir);
  fs.mkdirSync(path.join(p.dir, 'logs'), { recursive: true });
  fs.copyFileSync(winsw, p.exe);
  if (fs.existsSync(winsw + '.config')) fs.copyFileSync(winsw + '.config', p.exe + '.config');
  fs.writeFileSync(p.xml, `<service>
  <id>${NAME}</id>
  <name>ServerFTP</name>
  <description>Serveur FTP/FTPS ServerFTP</description>
  <executable>${xmlEsc(execPath)}</executable>
  <arguments>"${xmlEsc(hostScript)}"</arguments>
  <env name="ELECTRON_RUN_AS_NODE" value="1"/>
  <env name="FTPSERVER_DATA" value="${xmlEsc(dataDir)}"/>
  <workingdirectory>${xmlEsc(p.dir)}</workingdirectory>
  <startmode>Automatic</startmode>
  <onfailure action="restart" delay="10 sec"/>
  <onfailure action="restart" delay="30 sec"/>
  <stoptimeout>15 sec</stoptimeout>
  <logpath>${xmlEsc(path.join(p.dir, 'logs'))}</logpath>
  <log mode="roll-by-size"><sizeThreshold>10240</sizeThreshold><keepFiles>5</keepFiles></log>
</service>
`);
  return p;
}

// Exécute un script PowerShell avec élévation (invite UAC) et attend la fin.
async function elevate(dataDir, name, script) {
  const p = paths(dataDir);
  fs.mkdirSync(p.dir, { recursive: true });
  const file = path.join(p.dir, `${name}.ps1`);
  const log = path.join(p.dir, `${name}.log`);
  fs.rmSync(log, { force: true });
  fs.writeFileSync(file, `$ErrorActionPreference = 'Stop'\ntry {\n${script}\n  exit 0\n} catch {\n  $_ | Out-File -Encoding utf8 '${psEsc(log)}'\n  exit 1\n}\n`, 'utf8');
  const outer = `try { $p = Start-Process powershell -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','"${psEsc(file)}"'; exit $p.ExitCode } catch { exit 1223 }`;
  const r = await run('powershell.exe', ['-NoProfile', '-Command', outer]);
  fs.rmSync(file, { force: true });
  if (r.code === 1223) throw new Error(L('Opération annulée (autorisation administrateur refusée).', 'Operation cancelled (administrator permission denied).'));
  if (r.code !== 0) {
    const detail = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n')[0] : r.stderr.trim();
    throw new Error(L(`Échec : ${detail || `code ${r.code}`}`, `Failed: ${detail || `code ${r.code}`}`));
  }
}

async function install({ dataDir, winsw, execPath, hostScript }) {
  const sid = await userSid();
  const p = writeWrapper({ dataDir, winsw, execPath, hostScript });
  const underProgramData = process.env.ProgramData && path.resolve(dataDir).toLowerCase().startsWith(path.resolve(process.env.ProgramData).toLowerCase());
  await elevate(dataDir, 'install', `
  $exe = '${psEsc(p.exe)}'
  & $exe install | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "winsw install : code $LASTEXITCODE" }
  # Autorise l'utilisateur courant à démarrer/arrêter le service sans UAC
  $sid = '${sid}'
  $sd = ((& sc.exe sdshow ${NAME}) | Where-Object { $_ -match 'D:' } | Select-Object -First 1).Trim()
  $ace = "(A;;LCRPWPLORC;;;$sid)"
  if ($sd -match 'S:') { $sd = $sd -replace 'S:', "$ace\`S:" } else { $sd = $sd + $ace }
  & sc.exe sdset ${NAME} $sd | Out-Null
  ${underProgramData ? `# Dossier de données réservé à SYSTEM, aux administrateurs et à l'utilisateur.
  # Droits posés sur le dossier seul (pas /T : des droits (OI)(CI) appliqués aux fichiers les videraient),
  # puis les fichiers existants sont remis en héritage.
  & icacls '${psEsc(dataDir)}' /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' "*$($sid):(OI)(CI)F" /Q | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "icacls : code $LASTEXITCODE" }
  & icacls '${psEsc(path.join(dataDir, '*'))}' /reset /T /C /Q | Out-Null` : ''}
  # Pare-feu : un service ne déclenche pas l'invite d'autorisation
  & netsh advfirewall firewall delete rule name="ServerFTP" | Out-Null
  & netsh advfirewall firewall add rule name="ServerFTP" dir=in action=allow program='${psEsc(execPath)}' enable=yes profile=any | Out-Null
  & sc.exe start ${NAME} | Out-Null
  if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 1056) { throw "sc start : code $LASTEXITCODE (voir ${psEsc(path.join(p.dir, 'logs'))})" }
`);
}

async function uninstall({ dataDir }) {
  const p = paths(dataDir);
  await elevate(dataDir, 'uninstall', `
  & sc.exe stop ${NAME} | Out-Null
  Start-Sleep -Seconds 2
  if (Test-Path '${psEsc(p.exe)}') { & '${psEsc(p.exe)}' uninstall | Out-Null } else { & sc.exe delete ${NAME} | Out-Null }
`);
}

async function control(action, dataDir) {
  const r = await run('sc.exe', [action, NAME]);
  if (r.code === 0 || r.code === 1056 /* déjà démarré */ || r.code === 1062 /* non démarré */) return;
  if (r.code === 5) return elevate(dataDir, action, `& sc.exe ${action} ${NAME} | Out-Null`);
  throw new Error(`sc ${action} : code ${r.code}`);
}

// Copie la config FileZilla (lisible seulement par les administrateurs) dans un dossier
// accessible à l'utilisateur, le temps de l'import.
async function copyFileZillaConfig({ dataDir, source, target }) {
  const sid = await userSid();
  await elevate(dataDir, 'fzcopy', `
  New-Item -ItemType Directory -Force '${psEsc(target)}' | Out-Null
  foreach ($f in 'users.xml','groups.xml','settings.xml') {
    $src = Join-Path '${psEsc(source)}' $f
    if (Test-Path $src) {
      Copy-Item $src -Destination '${psEsc(target)}' -Force
      & icacls (Join-Path '${psEsc(target)}' $f) /grant "*$('${sid}'):R" | Out-Null
    }
  }
`);
}

// Le service travaille sur ce dossier de données si ses fichiers WinSW y sont.
const ownsDataDir = (dataDir) => fs.existsSync(paths(dataDir).xml);

module.exports = { NAME, status, install, uninstall, control, copyFileZillaConfig, paths, ownsDataDir };
