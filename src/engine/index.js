'use strict';
const { Store } = require('./store');
const { Audit } = require('./audit');
const { Security } = require('./security');
const { FtpServer } = require('./server');

function createEngine(dataDir) {
  const store = new Store(dataDir);
  const audit = new Audit(dataDir);
  const security = new Security(store, audit, dataDir);
  const server = new FtpServer({ store, audit, security, dataDir });
  return { store, audit, security, server, dataDir };
}

module.exports = { createEngine };
