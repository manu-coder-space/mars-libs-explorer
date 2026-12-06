/* Shared navigation for the science workspaces. */
(() => {
  'use strict';
  const script = document.currentScript;
  const root = new URL('./', script.src);
  const pages = [
    ['./', 'Geological map'],
    ['fusion.html', 'Spectroscopy & LIBS'],
    ['gale-fusion.html', 'Gale comparison'],
    ['rover-sensors.html', 'PIXL / DAN / Mössbauer'],
    ['orbital.html', 'Orbital layers'],
    ['archive.html', 'Original products'],
    ['coverage.html', 'Data coverage'],
    ['open-geology.html', 'Open geology analysis']
  ];
  const nav = document.createElement('nav');
  nav.className = 'science-navigation';
  nav.setAttribute('aria-label', 'Mars science workspaces');
  for (const [path, label] of pages) {
    const a = document.createElement('a');
    a.href = new URL(path, root).href;
    a.textContent = label;
    if (a.pathname.replace(/index\.html$/, '') === location.pathname.replace(/index\.html$/, '')) {
      a.setAttribute('aria-current', 'page');
    }
    nav.append(a);
  }
  const header = document.querySelector('.app-header');
  if (header) header.after(nav); else document.body.prepend(nav);
})();
