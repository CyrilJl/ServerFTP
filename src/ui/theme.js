'use strict';
// Chargé dans <head> : applique le thème avant le premier rendu (pas de flash).
// Choix mémorisé ; à défaut, suit le thème de Windows.
(function () {
  let t = null;
  try { t = localStorage.getItem('theme'); } catch { /* stockage indisponible */ }
  if (t !== 'light' && t !== 'dark') t = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  document.documentElement.dataset.theme = t;
})();
