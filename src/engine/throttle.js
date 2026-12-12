'use strict';
// Transform qui compte les octets et limite le débit (seau à jetons). Le débit est relu
// à chaque bloc : une modification de limite s'applique aux transferts en cours.
const { Transform } = require('stream');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Throttle extends Transform {
  // getRate(): octets/s (0 = illimité) ; onBytes(n): appelé pour chaque bloc transmis,
  // peut lever une erreur (ex. quota dépassé) qui interrompt le transfert.
  constructor(getRate, onBytes) {
    super();
    this.getRate = getRate;
    this.onBytes = onBytes;
    this.tokens = 0;
    this.last = Date.now();
  }

  async _transform(chunk, _enc, cb) {
    try {
      let off = 0;
      while (off < chunk.length) {
        if (this.destroyed) return cb();
        const rate = this.getRate();
        if (!rate) {
          const rest = chunk.subarray(off);
          this.onBytes(rest.length);
          this.push(rest);
          break;
        }
        const now = Date.now();
        this.tokens = Math.min(rate, this.tokens + ((now - this.last) * rate) / 1000);
        this.last = now;
        const want = Math.min(chunk.length - off, Math.max(1024, Math.floor(rate / 10)));
        if (this.tokens < want) {
          await sleep(Math.max(5, Math.ceil(((want - this.tokens) * 1000) / rate)));
          continue;
        }
        const piece = chunk.subarray(off, off + want);
        this.onBytes(piece.length);
        this.push(piece);
        this.tokens -= want;
        off += want;
      }
      cb();
    } catch (e) {
      cb(e);
    }
  }
}

module.exports = { Throttle };
