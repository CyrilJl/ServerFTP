'use strict';
// Certificat TLS : fichiers fournis dans les paramètres, sinon certificat auto-signé généré dans data/.
const fs = require('fs');
const path = require('path');
const tls = require('tls');
const crypto = require('crypto');
const selfsigned = require('selfsigned');

async function generate(dataDir, commonName = 'ServerFTP') {
  const notBefore = new Date();
  const notAfter = new Date(notBefore);
  notAfter.setFullYear(notAfter.getFullYear() + 5);
  const pems = await selfsigned.generate([{ name: 'commonName', value: commonName }], {
    keySize: 2048,
    algorithm: 'sha256',
    notBeforeDate: notBefore,
    notAfterDate: notAfter,
  });
  fs.writeFileSync(path.join(dataDir, 'cert.pem'), pems.cert);
  fs.writeFileSync(path.join(dataDir, 'key.pem'), pems.private);
}

async function loadTls(dataDir, settings) {
  let certFile = settings.certFile;
  let keyFile = settings.keyFile;
  if (!certFile || !keyFile) {
    certFile = path.join(dataDir, 'cert.pem');
    keyFile = path.join(dataDir, 'key.pem');
    if (!fs.existsSync(certFile) || !fs.existsSync(keyFile)) await generate(dataDir);
  }
  const cert = fs.readFileSync(certFile);
  const key = fs.readFileSync(keyFile);
  const x = new crypto.X509Certificate(cert);
  return {
    context: tls.createSecureContext({ cert, key, minVersion: 'TLSv1.2' }),
    info: {
      subject: x.subject,
      issuer: x.issuer,
      validFrom: x.validFrom,
      validTo: x.validTo,
      fingerprint256: x.fingerprint256,
      selfSigned: x.subject === x.issuer,
      source: settings.certFile ? 'fichier' : 'auto-signé',
    },
  };
}

module.exports = { loadTls, generate };
