(() => {
  'use strict';

  const existing = Array.isArray(window.adsbygoogle) ? window.adsbygoogle : [];
  const markFilled = () => {
    try {
      const nodes = document.querySelectorAll('ins.adsbygoogle');
      for (const ins of nodes) {
        if (!ins.getAttribute('data-adsbygoogle-status')) {
          ins.setAttribute('data-adsbygoogle-status', 'done');
        }
        if (!ins.getAttribute('data-ad-status')) {
          ins.setAttribute('data-ad-status', 'filled');
        }
      }
    } catch {
      // Ignore DOM access issues
    }
  };

  const api = {
    loaded: true,
    push() {
      markFilled();
      return 0;
    },
  };

  Object.assign(existing, api);
  try {
    Object.defineProperty(existing, 'loaded', { value: true, configurable: true });
    Object.defineProperty(existing, 'push', {
      value: api.push,
      writable: true,
      configurable: true,
    });
    window.adsbygoogle = existing;
  } catch {
    window.adsbygoogle = existing;
  }

  markFilled();
})();
