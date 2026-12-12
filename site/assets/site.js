'use strict';
// En-tête : bordure au défilement
const header = document.querySelector('header');
const onScroll = () => header.classList.toggle('scrolled', scrollY > 8);
addEventListener('scroll', onScroll, { passive: true });
onScroll();

// Galerie : onglets
const tabs = [...document.querySelectorAll('.tabs button')];
const figs = [...document.querySelectorAll('.gallery figure')];
tabs.forEach((b, i) => b.addEventListener('click', () => {
  tabs.forEach((t, j) => t.setAttribute('aria-selected', String(i === j)));
  figs.forEach((f, j) => f.classList.toggle('on', i === j));
}));

// Choix de langue mémorisé (le sélecteur l'enregistre, la page racine le respecte)
document.querySelectorAll('[data-lang]').forEach((a) => a.addEventListener('click', () => {
  try { localStorage.setItem('lang', a.dataset.lang); } catch { /* ignoré */ }
}));
