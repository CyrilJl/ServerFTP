'use strict';
// Langue des messages (français / anglais), partagée par le moteur, le service et la console.
// L(fr, en) : les deux textes restent côte à côte dans le code, sans fichier de clés.
let lang = 'fr';

const L = (fr, en) => (lang === 'en' ? en : fr);
const normLang = (l) => (l === 'en' ? 'en' : 'fr');
function setLang(l) { lang = normLang(l); }
const getLang = () => lang;

// Langue par défaut d'une nouvelle configuration : celle du système, anglais si ce n'est pas le français.
function defaultLang() {
  try { return /^fr/i.test(Intl.DateTimeFormat().resolvedOptions().locale) ? 'fr' : 'en'; } catch { return 'fr'; }
}

module.exports = { L, setLang, getLang, normLang, defaultLang };
