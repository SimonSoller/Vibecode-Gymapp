// The look (dark, light or as the system) and the colour, chosen per device; the colours themselves are in
// style.css. A classic script ahead of the stylesheet, so that the choice applies before the first paint.
(() => {
  // `values` are in the order of the settings screen.
  const CHOICES = {
    look: { fallback: 'dark', values: { auto: 'Automatisch', light: 'Hell', dark: 'Dunkel' } },
    color: { fallback: 'sky', values: { sky: 'Himmelblau', teal: 'Türkis', lime: 'Limette', orange: 'Orange', rose: 'Rosa', violet: 'Violett' } },
  };
  // For the bars of the browser around the page: --bg of style.css, compared by tests/colors.test.js.
  const BACKGROUND = { dark: '#000000', light: '#f2f2f7' };
  const KEY = 'workout-tracker-'; // the origin is shared with other GitHub Pages projects
  const system = matchMedia('(prefers-color-scheme: light)');

  const chosen = {};
  for (const [name, { fallback, values }] of Object.entries(CHOICES)) {
    let stored = null;
    try { stored = localStorage.getItem(KEY + name); } catch { /* storage blocked: the default */ }
    chosen[name] = Object.keys(values).includes(stored) ? stored : fallback;
  }

  const meta = (name, content) => document.querySelector(`meta[name="${name}"]`)?.setAttribute('content', content);

  function apply() {
    const look = chosen.look !== 'auto' ? chosen.look : system.matches ? 'light' : 'dark';
    Object.assign(document.documentElement.dataset, { look, color: chosen.color });
    meta('theme-color', BACKGROUND[look]);
    meta('color-scheme', look);
    // „black-translucent“ always draws white text over the page, unreadable on a light one.
    meta('apple-mobile-web-app-status-bar-style', look === 'light' ? 'default' : 'black-translucent');
  }

  apply();
  system.addEventListener('change', apply);

  window.appearance = {
    /** The entries [value, German name] of `look` or `color`. */
    options: (name) => Object.entries(CHOICES[name].values),
    get: (name) => chosen[name],
    set(name, value) {
      chosen[name] = value;
      try { localStorage.setItem(KEY + name, value); } catch { /* applies until the app is closed */ }
      apply();
    },
  };
})();
