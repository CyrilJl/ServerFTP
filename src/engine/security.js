'use strict';
// Filtrage IP (listes blanche/noire en CIDR), anti-bruteforce et bannissements.
const fs = require('fs');
const path = require('path');
const { L } = require('../i18n');
const net = require('net');
const { EventEmitter } = require('events');

function normalizeIp(ip) {
  ip = String(ip || '');
  if (ip.startsWith('::ffff:') && net.isIPv4(ip.slice(7))) return ip.slice(7);
  return ip;
}

function ipToBigInt(ip) {
  if (net.isIPv4(ip)) return { v: 4, n: ip.split('.').reduce((a, o) => (a << 8n) + BigInt(Number(o)), 0n) };
  if (net.isIPv6(ip)) {
    let [head, tail] = ip.split('::');
    const h = head ? head.split(':') : [];
    const t = tail !== undefined ? (tail ? tail.split(':') : []) : null;
    // IPv4 embarquée en fin d'adresse
    const fix = (arr) => arr.flatMap((p) => (p.includes('.') ? (() => { const b = p.split('.').map(Number); return [((b[0] << 8) | b[1]).toString(16), ((b[2] << 8) | b[3]).toString(16)]; })() : [p]));
    const hh = fix(h);
    const tt = t ? fix(t) : [];
    const groups = t ? [...hh, ...Array(8 - hh.length - tt.length).fill('0'), ...tt] : hh;
    return { v: 6, n: groups.reduce((a, g) => (a << 16n) + BigInt(parseInt(g || '0', 16)), 0n) };
  }
  return null;
}

// Accepte "1.2.3.4", "1.2.3.0/24", "2001:db8::/32", "*"
function matchRule(ip, rule) {
  rule = String(rule).trim();
  if (!rule) return false;
  if (rule === '*') return true;
  const [addr, bitsStr] = rule.split('/');
  const a = ipToBigInt(normalizeIp(ip));
  const b = ipToBigInt(normalizeIp(addr));
  if (!a || !b || a.v !== b.v) return false;
  const total = a.v === 4 ? 32 : 128;
  const bits = bitsStr === undefined ? total : Math.max(0, Math.min(total, Number(bitsStr)));
  const shift = BigInt(total - bits);
  return a.n >> shift === b.n >> shift;
}

function isValidRule(rule) {
  rule = String(rule).trim();
  if (rule === '*') return true;
  const [addr, bits] = rule.split('/');
  if (!net.isIP(addr)) return false;
  if (bits === undefined) return true;
  const max = net.isIPv4(addr) ? 32 : 128;
  return /^\d+$/.test(bits) && Number(bits) <= max;
}

class Security extends EventEmitter {
  constructor(store, audit, dataDir) {
    super();
    this.store = store;
    this.audit = audit;
    this.file = path.join(dataDir, 'bans.json');
    this.bans = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : [];
    this.failures = new Map(); // ip -> [timestamps]
  }

  _save() {
    fs.writeFileSync(this.file, JSON.stringify(this.bans, null, 2));
    this.emit('change');
  }

  _cleanBans() {
    const now = Date.now();
    const before = this.bans.length;
    this.bans = this.bans.filter((b) => !b.until || new Date(b.until).getTime() > now);
    if (this.bans.length !== before) this._save();
  }

  listBans() {
    this._cleanBans();
    return this.bans.slice();
  }

  isBanned(ip) {
    this._cleanBans();
    ip = normalizeIp(ip);
    return this.bans.find((b) => matchRule(ip, b.ip)) || null;
  }

  // Contrôle à la connexion
  check(ip) {
    ip = normalizeIp(ip);
    const ban = this.isBanned(ip);
    if (ban) return { ok: false, reason: L(`banni (${ban.reason || 'manuel'})`, `banned (${ban.reason || 'manual'})`) };
    const sec = this.store.security;
    if (sec.denyList.some((r) => matchRule(ip, r))) return { ok: false, reason: L('liste noire', 'deny list') };
    if (sec.allowList.length && !sec.allowList.some((r) => matchRule(ip, r))) return { ok: false, reason: L('hors liste blanche', 'not in allow list') };
    return { ok: true };
  }

  ban(ip, minutes, reason = L('manuel', 'manual')) {
    ip = normalizeIp(ip);
    if (!isValidRule(ip)) throw new Error(L('Adresse IP ou CIDR invalide.', 'Invalid IP address or CIDR.'));
    this.bans = this.bans.filter((b) => b.ip !== ip);
    const entry = {
      ip,
      reason,
      since: new Date().toISOString(),
      until: minutes ? new Date(Date.now() + minutes * 60000).toISOString() : null,
    };
    this.bans.push(entry);
    this._save();
    this.audit.log({ type: 'ban', ip, message: `${reason}${minutes ? ` (${minutes} min)` : L(' (permanent)', ' (permanent)')}` });
    this.emit('banned', entry);
    return entry;
  }

  unban(ip) {
    this.bans = this.bans.filter((b) => b.ip !== ip);
    this.failures.delete(ip);
    this._save();
    this.audit.log({ type: 'unban', ip });
  }

  // Retourne true si l'IP vient d'être bannie
  recordFailure(ip) {
    ip = normalizeIp(ip);
    const bf = this.store.security.bruteforce;
    if (!bf.enabled) return false;
    const now = Date.now();
    const windowMs = bf.windowMin * 60000;
    const list = (this.failures.get(ip) || []).filter((t) => now - t < windowMs);
    list.push(now);
    this.failures.set(ip, list);
    if (list.length >= bf.maxFailures) {
      this.failures.delete(ip);
      this.ban(ip, bf.banMin, L(`${list.length} échecs de connexion`, `${list.length} failed logins`));
      return true;
    }
    return false;
  }

  recordSuccess(ip) { this.failures.delete(normalizeIp(ip)); }
}

module.exports = { Security, matchRule, isValidRule, normalizeIp };
