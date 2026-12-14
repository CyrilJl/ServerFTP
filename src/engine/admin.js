'use strict';
// API d'administration commune : utilisée en direct par l'application (mode local)
// ou exposée par le service Windows via l'API HTTP locale (mode service).
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { isValidRule } = require('./security');
const fzImport = require('./fzimport');
const { FtpTester } = require('./ftptest');
const { L } = require('../i18n');

function checkRules(list, label) {
  const bad = (list || []).filter((r) => !isValidRule(r));
  if (bad.length) throw new Error(L(`${label} : entrée(s) invalide(s) ${bad.join(', ')}`, `${label}: invalid entry(ies) ${bad.join(', ')}`));
}

class AdminApi extends EventEmitter {
  constructor(engine, { version = '' } = {}) {
    super();
    this.engine = engine;
    this.version = version;
    const { store, server, audit, security } = engine;
    server.on('tick', (t) => this.emit('tick', { ...t, status: server.status() }));
    server.on('status', () => this.emit('state', this.state()));
    audit.on('event', (e) => this.emit('audit', e));
    store.on('change', () => this.emit('state', this.state()));
    security.on('change', () => this.emit('state', this.state()));
    this.ftpTester = new FtpTester(engine, { version: `ServerFTP/${version || 'dev'}`, emit: (e) => this.emit('ftptest', e) });
  }

  state() {
    const { store, server, security, dataDir } = this.engine;
    return {
      status: server.status(),
      settings: store.settings,
      security: store.security,
      users: store.listUsers(),
      groups: store.listGroups(),
      bans: security.listBans(),
      dataDir,
      version: this.version,
      ftptestRunning: this.ftpTester.running,
    };
  }

  // Méthodes appelables (nom = canal IPC / méthode RPC)
  get methods() {
    const { store, server, audit, security, dataDir } = this.engine;
    return {
      ping: () => 'pong',
      state: () => this.state(),
      'server:start': () => server.start(),
      'server:stop': () => server.stop(),
      'server:restart': async () => { await server.stop(); await server.start(); },

      'settings:save': (patch) => {
        const p = { ...patch };
        for (const k of ['port', 'pasvMin', 'pasvMax', 'idleTimeoutSec', 'maxSessions', 'logRetentionDays', 'adminPort']) if (k in p) p[k] = Number(p[k]);
        if ('port' in p && !(p.port >= 1 && p.port <= 65535)) throw new Error(L('Port invalide.', 'Invalid port.'));
        const pmin = p.pasvMin ?? store.settings.pasvMin;
        const pmax = p.pasvMax ?? store.settings.pasvMax;
        if (!(pmin >= 1024 && pmax <= 65535 && pmin <= pmax)) throw new Error(L('Plage de ports passifs invalide (1024-65535).', 'Invalid passive port range (1024-65535).'));
        const before = store.settings;
        const restart = ['host', 'port', 'tlsMode', 'certFile', 'keyFile'].some((k) => k in p && p[k] !== before[k]);
        store.updateSettings(p);
        return { restartNeeded: restart && server.running };
      },

      'security:save': (patch) => {
        checkRules(patch.allowList, L('Liste blanche', 'Allow list'));
        checkRules(patch.denyList, L('Liste noire', 'Deny list'));
        return store.updateSecurity(patch);
      },

      'users:save': (u) => {
        for (const ip of u.allowedIps || []) if (!isValidRule(ip)) throw new Error(L(`IP autorisée invalide : ${ip}`, `Invalid allowed IP: ${ip}`));
        return store.saveUser(u);
      },
      'users:delete': (id) => { server.kickUser(id, L('Compte supprimé.', 'Account deleted.')); store.deleteUser(id); },
      'users:kick': (id) => server.kickUser(id, L("Déconnecté par l'administrateur.", 'Disconnected by the administrator.')),
      'users:disk': (id) => server.diskUsageFor(id),
      'groups:save': (g) => store.saveGroup(g),
      'groups:delete': (id) => store.deleteGroup(id),

      'bans:add': (ip, minutes, reason) => security.ban(ip, Number(minutes) || 0, reason || L('manuel', 'manual')),
      'bans:remove': (ip) => security.unban(ip),
      'sessions:kick': (id) => server.kick(id),

      'audit:query': (q) => audit.query(q),
      stats: () => ({
        history: server.history,
        daily: audit.history(30),
        byUser: audit.usageByUser(),
        recent: audit.recent.slice(-60).reverse(),
      }),

      'tls:regenerate': async () => {
        for (const f of ['cert.pem', 'key.pem']) fs.rmSync(path.join(dataDir, f), { force: true });
        await server.reloadTls();
        return server.status().tls;
      },

      // Test depuis Internet via ftptest.net ; le journal arrive par l'événement « ftptest »
      'ftptest:start': (opts) => {
        const r = this.ftpTester.start(opts || {});
        this.emit('state', this.state());
        return r;
      },
      'ftptest:stop': () => { this.ftpTester.stop(); },

      // Import FileZilla Server : lecture faite par le processus qui détient le moteur
      // (le service tourne en SYSTEM et peut lire C:\ProgramData\filezilla-server).
      'import:detect': () => fzImport.detect(),
      'import:preview': (dir) => fzImport.preview(dir, store),
      'import:apply': (dir, options) => {
        const r = fzImport.apply(dir, store, options);
        const net = r.networkChanged.length ? L(`, réseau : ${r.networkChanged.join(', ')}`, `, network: ${r.networkChanged.join(', ')}`) : '';
        audit.log({ type: 'import', message: L(`FileZilla : ${r.users} utilisateur(s), ${r.groups} groupe(s)${net}`, `FileZilla: ${r.users} user(s), ${r.groups} group(s)${net}`) });
        // Ports passifs et IP publique s'appliquent aux prochaines connexions ; le port d'écoute
        // demande un redémarrage du serveur (laissé à l'administrateur : il ferme les sessions).
        return { ...r, restartNeeded: r.networkChanged.includes('port') && server.running };
      },
    };
  }

  async call(method, args = []) {
    const fn = this.methods[method];
    if (!fn) throw new Error(L(`Méthode inconnue : ${method}`, `Unknown method: ${method}`));
    return fn(...args);
  }
}

module.exports = { AdminApi };
