'use strict';
// Fichiers de service générés pour Linux (systemd, polkit) et macOS (launchd) : contenu et échappement.
const test = require('node:test');
const assert = require('node:assert');
const linux = require('../src/main/service-linux');
const mac = require('../src/main/service-mac');
const { shq } = require('../src/main/service-posix');

const opts = { dataDir: '/home/al ice/.config/ServerFTP/data', execPath: '/opt/ServerFTP/serverftp', hostScript: '/opt/ServerFTP/resources/app/src/service/host.js', user: 'alice' };

test('Unité systemd : utilisateur, environnement, ports < 1024, échappement', () => {
  const u = linux.unitText({ ...opts, dataDir: '/data/100%/"x"$HOME' });
  assert.match(u, /^User=alice$/m);
  assert.match(u, /^Environment="ELECTRON_RUN_AS_NODE=1"$/m);
  assert.match(u, /^Environment="FTPSERVER_DATA=\/data\/100%%\/\\"x\\"\$\$HOME"$/m);
  assert.match(u, /^ExecStart="\/opt\/ServerFTP\/serverftp" "\/opt\/ServerFTP\/resources\/app\/src\/service\/host.js"$/m);
  assert.match(u, /^AmbientCapabilities=CAP_NET_BIND_SERVICE$/m);
  assert.match(u, /^WantedBy=multi-user.target$/m);
});

test('Règle polkit : limitée au service et à l\'utilisateur', () => {
  const r = linux.ruleText('alice');
  assert.match(r, /action.lookup\("unit"\) == "serverftp.service"/);
  assert.match(r, /subject.user == "alice"/);
});

test('LaunchDaemon : arguments, environnement, compte, échappement XML', () => {
  const p = mac.plistText({ ...opts, dataDir: '/Users/a&b/data' });
  assert.match(p, /<key>Label<\/key><string>fr.serverftp.service<\/string>/);
  assert.match(p, /<string>\/opt\/ServerFTP\/serverftp<\/string><string>\/opt\/ServerFTP\/resources\/app\/src\/service\/host.js<\/string>/);
  assert.match(p, /<key>FTPSERVER_DATA<\/key><string>\/Users\/a&amp;b\/data<\/string>/);
  assert.match(p, /<key>UserName<\/key><string>alice<\/string>/);
  assert.match(p, /<key>StandardOutPath<\/key><string>\/Users\/a&amp;b\/data\/service\/logs\/service.log<\/string>/);
});

test('Argument shell entre apostrophes', () => {
  assert.strictEqual(shq("/a b/c'd"), `'/a b/c'\\''d'`);
});
