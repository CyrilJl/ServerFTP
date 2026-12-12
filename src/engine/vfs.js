'use strict';
// Système de fichiers virtuel : chaque utilisateur voit une arborescence composée de
// "montages" (chemin virtuel -> dossier local) avec des permissions par montage.
const fs = require('fs');
const path = require('path');
const { L } = require('../i18n');

class FtpError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d|conin\$|conout\$)(\..*)?$/i;

function inside(base, target) {
  const rel = path.relative(base, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// stat de plusieurs chemins en parallèle (au plus `limit` à la fois) ; null si inaccessible.
async function statAll(paths, limit = 64) {
  const out = new Array(paths.length).fill(null);
  let next = 0;
  const worker = async () => {
    while (next < paths.length) {
      const i = next++;
      try { out[i] = await fs.promises.stat(paths[i]); } catch { /* inaccessible */ }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, paths.length) }, worker));
  return out;
}

class VFS {
  constructor(mounts) {
    this.mounts = mounts
      // Chemin local absolu obligatoire : un chemin relatif serait résolu dans le dossier
      // de travail du processus (ex. dossier du service).
      .filter((m) => m.localPath && path.isAbsolute(m.localPath))
      .map((m) => ({ ...m, localPath: path.resolve(m.localPath) }))
      .sort((a, b) => b.virtualPath.length - a.virtualPath.length);
    this._realRoots = new Map();
  }

  // Chemin virtuel absolu normalisé, avec validation des noms.
  abs(cwd, p) {
    const raw = String(p === undefined || p === '' ? '.' : p).replace(/\\/g, '/');
    const v = path.posix.resolve(cwd, raw);
    for (const seg of v.split('/')) {
      if (!seg) continue;
      if (/[\0:<>"|?*]/.test(seg) || RESERVED.test(seg) || /[. ]$/.test(seg)) {
        throw new FtpError(553, L(`Nom de fichier non autorisé : ${seg}`, `File name not allowed: ${seg}`));
      }
    }
    return v;
  }

  find(vpath) {
    for (const m of this.mounts) {
      if (m.virtualPath === '/' || vpath === m.virtualPath || vpath.startsWith(m.virtualPath + '/')) {
        const rel = m.virtualPath === '/' ? vpath : vpath.slice(m.virtualPath.length);
        const local = path.join(m.localPath, ...rel.split('/').filter(Boolean));
        if (!inside(m.localPath, local)) return null;
        return { mount: m, local, isRoot: vpath === m.virtualPath };
      }
    }
    return null;
  }

  // Noms des montages situés directement sous vpath (pour les afficher comme dossiers).
  childMounts(vpath) {
    const prefix = vpath === '/' ? '/' : vpath + '/';
    const names = new Set();
    for (const m of this.mounts) {
      if (m.virtualPath !== '/' && m.virtualPath.startsWith(prefix)) {
        names.add(m.virtualPath.slice(prefix.length).split('/')[0]);
      }
    }
    return [...names];
  }

  isVirtualDir(vpath) {
    return !this.find(vpath) && (vpath === '/' || this.childMounts(vpath).length > 0);
  }

  can(vpath, perm) {
    const r = this.find(vpath);
    return !!(r && r.mount.perms[perm]);
  }

  async _realRoot(m) {
    if (!this._realRoots.has(m.localPath)) {
      try {
        this._realRoots.set(m.localPath, await fs.promises.realpath(m.localPath));
      } catch {
        throw new FtpError(550, L(`Dossier du montage ${m.virtualPath} introuvable sur le serveur.`, `Folder of mount ${m.virtualPath} not found on the server.`));
      }
    }
    return this._realRoots.get(m.localPath);
  }

  // Résout vers un chemin local en vérifiant la permission et l'absence d'évasion
  // par lien symbolique/jonction.
  async resolve(vpath, perm) {
    const r = this.find(vpath);
    if (!r) throw new FtpError(550, L('Accès refusé.', 'Access denied.'));
    if (perm && !r.mount.perms[perm]) throw new FtpError(550, L(`Permission refusée (${perm}).`, `Permission denied (${perm}).`));
    const root = await this._realRoot(r.mount);
    let probe = r.local;
    for (;;) {
      try {
        const real = await fs.promises.realpath(probe);
        if (!inside(root, real)) throw new FtpError(550, L('Accès refusé (lien hors du montage).', 'Access denied (link outside the mount).'));
        break;
      } catch (e) {
        if (e instanceof FtpError) throw e;
        const parent = path.dirname(probe);
        if (parent === probe) break;
        probe = parent;
      }
    }
    return r;
  }
}

module.exports = { VFS, FtpError, inside, statAll };
