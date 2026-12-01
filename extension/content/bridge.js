(() => {
  'use strict';

  window.addEventListener('__67b_ev__', (event) => {
    if (event?.detail !== 'popunder') return;
    try {
      chrome.runtime.sendMessage({ type: 'POPUNDER_BLOCKED' }).catch(() => {});
    } catch {
      // Ignore if extension context was reloaded
    }
  });
})();
