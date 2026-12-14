'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const ftp = require('basic-ftp');
const { createEngine } = require('../src/engine');
const fzimport = require('../src/engine/fzimport');

const PORT = 2122;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'serverftp-fz-'));
const fzDir = path.join(tmp, 'filezilla-server');
const ftpRoot = path.join(tmp, 'ftp');
fs.mkdirSync(fzDir);
fs.mkdirSync(path.join(ftpRoot, 'commun'), { recursive: true });
fs.mkdirSync(path.join(ftpRoot, 'perso', 'alice'), { recursive: true });
fs.writeFileSync(path.join(ftpRoot, 'commun', 'lisez-moi.txt'), 'commun');

const b64 = (b) => b.toString('base64');
function pbkdf2(pw) {
  const salt = crypto.randomBytes(32);
  return `<password index="1"><hash>${b64(crypto.pbkdf2Sync(pw, salt, 100000, 32, 'sha256'))}</hash><salt>${b64(salt)}</salt><iterations>100000</iterations></password>`;
}
function sha512(pw) {
  const salt = crypto.randomBytes(64);
  return `<password index="3"><hash>${b64(crypto.createHash('sha512').update(pw).update(salt).digest())}</hash><salt>${b64(salt)}</salt></password>`;
}
const md5 = (pw) => `<password index="2"><hash>${b64(crypto.createHash('md5').update(pw).digest())}</hash></password>`;

fs.writeFileSync(path.join(fzDir, 'groups.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<filezilla xmlns:fz="https://filezilla-project.org" xmlns="https://filezilla-project.org" fz:product_flavour="standard" fz:product_version="1.10.0">
  <group name="equipe">
    <mount_point tvfs_path="/commun" access="0" native_path="${path.join(ftpRoot, 'commun')}" new_native_path="" recursive="2" flags="0" />
    <mount_point tvfs_path="/perso" access="1" native_path="${path.join(ftpRoot, 'perso', '%u')}" new_native_path="" recursive="2" flags="1" />
    <rate_limits inbound="unlimited" outbound="204800" session_inbound="unlimited" session_outbound="unlimited" />
    <allowed_ips></allowed_ips>
    <disallowed_ips></disallowed_ips>
    <description>Équipe</description>
  </group>
</filezilla>`);

fs.writeFileSync(path.join(fzDir, 'users.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<filezilla xmlns:fz="https://filezilla-project.org" xmlns="https://filezilla-project.org" fz:product_flavour="standard" fz:product_version="1.10.0">
  <default_impersonator index="0" enabled="false"><name></name><password></password></default_impersonator>
  <user name="&lt;system&gt;" enabled="false">
    <mount_point tvfs_path="/" access="1" native_path="" new_native_path=":h" recursive="1" flags="0" />
    <rate_limits inbound="unlimited" outbound="unlimited" session_inbound="unlimited" session_outbound="unlimited" />
    <allowed_ips></allowed_ips><disallowed_ips></disallowed_ips><description>This user can impersonate any system user.</description>
    <impersonation login_only="false" />
    <methods>password</methods>
  </user>
  <user name="alice" enabled="true">
    <rate_limits inbound="unlimited" outbound="unlimited" session_inbound="unlimited" session_outbound="unlimited" />
    <allowed_ips>127.0.0.1 10.0.0.0/8</allowed_ips>
    <disallowed_ips></disallowed_ips>
    <description>Alice</description>
    <group>equipe</group>
    ${pbkdf2('mdp-alice')}
    <methods>password</methods>
  </user>
  <user name="vieux" enabled="true">
    <mount_point tvfs_path="/" access="1" native_path="" new_native_path="${path.join(ftpRoot, 'commun')}" recursive="1" flags="0" />
    <mount_point tvfs_path="/off" access="2" native_path="${ftpRoot}" new_native_path="" recursive="2" flags="0" />
    <mount_point tvfs_path="/vide" access="1" native_path="" new_native_path="" recursive="2" flags="0" />
    <session_count_limit>3</session_count_limit>
    <rate_limits inbound="102400" outbound="unlimited" session_inbound="unlimited" session_outbound="unlimited" />
    ${sha512('mdp-vieux')}
  </user>
  <user name="tres.vieux" enabled="true">
    <mount_point tvfs_path="/" access="0" native_path="${path.join(ftpRoot, 'commun')}" new_native_path="" recursive="2" flags="0" />
    ${md5('mdp-md5')}
  </user>
  <user name="windows" enabled="true">
    <mount_point tvfs_path="/" access="1" native_path="%&lt;home&gt;" new_native_path="" recursive="2" flags="0" />
    <impersonation login_only="false" />
  </user>
  <user name="sans mdp" enabled="true">
    <mount_point tvfs_path="/" access="0" native_path="${ftpRoot}" recursive="2" flags="0" />
  </user>
</filezilla>`);

// Squelette relevé sur une installation réelle de FileZilla Server 1.x (valeurs d'exemple)
fs.writeFileSync(path.join(fzDir, 'settings.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<filezilla xmlns="https://filezilla-project.org">
  <all_protocols><autobanner><ban_duration>300000</ban_duration></autobanner></all_protocols>
  <ftp_server>
    <!--List of addresses and ports the FTP server will listen on.-->
    <listener enabled="true"><address>0.0.0.0</address><port>2199</port><tls_mode>0</tls_mode></listener>
    <listener enabled="true"><address>::</address><port>2199</port><tls_mode>0</tls_mode></listener>
    <session>
      <pasv>
        <host_override>203.0.113.7</host_override>
        <do_not_override_host_if_peer_is_local>true</do_not_override_host_if_peer_is_local>
        <!--Optional port range.-->
        <port_range>
          <!--Minimum value for the port range.-->
          <min>11000</min>
          <!--Maximum value for the port range.-->
          <max>12000</max>
        </port_range>
      </pasv>
      <tls min_protocol_version="2" index="1"><key type="0" base64="0"></key></tls>
    </session>
    <welcome_message has_version="true"></welcome_message>
  </ftp_server>
  <webclient><listener enabled="true"><address>0.0.0.0</address><port>443</port></listener></webclient>
  <admin><local_port>14148</local_port></admin>
</filezilla>`);

let engine;
const connect = async (user, password) => {
  const c = new ftp.Client(10000);
  await c.access({ host: '127.0.0.1', port: PORT, user, password });
  return c;
};

test.before(async () => {
  engine = createEngine(path.join(tmp, 'data'));
  engine.store.updateSettings({ host: '127.0.0.1', port: PORT, pasvMin: 52100, pasvMax: 52150 });
  engine.store.saveUser({ name: 'tres.vieux', password: 'existant', mounts: [{ virtualPath: '/', localPath: tmp, perms: { list: true } }] });
  await engine.server.start();
});
test.after(async () => { await engine.server.close(); engine.audit.close(); });

test('Aperçu : conversion des comptes, groupes, droits et avertissements', () => {
  const p = fzimport.preview(fzDir, engine.store);
  assert.deepStrictEqual(p.users.map((u) => u.name).sort(), ['alice', 'sans mdp', 'tres.vieux', 'vieux', 'windows']);
  const alice = p.users.find((u) => u.name === 'alice');
  assert.strictEqual(alice.passwordKind, 'PBKDF2-SHA256');
  assert.strictEqual(alice.passwordHash, undefined, "l'aperçu ne doit pas exposer d'empreinte");
  assert.deepStrictEqual(alice.allowedIps, ['127.0.0.1', '10.0.0.0/8']);
  const perso = alice.mounts.find((m) => m.virtualPath === '/perso');
  assert.strictEqual(perso.localPath, path.join(ftpRoot, 'perso', 'alice'));
  assert.ok(perso.perms.write && perso.perms.mkdir);
  const g = p.groups.find((x) => x.name === 'equipe');
  assert.deepStrictEqual(g.mounts.map((m) => m.virtualPath), ['/commun']);
  assert.strictEqual(g.mounts[0].perms.write, false);
  assert.strictEqual(g.limits.downKBps, 200);
  const vieux = p.users.find((u) => u.name === 'vieux');
  assert.deepStrictEqual(vieux.mounts.map((m) => m.virtualPath), ['/']);
  assert.strictEqual(vieux.mounts[0].perms.mkdir, false);
  assert.strictEqual(vieux.mounts[0].localPath, path.join(ftpRoot, 'commun'), 'new_native_path (FileZilla ≥ 1.8)');
  // Langue des messages : celle du système (anglais sur les machines de CI)
  assert.ok(vieux.warnings.some((w) => /\/vide.*(absent ou relatif|missing or relative)/.test(w)));
  assert.strictEqual(vieux.limits.upKBps, 100);
  assert.strictEqual(vieux.limits.maxSessions, 3);
  assert.ok(p.users.find((u) => u.name === 'windows').warnings.some((w) => /%<home>/.test(w)));
  assert.strictEqual(p.users.find((u) => u.name === 'windows').enabled, false);
  assert.strictEqual(p.users.find((u) => u.name === 'sans mdp').importable, false);
  assert.strictEqual(p.users.find((u) => u.name === 'tres.vieux').exists, true);
});

test('Import puis connexion avec les mots de passe FileZilla d\'origine', async () => {
  const r = fzimport.apply(fzDir, engine.store, { overwrite: false });
  assert.strictEqual(r.groups, 1);
  assert.deepStrictEqual(r.skipped, ['tres.vieux']);
  assert.strictEqual(r.users, 3); // alice, vieux, windows (désactivé) ; "sans mdp" ignoré (nom invalide)

  const c = await connect('alice', 'mdp-alice');
  assert.deepStrictEqual((await c.list('/')).map((e) => e.name).sort(), ['commun', 'perso']);
  await c.uploadFrom(Readable.from(Buffer.from('x')), '/perso/test.txt');
  assert.ok(fs.existsSync(path.join(ftpRoot, 'perso', 'alice', 'test.txt')));
  await assert.rejects(c.uploadFrom(Readable.from(Buffer.from('x')), '/commun/x.txt'), (e) => e.code === 550);
  c.close();
  // Empreinte convertie en scrypt après la première connexion
  assert.match(engine.store.findUserByName('alice').passwordHash, /^scrypt\$/);
  (await connect('alice', 'mdp-alice')).close();

  (await connect('vieux', 'mdp-vieux')).close();
  await assert.rejects(connect('vieux', 'mauvais'), (e) => e.code === 530);
  await assert.rejects(connect('windows', ''), (e) => e.code === 530);
});

test('Réglages réseau : ports passifs, IP publique et port FTP (pas ceux du web ni de l\'admin)', () => {
  const p = fzimport.preview(fzDir, engine.store);
  assert.deepStrictEqual(p.network, { pasvMin: 11000, pasvMax: 12000, publicIp: '203.0.113.7', port: 2199 });
  assert.strictEqual(p.currentNetwork.pasvMin, 52100);
  // Sans l'option, rien ne change
  fzimport.apply(fzDir, engine.store, { users: [] });
  assert.strictEqual(engine.store.settings.pasvMin, 52100);
  const r = fzimport.apply(fzDir, engine.store, { users: [], network: true });
  assert.deepStrictEqual(r.networkChanged.sort(), ['pasvMax', 'pasvMin', 'port', 'publicIp']);
  assert.strictEqual(engine.store.settings.pasvMin, 11000);
  assert.strictEqual(engine.store.settings.publicIp, '203.0.113.7');
  // Remise en place pour les autres tests (le serveur de test écoute toujours sur PORT)
  engine.store.updateSettings({ port: PORT, pasvMin: 52100, pasvMax: 52150, publicIp: '' });
});

test('Import avec écrasement : empreinte MD5 reprise', async () => {
  fzimport.apply(fzDir, engine.store, { overwrite: true, users: ['tres.vieux'] });
  (await connect('tres.vieux', 'mdp-md5')).close();
  await assert.rejects(connect('tres.vieux', 'existant'), (e) => e.code === 530);
});
