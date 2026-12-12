'use strict';
// Icône dessinée par code (pas de binaire dans le dépôt) : carré arrondi bleu + flèches ↑↓.
// format : 'bgra' (nativeImage.createFromBitmap) ou 'rgba' (PNG).
function drawIcon(size, format = 'rgba') {
  const buf = Buffer.alloc(size * size * 4);
  const r = size * 0.22;
  const s = size / 32;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // anticrénelage simple : 4 échantillons par pixel
      let cover = 0;
      let white = 0;
      for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        const px = x + ox;
        const py = y + oy;
        const cx = Math.min(Math.max(px, r), size - r);
        const cy = Math.min(Math.max(py, r), size - r);
        if (Math.hypot(px - cx, py - cy) > r) continue;
        cover++;
        const X = px / s;
        const Y = py / s;
        const upHead = Y >= 7 && Y <= 14 && Math.abs(X - 11) <= (Y - 7) * 0.85;
        const upStem = X >= 9.5 && X <= 12.5 && Y >= 13 && Y <= 25;
        const dnHead = Y >= 18 && Y <= 25 && Math.abs(X - 21) <= (25 - Y) * 0.85;
        const dnStem = X >= 19.5 && X <= 22.5 && Y >= 7 && Y <= 19;
        if (upHead || upStem || dnHead || dnStem) white++;
      }
      if (!cover) continue;
      const w = white / cover;
      const rgb = [Math.round(37 + (255 - 37) * w), Math.round(125 + (255 - 125) * w), Math.round(224 + (255 - 224) * w)];
      const i = (y * size + x) * 4;
      if (format === 'bgra') { buf[i] = rgb[2]; buf[i + 1] = rgb[1]; buf[i + 2] = rgb[0]; } else { buf[i] = rgb[0]; buf[i + 1] = rgb[1]; buf[i + 2] = rgb[2]; }
      buf[i + 3] = Math.round((cover / 4) * 255);
    }
  }
  return buf;
}

module.exports = { drawIcon };
