'use strict';
// Test ftptest.net : preuve de travail, analyse de la réponse, cycle de vie du compte temporaire.
// ftptest.net n'est pas appelé : runTest est remplacé par une connexion FTP locale.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ftp = require('basic-ftp');
const { createEngine } = require('../src/engine');
const { proofOfWork, createParser, FtpTester } = require('../src/engine/ftptest');
const { Store } = require('../src/engine/store');

const PORT = 2131;

test('Preuve de travail : HMAC-SHA256(nonce, "selftest|ts|valeurs") avec 20 bits à zéro', async () => {
  const params = [['PROTOCOL', '1'], ['HOST', '203.0.113.5'], ['PORT', '21'], ['USER', 'u'], ['PASS', 'p w&'], ['version', 'ServerFTP/test']];
  const qs = await proofOfWork('selftest', params);
  const q = new URLSearchParams(qs);
  assert.strictEqual(q.get('selftest'), '');
  assert.strictEqual(q.get('PASS'), 'p w&');
  const input = `selftest|${q.get('ts')}|1|203.0.113.5|21|u|p w&|ServerFTP/test`;
  const proof = crypto.createHmac('sha256', Buffer.from(q.get('nonce'), 'hex')).update(input).digest();
  assert.strictEqual(proof.toString('hex'), q.get('proof'));
  assert.ok(proof[0] === 0 && proof[1] === 0 && proof[2] < 16);
  assert.ok(!qs.includes('+'), 'espaces encodés en %20');
});

test('Analyse de la réponse : journal puis résultat, lignes coupées entre deux paquets', () => {
  const html = [
    '<html><body>', '<p class="success">ignoré hors du journal</p>',
    '<div class="log">',
    '<p class="status">ligne de type inconnu</p>',
    '<p class="reply">220 ServerFTP prêt &amp; OK &#233;</p>',
    '<p class="command">USER ftptest-1</p>',
    '<p class="success">Connected</p>',
    '<p class="warning">Server sent unsorted listing</p>',
    '</div>', '<div class="results">',
    '<p class="success">Congratulations, your server <a href="#">works</a>.</p>',
    '<p class="error">jamais lu</p>',
  ].join('\r\n');
  const log = [];
  let result = null;
  const parser = createParser((k, t) => log.push([k, t]), (k, t) => { result = [k, t]; });
  for (let i = 0; i < html.length; i += 7) parser.push(html.slice(i, i + 7));
  assert.ok(parser.end());
  assert.deepStrictEqual(log, [
    ['reply', '220 ServerFTP prêt & OK é'],
    ['command', 'USER ftptest-1'],
    ['warning', 'Server sent unsorted listing'],
  ]);
  assert.deepStrictEqual(result, ['success', 'Congratulations, your server works.']);
});

test('Compte temporaire : utilisable pendant le test, lecture seule, supprimé ensuite et au démarrage', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'serverftp-ftptest-'));
  const dataDir = path.join(tmp, 'data');
  const engine = createEngine(dataDir);
  engine.store.updateSettings({ host: '127.0.0.1', port: PORT, pasvMin: 52100, pasvMax: 52120, tlsMode: 'allow' });
  await engine.server.start();
  try {
    const events = [];
    let seen = null;
    const tester = new FtpTester(engine, {
      version: 'ServerFTP/test',
      emit: (e) => events.push(e),
      runTestFn: async ({ host, port, user, pass, protocol, onLog }) => {
        assert.strictEqual(protocol, '1');
        assert.ok(!engine.store.listUsers().some((u) => u.name === user), 'compte masqué dans la liste');
        const c = new ftp.Client(10000);
        await c.access({ host, port, user, password: pass, secure: true, secureOptions: { rejectUnauthorized: false } });
        seen = (await c.list()).map((e) => e.name);
        await assert.rejects(c.uploadFrom(require('stream').Readable.from(Buffer.from('x')), 'x.txt'));
        c.close();
        onLog('reply', '230 ok');
        return { kind: 'success', text: 'works' };
      },
    });
    assert.throws(() => tester.start({ hosts: '', port: PORT, protocol: '1' }), /hôte|host/i);
    const r = tester.start({ hosts: '127.0.0.1', port: PORT, protocol: '1' });
    assert.match(r.user, /^ftptest-[0-9a-f]{12}$/);
    assert.ok(tester.running);
    assert.throws(() => tester.start({ hosts: '127.0.0.1', port: PORT, protocol: '1' }), /cours|running/i);
    await tester.current.done;
    assert.deepStrictEqual(seen, []);
    assert.ok(!tester.running);
    assert.ok(!engine.store.findUserByName(r.user), 'compte supprimé');
    assert.deepStrictEqual(events.map((e) => e.type), ['log', 'log', 'log', 'result', 'end']);
    assert.strictEqual(events[3].kind, 'success');

    // Arrêt en plein test : compte supprimé, résultat « interrompu »
    tester.runTestFn = ({ signal }) => new Promise((_res, rej) => signal.addEventListener('abort', () => rej(new Error('aborted'))));
    events.length = 0;
    const t2 = tester.start({ hosts: '127.0.0.1', port: PORT, protocol: '1' });
    assert.ok(engine.store.findUserByName(t2.user));
    await tester.stop();
    assert.ok(!engine.store.findUserByName(t2.user));
    assert.strictEqual(events.find((e) => e.type === 'result').kind, 'warning');

    // Compte temporaire resté dans config.json (arrêt brutal) : supprimé au chargement
    engine.store.saveUser({ name: 'ftptest-reste', password: 'x', temporary: true });
    const reloaded = new Store(dataDir);
    assert.ok(!reloaded.findUserByName('ftptest-reste'));
  } finally {
    await engine.server.close();
    engine.audit.close();
  }
});
