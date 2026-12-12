'use strict';
// Tests d'intégration : un vrai client FTP (basic-ftp) contre le moteur.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Readable, Writable } = require('stream');
const ftp = require('basic-ftp');
const { createEngine } = require('../src/engine');

const PORT = 2121;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'serverftp-test-'));
const dataDir = path.join(tmp, 'data');
const root = path.join(tmp, 'root');
const ro = path.join(tmp, 'ro');
const secret = path.join(tmp, 'secret.txt');
fs.mkdirSync(root);
fs.mkdirSync(ro);
fs.writeFileSync(path.join(ro, 'lisible.txt'), 'lecture seule');
fs.writeFileSync(secret, 'NE DOIT PAS SORTIR');

const ALL = { list: true, read: true, write: true, delete: true, rename: true, mkdir: true };
const READ = { list: true, read: true, write: false, delete: false, rename: false, mkdir: false };

let engine;

async function connect(user, password = 'secret123', secure = false) {
  const c = new ftp.Client(10000);
  await c.access({ host: '127.0.0.1', port: PORT, user, password, secure, secureOptions: { rejectUnauthorized: false } });
  return c;
}

async function download(c, remote) {
  const chunks = [];
  await c.downloadTo(new Writable({ write(ch, _e, cb) { chunks.push(ch); cb(); } }), remote);
  return Buffer.concat(chunks);
}

test.before(async () => {
  engine = createEngine(dataDir);
  const { store } = engine;
  store.updateSettings({ host: '127.0.0.1', port: PORT, pasvMin: 52000, pasvMax: 52050, tlsMode: 'allow' });
  store.updateSecurity({ bruteforce: { enabled: true, maxFailures: 3, windowMin: 10, banMin: 5 } });
  const g = store.saveGroup({ name: 'lecteurs', mounts: [{ virtualPath: '/ro', localPath: ro, perms: READ }] });
  store.saveUser({ name: 'alice', password: 'secret123', groups: [g.id], mounts: [{ virtualPath: '/', localPath: root, perms: ALL }] });
  store.saveUser({ name: 'bob', password: 'secret123', mounts: [{ virtualPath: '/', localPath: path.join(tmp, 'bob'), perms: ALL }], limits: { quotaMB: 1 } });
  fs.mkdirSync(path.join(tmp, 'bob'));
  store.saveUser({ name: 'carol', password: 'secret123', groups: [g.id], limits: { downKBps: 256 } });
  store.saveUser({ name: 'dave', password: 'secret123', enabled: false, mounts: [{ virtualPath: '/', localPath: root, perms: ALL }] });
  await engine.server.start();
});

test.after(async () => {
  await engine.server.close();
  engine.audit.close();
});

test('FTP en clair : envoi, listing, téléchargement, renommage, suppression', async () => {
  const c = await connect('alice');
  const data = crypto.randomBytes(300 * 1024);
  await c.uploadFrom(Readable.from(data), 'fichier.bin');
  const list = await c.list();
  const names = list.map((e) => e.name).sort();
  assert.deepStrictEqual(names, ['fichier.bin', 'ro']);
  assert.strictEqual(list.find((e) => e.name === 'fichier.bin').size, data.length);
  assert.ok((await download(c, 'fichier.bin')).equals(data));
  await c.ensureDir('/sous/dossier');
  assert.strictEqual(await c.pwd(), '/sous/dossier');
  await c.cd('/');
  await c.rename('fichier.bin', 'sous/renomme.bin');
  assert.ok(fs.existsSync(path.join(root, 'sous', 'renomme.bin')));
  await c.remove('sous/renomme.bin');
  await c.removeDir('sous');
  assert.deepStrictEqual(fs.readdirSync(root), []);
  c.close();
});

test('Reprise de téléchargement (REST)', async () => {
  const c = await connect('alice');
  const data = crypto.randomBytes(100000);
  fs.writeFileSync(path.join(root, 'reprise.bin'), data);
  const chunks = [];
  await c.downloadTo(new Writable({ write(ch, _e, cb) { chunks.push(ch); cb(); } }), 'reprise.bin', 40000);
  assert.ok(Buffer.concat(chunks).equals(data.subarray(40000)));
  fs.unlinkSync(path.join(root, 'reprise.bin'));
  c.close();
});

test('Montage en lecture seule : écriture et suppression refusées', async () => {
  const c = await connect('alice');
  assert.strictEqual((await download(c, '/ro/lisible.txt')).toString(), 'lecture seule');
  await assert.rejects(c.uploadFrom(Readable.from(Buffer.from('x')), '/ro/nouveau.txt'), (e) => e.code === 550);
  await assert.rejects(c.remove('/ro/lisible.txt'), (e) => e.code === 550);
  await assert.rejects(c.rename('/ro/lisible.txt', '/ro/x.txt'), (e) => e.code === 550);
  assert.ok(!fs.existsSync(path.join(ro, 'nouveau.txt')));
  c.close();
});

test("Pas d'évasion hors des montages (.., chemins Windows, flux NTFS)", async () => {
  const c = await connect('alice');
  await c.cd('../../..');
  assert.strictEqual(await c.pwd(), '/');
  await assert.rejects(download(c, '../secret.txt'), (e) => e.code === 550);
  await assert.rejects(download(c, '..\\secret.txt'), (e) => e.code === 550);
  await assert.rejects(download(c, secret), (e) => e.code === 550 || e.code === 553);
  await assert.rejects(c.uploadFrom(Readable.from(Buffer.from('x')), 'a.txt:flux'), (e) => e.code === 553);
  await assert.rejects(c.uploadFrom(Readable.from(Buffer.from('x')), 'NUL'), (e) => e.code === 553);
  c.close();
});

test('Racine virtuelle composée de montages de groupe (carol)', async () => {
  const c = await connect('carol');
  const list = await c.list();
  assert.deepStrictEqual(list.map((e) => e.name), ['ro']);
  await assert.rejects(c.uploadFrom(Readable.from(Buffer.from('x')), '/test.txt'), (e) => e.code === 550);
  c.close();
});

test('FTPS explicite (AUTH TLS + PROT P) : envoi et téléchargement chiffrés', async () => {
  const c = await connect('alice', 'secret123', true);
  const data = crypto.randomBytes(200 * 1024);
  await c.uploadFrom(Readable.from(data), 'tls.bin');
  assert.ok((await download(c, 'tls.bin')).equals(data));
  const sess = engine.server.listSessions().find((s) => s.user === 'alice');
  assert.strictEqual(sess.secure, true);
  assert.strictEqual(sess.prot, 'P');
  await c.remove('tls.bin');
  c.close();
});

test('Quota disque : envoi au-delà de 1 Mo interrompu et fichier partiel supprimé', async () => {
  const c = await connect('bob');
  await c.uploadFrom(Readable.from(crypto.randomBytes(600 * 1024)), 'a.bin');
  // Le serveur coupe la connexion de données : selon le timing, le client voit 552 ou ECONNRESET.
  await assert.rejects(c.uploadFrom(Readable.from(crypto.randomBytes(600 * 1024)), 'b.bin'), (e) => e.code === 552 || e.code === 'ECONNRESET');
  c.close();
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(!fs.existsSync(path.join(tmp, 'bob', 'b.bin')));
  const ev = engine.audit.recent.filter((e) => e.type === 'upload' && e.user === 'bob');
  assert.strictEqual(ev.at(-1).ok, false);
  assert.match(ev.at(-1).message, /quota/i);
});

test('Limite de débit : 256 Ko/s respectée', async () => {
  fs.writeFileSync(path.join(ro, 'gros.bin'), crypto.randomBytes(768 * 1024));
  const c = await connect('carol');
  const t0 = Date.now();
  await download(c, '/ro/gros.bin');
  const secs = (Date.now() - t0) / 1000;
  assert.ok(secs >= 2.4, `trop rapide : ${secs}s`);
  assert.ok(secs < 5, `trop lent : ${secs}s`);
  c.close();
});

test('Montage avec chemin local relatif ignoré (jamais résolu dans le dossier courant)', () => {
  const { VFS } = require('../src/engine/vfs');
  const v = new VFS([{ virtualPath: '/', localPath: '.', perms: ALL }, { virtualPath: '/ok', localPath: root, perms: ALL }]);
  assert.strictEqual(v.find('/x.txt'), null);
  assert.ok(v.find('/ok/x.txt'));
});

test('Format brut de FEAT et MLST (lignes de contenu préfixées par un espace)', async () => {
  const net = require('net');
  const sock = net.connect(PORT, '127.0.0.1');
  let buf = '';
  sock.on('data', (d) => { buf += d.toString('utf8'); });
  const until = async (re) => { for (let i = 0; i < 100 && !re.test(buf); i++) await new Promise((r) => setTimeout(r, 20)); };
  await until(/^220 /m);
  sock.write('FEAT\r\n');
  await until(/^211 /m);
  const feat = buf.split('\r\n').filter((l) => l && !l.startsWith('220'));
  assert.match(feat[0], /^211-/);
  assert.match(feat.at(-1), /^211 /);
  for (const l of feat.slice(1, -1)) assert.match(l, /^ [A-Z]/, `ligne FEAT invalide : "${l}"`);
  assert.ok(feat.includes(' AUTH TLS') && feat.includes(' MLSD'));
  buf = '';
  sock.write('USER alice\r\nPASS secret123\r\nMLST /\r\n');
  await until(/^250 /m);
  const mlst = buf.split('\r\n').filter((l) => l);
  const i = mlst.findIndex((l) => l.startsWith('250-'));
  assert.match(mlst[i + 1], /^ type=/);
  sock.end('QUIT\r\n');
});

test('Compte désactivé refusé', async () => {
  await assert.rejects(connect('dave'), (e) => e.code === 530);
});

test('Modification des droits appliquée à une session ouverte', async () => {
  const c = await connect('alice');
  const u = engine.store.findUserByName('alice');
  engine.store.saveUser({ id: u.id, name: 'alice', mounts: [{ virtualPath: '/', localPath: root, perms: READ }] });
  await assert.rejects(c.uploadFrom(Readable.from(Buffer.from('x')), 'apres.txt'), (e) => e.code === 550);
  engine.store.saveUser({ id: u.id, name: 'alice', mounts: [{ virtualPath: '/', localPath: root, perms: ALL }] });
  c.close();
});

test('Journal d\'audit : transferts enregistrés avec octets et durée', async () => {
  engine.audit.stream.end();
  engine.audit.stream = null;
  engine.audit.streamDay = null;
  await new Promise((r) => setTimeout(r, 100));
  const ev = await engine.audit.query({ type: 'upload', user: 'alice' });
  const tlsUp = ev.find((e) => e.path === '/tls.bin');
  assert.ok(tlsUp, 'événement upload absent');
  assert.strictEqual(tlsUp.bytes, 200 * 1024);
  assert.strictEqual(tlsUp.ok, true);
  assert.ok(typeof tlsUp.durationMs === 'number');
  const usage = engine.audit.getUsage('alice');
  assert.ok(usage.up >= 500 * 1024 && usage.down >= 500 * 1024);
});

test('Anti-bruteforce : bannissement après 3 échecs', async () => {
  // Au 3e échec le bannissement coupe aussi la session fautive (421).
  for (let i = 0; i < 3; i++) await assert.rejects(connect('alice', 'mauvais'), (e) => e.code === 530 || e.code === 421);
  assert.ok(engine.security.isBanned('127.0.0.1'));
  await assert.rejects(connect('alice'), (e) => e.code === 421);
  assert.ok(engine.audit.recent.some((e) => e.type === 'rejected' && /banni|banned/.test(e.message)));
  engine.security.unban('127.0.0.1');
  const c = await connect('alice');
  c.close();
});

test('TLS obligatoire : connexion en clair refusée', async () => {
  engine.store.updateSettings({ tlsMode: 'require' });
  await assert.rejects(connect('alice'), (e) => e.code === 530);
  const c = await connect('alice', 'secret123', true);
  c.close();
  engine.store.updateSettings({ tlsMode: 'allow' });
});

test('Langue : réponses FTP en anglais ou en français selon les paramètres', async () => {
  const before = engine.store.settings.lang;
  for (const [lang, re] of [['en', /^230 Welcome alice\./], ['fr', /^230 Bienvenue alice\./]]) {
    engine.store.updateSettings({ lang });
    const c = await connect('alice');
    const r = await c.send('NOOP');
    assert.strictEqual(r.code, 200);
    c.close();
    const sock = require('net').connect(PORT, '127.0.0.1');
    const lines = [];
    await new Promise((resolve) => {
      sock.on('data', (d) => {
        lines.push(...d.toString().split('\r\n').filter(Boolean));
        if (lines.length === 1) sock.write('USER alice\r\nPASS secret123\r\n');
        if (lines.some((l) => l.startsWith('230'))) resolve();
      });
    });
    assert.match(lines.find((l) => l.startsWith('230')), re);
    sock.end('QUIT\r\n');
  }
  engine.store.updateSettings({ lang: before });
});
