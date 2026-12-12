'use strict';
// Lancement sans interface : node src/cli.js [dossier-données]
const path = require('path');
const { createEngine } = require('./engine');

const dataDir = path.resolve(process.argv[2] || process.env.FTPSERVER_DATA || path.join(__dirname, '..', 'data'));
const engine = createEngine(dataDir);
engine.audit.on('event', (e) => console.log(`${e.ts} ${e.type.padEnd(13)} ${e.user || '-'} ${e.ip || ''} ${e.path || ''} ${e.message || ''}`));
engine.server.start().then(
  () => console.log(`ServerFTP démarré (données : ${dataDir})`),
  (e) => { console.error(e.message); process.exit(1); },
);
const shutdown = async () => { await engine.server.close(); engine.audit.close(); process.exit(0); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
