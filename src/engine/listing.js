'use strict';
// Formats de listing : LIST (style Unix), MLSD/MLST (RFC 3659), NLST.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const p2 = (n) => String(n).padStart(2, '0');

function unixDate(d) {
  const sixMonths = 182 * 86400000;
  const recent = Math.abs(Date.now() - d.getTime()) < sixMonths;
  return `${MONTHS[d.getMonth()]} ${String(d.getDate()).padStart(2, ' ')} ${recent ? `${p2(d.getHours())}:${p2(d.getMinutes())}` : ` ${d.getFullYear()}`}`;
}

function mlsxTime(d) {
  return `${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}${p2(d.getUTCSeconds())}`;
}

// entry: { name, isDir, size, mtime: Date, perms: {list, read, write, delete, rename, mkdir} }
function unixLine(e) {
  const r = e.perms.read || e.perms.list ? 'r' : '-';
  const w = e.perms.write ? 'w' : '-';
  const x = e.isDir ? 'x' : '-';
  const mode = `${e.isDir ? 'd' : '-'}${r}${w}${x}${r}-${x}${r}-${x}`;
  return `${mode} 1 ftp ftp ${String(e.size).padStart(12)} ${unixDate(e.mtime)} ${e.name}`;
}

function mlsxLine(e, type) {
  const p = e.perms;
  let perm = '';
  if (e.isDir) {
    if (p.write) perm += 'c';
    if (p.delete) perm += 'd';
    perm += 'e';
    if (p.rename) perm += 'f';
    if (p.list) perm += 'l';
    if (p.mkdir) perm += 'm';
    if (p.delete) perm += 'p';
  } else {
    if (p.write) perm += 'a';
    if (p.delete) perm += 'd';
    if (p.rename) perm += 'f';
    if (p.read) perm += 'r';
    if (p.write) perm += 'w';
  }
  const facts = [`type=${type || (e.isDir ? 'dir' : 'file')}`, `modify=${mlsxTime(e.mtime)}`, `perm=${perm}`];
  if (!e.isDir) facts.splice(1, 0, `size=${e.size}`);
  return `${facts.join(';')}; ${e.name}`;
}

module.exports = { unixLine, mlsxLine, mlsxTime };
