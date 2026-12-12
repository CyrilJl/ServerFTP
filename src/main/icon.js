'use strict';
// Icône dessinée par code (pas de binaire dans le dépôt) : anneau ouvert d'où sort une flèche
// (« sortie maîtrisée »). Même dessin que le logo SVG de la console, sur une grille de 64 unités.
// format : 'bgra' (nativeImage.createFromBitmap) ou 'rgba' (PNG).

const BG = [0x17, 0x42, 0x8c];
const WHITE = [255, 255, 255];
const ORANGE = [0xf4, 0x72, 0x30];

// Distance d'un point au segment [a, b]
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

const GAP = (35 * Math.PI) / 180; // ouverture de l'anneau, de part et d'autre de l'axe horizontal droit
const ENDS = [[32 + 16 * Math.cos(GAP), 32 - 16 * Math.sin(GAP)], [32 + 16 * Math.cos(GAP), 32 + 16 * Math.sin(GAP)]];

// Couleur du point (X, Y) en unités 64, ou null hors du carré arrondi
function colorAt(X, Y) {
  const r = 14;
  const cx = Math.min(Math.max(X, r), 64 - r);
  const cy = Math.min(Math.max(Y, r), 64 - r);
  if (Math.hypot(X - cx, Y - cy) > r) return null;

  if (Math.hypot(X - 27, Y - 32) <= 3.5) return WHITE; // point central

  const arrow = Math.min(segDist(X, Y, 28, 32, 53, 32), segDist(X, Y, 47, 26, 53, 32), segDist(X, Y, 53, 32, 47, 38));
  if (arrow <= 2.5) return ORANGE;

  const ang = Math.abs(Math.atan2(Y - 32, X - 32));
  const ring = ang >= GAP
    ? Math.abs(Math.hypot(X - 32, Y - 32) - 16)
    : Math.min(...ENDS.map(([ex, ey]) => Math.hypot(X - ex, Y - ey)));
  if (ring <= 2.5) return WHITE;

  return BG;
}

function drawIcon(size, format = 'rgba') {
  const buf = Buffer.alloc(size * size * 4);
  const n = 4; // anticrénelage : n×n échantillons par pixel
  const k = 64 / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let cover = 0;
      const sum = [0, 0, 0];
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const c = colorAt((x + (i + 0.5) / n) * k, (y + (j + 0.5) / n) * k);
          if (!c) continue;
          cover++;
          sum[0] += c[0]; sum[1] += c[1]; sum[2] += c[2];
        }
      }
      if (!cover) continue;
      const rgb = sum.map((v) => Math.round(v / cover));
      const p = (y * size + x) * 4;
      if (format === 'bgra') { buf[p] = rgb[2]; buf[p + 1] = rgb[1]; buf[p + 2] = rgb[0]; } else { buf[p] = rgb[0]; buf[p + 1] = rgb[1]; buf[p + 2] = rgb[2]; }
      buf[p + 3] = Math.round((cover / (n * n)) * 255);
    }
  }
  return buf;
}

module.exports = { drawIcon };
