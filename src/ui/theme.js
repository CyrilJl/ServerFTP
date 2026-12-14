'use strict';
// Chargé dans <head> : applique le thème avant le premier rendu (pas de flash).
// Choix mémorisé ; à défaut, suit le thème de Windows.
(function () {
  let t = null;
  try { t = localStorage.getItem('theme'); } catch { /* stockage indisponible */ }
  if (t !== 'light' && t !== 'dark') t = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  document.documentElement.dataset.theme = t;
  // Plateforme (win32 | linux | darwin) : place des boutons de fenêtre dans la barre de titre
  document.documentElement.dataset.platform = (window.api && window.api.platform) || 'win32';
})();
