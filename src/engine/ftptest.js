'use strict';
// Test de configuration depuis Internet via https://ftptest.net/ (service de l'auteur de FileZilla).
// Même protocole que le testeur intégré de FileZilla Server : requête POST, paramètres dans l'URL,
// accompagnés d'une preuve de travail calculée localement (HMAC-SHA256, 20 bits à zéro).
// ftptest.net se connecte alors au serveur et renvoie son journal en HTML, ligne par ligne.
const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const path = require('path');
const { L } = require('../i18n');

const DIFFICULTY = 20;

// Preuve de travail : tirer un nonce de 32 octets jusqu'à ce que
// HMAC-SHA256(clé = nonce, "selftest|ts|v1|v2|…") commence par DIFFICULTY bits à zéro.
// ~1 million d'essais en moyenne (≈ 4 s), découpés en tranches de ~15 ms pour ne pas bloquer
// les sessions FTP en cours.
async function proofOfWork(name, params, { difficulty = DIFFICULTY, signal } = {}) {
  const full = Math.floor(difficulty / 8);
  const rest = difficulty % 8;
  const values = params.map(([, v]) => v).join('|');
  for (;;) {
    if (signal && signal.aborted) throw new Error('aborted');
    const ts = String(Math.floor(Date.now() / 1000));
    const input = `${name}|${ts}|${values}`;
    const nonce = crypto.randomBytes(32); // aléatoire par tranche, compteur dans les 4 premiers octets
    for (let i = 0; i < 4000; i++) {
      nonce.writeUInt32LE(i, 0);
      const proof = crypto.createHmac('sha256', nonce).update(input).digest();
      let ok = true;
      for (let b = 0; b < full && ok; b++) if (proof[b]) ok = false;
      if (ok && rest && proof[full] >= 1 << (8 - rest)) ok = false;
      if (ok) {
        const q = [[name, ''], ['ts', ts], ['nonce', nonce.toString('hex')], ['proof', proof.toString('hex')], ...params];
        // Ordre alphabétique sans casse, comme le query_string de libfilezilla
        q.sort((a, b) => a[0].toLowerCase().localeCompare(b[0].toLowerCase()));
        return q.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
      }
    }
    await new Promise((r) => setImmediate(r));
  }
}

const P_TYPES = ['success', 'warning', 'error', 'command', 'reply', 'listing'];
const CAN_BE_RESULT = new Set(['success', 'warning', 'error']);

function htmlText(s) {
  return s.replace(/<[^>]*>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(Number(d)))
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_m, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[e]));
}

// Analyse incrémentale de la page renvoyée : <div class="log"> puis <div class="results">,
// une ligne par <p class="success|warning|error|command|reply|listing">.
function createParser(onLog, onResult) {
  let state = 'waiting';
  let buf = '';
  const line = (raw) => {
    const l = raw.trim();
    if (state === 'waiting' && l === '<div class="log">') { state = 'log'; return; }
    if (l === '<div class="results">') { state = 'results'; return; }
    if (state !== 'log' && state !== 'results') return;
    const m = /^<p class="([a-z]+)">(.*?)(<\/p>)?$/.exec(l);
    if (!m || !P_TYPES.includes(m[1])) return;
    const kind = m[1];
    const text = htmlText(m[2]);
    if (state === 'results') {
      if (CAN_BE_RESULT.has(kind)) { state = 'ended'; onResult(kind, text); }
    } else if (kind !== 'success') {
      onLog(kind, text);
    }
  };
  return {
    push(chunk) {
      buf += chunk;
      let i;
      while (state !== 'ended' && (i = buf.search(/\r?\n/)) >= 0) {
        line(buf.slice(0, i));
        buf = buf.slice(buf[i] === '\r' ? i + 2 : i + 1);
      }
    },
    end() { if (state !== 'ended' && buf) line(buf); buf = ''; return state === 'ended'; },
  };
}

// Lance un test pour un hôte. protocol : '1' = TLS explicite, '0' = repli en FTP clair autorisé.
// onLog(kind, text) pour chaque ligne du journal ; résout { kind, text } (résultat final).
async function runTest({ host, port, user, pass, protocol, version, signal, onLog, url = 'https://ftptest.net/' }) {
  const qs = await proofOfWork('selftest', [
    ['PROTOCOL', String(protocol)],
    ['HOST', host],
    ['PORT', String(port)],
    ['USER', user],
    ['PASS', pass],
    ['version', version],
  ], { signal });
  return new Promise((resolve, reject) => {
    let result = null;
    const parser = createParser(onLog, (kind, text) => { result = { kind, text }; });
    const req = https.request(`${url}?${qs}`, {
      method: 'POST',
      headers: { 'User-Agent': version, 'Content-Length': 0 },
      signal,
    }, (res) => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        resolve({ kind: 'error', text: `HTTP ${res.statusCode} ${res.statusMessage || ''}`.trim() });
        return;
      }
      res.setEncoding('utf8');
      res.on('data', (d) => {
        parser.push(d);
        if (result) { res.destroy(); resolve(result); }
      });
      res.on('end', () => {
        parser.end();
        resolve(result || { kind: 'error', text: null });
      });
      res.on('error', (e) => { if (!result) reject(e); });
    });
    req.setTimeout(120000, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

// Déroulé complet : compte temporaire (lecture seule, dossier vide), un test par hôte,
// suppression du compte à la fin, à l'arrêt, ou au plus tard après MAX_MS.
const MAX_MS = 15 * 60 * 1000;

class FtpTester {
  constructor(engine, { version, emit, runTestFn = runTest }) {
    this.engine = engine;
    this.version = version;
    this.emit = emit; // emit({ type: 'log'|'result'|'end', host, kind, text })
    this.runTestFn = runTestFn;
    this.current = null;
  }

  get running() { return !!this.current; }

  start({ hosts, port, protocol }) {
    const { store, server, audit, dataDir } = this.engine;
    if (this.current) throw new Error(L('Un test est déjà en cours.', 'A test is already running.'));
    if (!server.status().running) throw new Error(L('Le serveur FTP est arrêté.', 'The FTP server is stopped.'));
    const list = [...new Set(String(hosts || '').split(/[\s,;]+/).filter(Boolean))];
    if (!list.length) throw new Error(L('Indiquer au moins un hôte (IP publique ou nom de domaine).', 'Enter at least one host (public IP or domain name).'));
    const p = Number(port);
    if (!(p >= 1 && p <= 65535)) throw new Error(L('Port invalide.', 'Invalid port.'));

    const dir = path.join(dataDir, 'ftptest');
    fs.mkdirSync(dir, { recursive: true });
    const name = `ftptest-${crypto.randomBytes(6).toString('hex')}`;
    const pass = crypto.randomBytes(18).toString('base64url');
    const user = store.saveUser({
      name,
      password: pass,
      temporary: true,
      description: L('Compte temporaire du test ftptest.net', 'Temporary ftptest.net test account'),
      mounts: [{ virtualPath: '/', localPath: dir, perms: { list: true, read: true } }],
    });
    audit.log({ type: 'ftptest', user: name, message: L(`Test ftptest.net : compte temporaire créé (${list.join(', ')})`, `ftptest.net test: temporary account created (${list.join(', ')})`) });

    const ac = new AbortController();
    const cur = { ac, userId: user.id, name };
    cur.timer = setTimeout(() => this.stop(), MAX_MS);
    cur.timer.unref?.();
    this.current = cur;

    const send = (e) => { try { this.emit(e); } catch { /* ignoré */ } };
    send({ type: 'log', host: '', kind: 'status', text: L(`Compte temporaire créé : ${name}.`, `Temporary account created: ${name}.`) });

    const one = async (host) => {
      send({ type: 'log', host, kind: 'status', text: L('Calcul de la preuve de travail puis envoi à ftptest.net…', 'Computing the proof of work, then sending to ftptest.net…') });
      try {
        const r = await this.runTestFn({
          host, port: p, user: name, pass, protocol, version: this.version, signal: ac.signal,
          onLog: (kind, text) => send({ type: 'log', host, kind, text }),
        });
        send({ type: 'result', host, kind: r.kind, text: r.text || L('Réponse de ftptest.net illisible.', 'Unreadable response from ftptest.net.') });
      } catch (e) {
        if (ac.signal.aborted) send({ type: 'result', host, kind: 'warning', text: L('Test interrompu.', 'Test stopped.') });
        else send({ type: 'result', host, kind: 'error', text: L(`ftptest.net injoignable : ${e.message}`, `ftptest.net unreachable: ${e.message}`) });
      }
    };
    cur.done = Promise.all(list.map(one)).then(() => this._finish(cur));
    return { user: name, hosts: list };
  }

  stop() {
    if (!this.current) return;
    this.current.ac.abort();
    return this.current.done;
  }

  _finish(cur) {
    if (this.current !== cur) return;
    const { store, server, audit } = this.engine;
    clearTimeout(cur.timer);
    this.current = null; // avant deleteUser : l'état diffusé ensuite doit dire « terminé »
    server.kickUser(cur.userId, L('Fin du test.', 'End of test.'));
    store.deleteUser(cur.userId);
    audit.log({ type: 'ftptest', user: cur.name, message: L('Test ftptest.net : compte temporaire supprimé', 'ftptest.net test: temporary account deleted') });
    this.emit({ type: 'end', host: '', kind: 'status', text: L('Compte temporaire supprimé.', 'Temporary account deleted.') });
  }
}

module.exports = { proofOfWork, createParser, runTest, FtpTester, DIFFICULTY };
