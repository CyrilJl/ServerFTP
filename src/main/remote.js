'use strict';
// Client de l'API d'administration du service (127.0.0.1) : RPC + flux d'événements SSE.
const fs = require('fs');
const path = require('path');
const http = require('http');
const { EventEmitter } = require('events');
const { L } = require('../i18n');

class RemoteAdmin extends EventEmitter {
  constructor(dataDir) {
    super();
    this.dataDir = dataDir;
    this.connected = false;
    this.closed = false;
    this.req = null;
  }

  get port() {
    try {
      const cfg = JSON.parse(fs.readFileSync(path.join(this.dataDir, 'config.json'), 'utf8'));
      return (cfg.settings && cfg.settings.adminPort) || 14021;
    } catch { return 14021; }
  }

  get token() {
    try { return fs.readFileSync(path.join(this.dataDir, 'admin-token'), 'utf8').trim(); } catch { return ''; }
  }

  _headers(extra = {}) {
    return { Host: `127.0.0.1:${this.port}`, Authorization: `Bearer ${this.token}`, ...extra };
  }

  call(method, args = [], timeoutMs = 60000) {
    return new Promise((resolve, reject) => {
      const body = JSON.stringify({ method, args });
      const req = http.request({ host: '127.0.0.1', port: this.port, path: '/rpc', method: 'POST', headers: this._headers({ 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }) }, (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (d) => { data += d; });
        res.on('end', () => {
          if (res.statusCode === 403) return reject(new Error(L("Accès refusé par le service (jeton d'administration illisible ?).", 'Access denied by the service (admin token unreadable?).')));
          try {
            const r = JSON.parse(data);
            r.ok ? resolve(r.data) : reject(new Error(r.error));
          } catch (e) { reject(e); }
        });
      });
      req.setTimeout(timeoutMs, () => req.destroy(new Error(L('Le service ne répond pas.', 'The service does not respond.'))));
      req.on('error', (e) => reject(new Error(e.code === 'ECONNREFUSED' ? L('Service ServerFTP injoignable.', 'ServerFTP service unreachable.') : e.message)));
      req.end(body);
    });
  }

  connect() {
    if (this.closed) return;
    const req = http.get({ host: '127.0.0.1', port: this.port, path: '/events', headers: this._headers({ Accept: 'text/event-stream' }) }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return this._lost(); }
      this._setConnected(true);
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          for (const line of block.split('\n')) {
            if (!line.startsWith('data: ')) continue;
            try {
              const { channel, payload } = JSON.parse(line.slice(6));
              this.emit(channel, payload);
            } catch { /* ignoré */ }
          }
        }
      });
      res.on('end', () => this._lost());
      res.on('error', () => this._lost());
    });
    req.setTimeout(40000, () => req.destroy()); // au moins un "ping" toutes les 15 s
    req.on('error', () => this._lost());
    this.req = req;
  }

  _setConnected(v) {
    if (this.connected === v) return;
    this.connected = v;
    this.emit(v ? 'connected' : 'disconnected');
  }

  _lost() {
    if (this.req) { this.req.removeAllListeners('error'); this.req.on('error', () => {}); this.req.destroy(); this.req = null; }
    this._setConnected(false);
    if (!this.closed && !this._retry) this._retry = setTimeout(() => { this._retry = null; this.connect(); }, 2000);
  }

  close() {
    this.closed = true;
    clearTimeout(this._retry);
    if (this.req) this.req.destroy();
    this.removeAllListeners();
  }
}

module.exports = { RemoteAdmin };
