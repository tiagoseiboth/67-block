(() => {
  'use strict';

  const ga = function () {
    const last = arguments[arguments.length - 1];
    if (last && typeof last.hitCallback === 'function') {
      try {
        last.hitCallback();
      } catch {
        // Ignore
      }
    }
  };
  ga.q = [];
  ga.l = Date.now();
  ga.getAll = () => [];
  ga.getByName = () => null;
  ga.create = () => {};

  if (typeof window.ga !== 'function') {
    window.ga = ga;
  }

  window.dataLayer = Array.isArray(window.dataLayer) ? window.dataLayer : [];
  if (typeof window.gtag !== 'function') {
    window.gtag = function () {
      window.dataLayer.push(arguments);
    };
  }
})();
