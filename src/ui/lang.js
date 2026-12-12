'use strict';
// Chargé dans <head> : langue de l'interface (fr | en), mémorisée en local et alignée sur la
// configuration du serveur au chargement de l'état. L(fr, en) choisit le texte.
/* exported LANG, L, LOCALE */
let LANG = 'fr';
try { LANG = localStorage.getItem('lang') || (/^fr/i.test(navigator.language) ? 'fr' : 'en'); } catch { /* stockage indisponible */ }
if (LANG !== 'en') LANG = 'fr';
document.documentElement.lang = LANG;
const L = (fr, en) => (LANG === 'en' ? en : fr);
const LOCALE = LANG === 'en' ? 'en-GB' : 'fr-FR';
