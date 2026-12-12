'use strict';
// Journal d'audit (fichiers JSONL quotidiens) + compteurs de volume par utilisateur et par jour.
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

function day(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

class Audit extends EventEmitter {
  constructor(dataDir) {
    super();
    this.dir = path.join(dataDir, 'logs');
    fs.mkdirSync(this.dir, { recursive: true });
    this.recent = [];
    this.stream = null;
    this.streamDay = null;
    this.usageFile = path.join(dataDir, 'usage.json');
    this.usage = fs.existsSync(this.usageFile) ? JSON.parse(fs.readFileSync(this.usageFile, 'utf8')) : {};
    this._usageTimer = null;
  }

  _file(d) { return path.join(this.dir, `audit-${d}.jsonl`); }

  log(evt) {
    const entry = { ts: new Date().toISOString(), ...evt };
    const d = day();
    if (this.streamDay !== d) {
      if (this.stream) this.stream.end();
      this.stream = fs.createWriteStream(this._file(d), { flags: 'a' });
      this.streamDay = d;
    }
    this.stream.write(JSON.stringify(entry) + '\n');
    this.recent.push(entry);
    if (this.recent.length > 500) this.recent.shift();
    this.emit('event', entry);
    return entry;
  }

  // Filtre : { from: 'YYYY-MM-DD', to, user, ip, type, text, limit }
  async query(q = {}) {
    const to = q.to || day();
    const from = q.from || to;
    const limit = Math.min(Number(q.limit) || 1000, 50000);
    const files = (await fs.promises.readdir(this.dir))
      .filter((f) => /^audit-\d{4}-\d\d-\d\d\.jsonl$/.test(f))
      .map((f) => f.slice(6, 16))
      .filter((d) => d >= from && d <= to)
      .sort()
      .reverse();
    const types = q.type ? String(q.type).split(',') : null;
    const text = q.text ? String(q.text).toLowerCase() : null;
    const user = q.user ? String(q.user).toLowerCase() : null;
    const out = [];
    for (const d of files) {
      const lines = (await fs.promises.readFile(this._file(d), 'utf8')).split('\n');
      for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
        if (!lines[i]) continue;
        let e;
        try { e = JSON.parse(lines[i]); } catch { continue; }
        if (types && !types.includes(e.type)) continue;
        if (user && String(e.user || '').toLowerCase() !== user) continue;
        if (q.ip && !String(e.ip || '').includes(q.ip)) continue;
        if (text && !JSON.stringify(e).toLowerCase().includes(text)) continue;
        out.push(e);
      }
      if (out.length >= limit) break;
    }
    return out;
  }

  static toCsv(entries) {
    const cols = ['ts', 'type', 'user', 'ip', 'session', 'path', 'target', 'bytes', 'durationMs', 'ok', 'message'];
    const esc = (v) => {
      if (v === undefined || v === null) return '';
      const s = String(v);
      return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return '﻿' + [cols.join(';'), ...entries.map((e) => cols.map((c) => esc(e[c])).join(';'))].join('\r\n');
  }

  purge(retentionDays) {
    if (!retentionDays) return;
    const limit = day(new Date(Date.now() - retentionDays * 86400000));
    for (const f of fs.readdirSync(this.dir)) {
      const m = /^audit-(\d{4}-\d\d-\d\d)\.jsonl$/.exec(f);
      if (m && m[1] < limit) fs.unlinkSync(path.join(this.dir, f));
    }
    for (const d of Object.keys(this.usage)) if (d < limit) delete this.usage[d];
  }

  // --- Compteurs de volume (quotas journaliers + statistiques) ---
  addUsage(user, dir, bytes) {
    if (!bytes) return;
    const d = day();
    const u = ((this.usage[d] ||= {})[user] ||= { up: 0, down: 0, files: 0 });
    const t = (this.usage[d]['*'] ||= { up: 0, down: 0, files: 0 });
    u[dir] += bytes;
    t[dir] += bytes;
    this._scheduleUsageSave();
  }

  countFile(user) {
    const d = day();
    ((this.usage[d] ||= {})[user] ||= { up: 0, down: 0, files: 0 }).files++;
    (this.usage[d]['*'] ||= { up: 0, down: 0, files: 0 }).files++;
    this._scheduleUsageSave();
  }

  getUsage(user, d = day()) {
    return (this.usage[d] && this.usage[d][user]) || { up: 0, down: 0, files: 0 };
  }

  // Historique quotidien : [{ day, up, down, files }] sur N jours
  history(days = 30, user = '*') {
    const out = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = day(new Date(Date.now() - i * 86400000));
      out.push({ day: d, ...this.getUsage(user, d) });
    }
    return out;
  }

  usageByUser(d = day()) {
    const u = this.usage[d] || {};
    return Object.entries(u).filter(([k]) => k !== '*').map(([user, v]) => ({ user, ...v }));
  }

  _scheduleUsageSave() {
    if (this._usageTimer) return;
    this._usageTimer = setTimeout(() => this.flushUsage(), 2000);
  }

  flushUsage() {
    clearTimeout(this._usageTimer);
    this._usageTimer = null;
    const tmp = this.usageFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.usage));
    fs.renameSync(tmp, this.usageFile);
  }

  close() {
    this.flushUsage();
    if (this.stream) this.stream.end();
  }
}

module.exports = { Audit, day };
