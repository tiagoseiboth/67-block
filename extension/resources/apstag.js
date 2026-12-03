(() => {
  'use strict';
  const noop = () => {};
  const existing = typeof window !== 'undefined' ? window.apstag : null;
  const queue = existing && Array.isArray(existing._Q) ? existing._Q.slice() : [];

  const api = {
    _Q: queue,
    init: noop,
    fetchBids(cfg, callback) {
      let cb = callback;
      if (typeof cfg === 'function') cb = cfg;
      if (typeof cb === 'function') {
        try {
          cb([]);
        } catch {
          // Ignore callback errors in site scripts
        }
      }
    },
    setDisplayBids: noop,
    targetingKeys() {
      return [];
    },
    rpa: noop,
    upa: noop,
    dpa: noop,
    renderImp: noop,
    debug() {
      return api;
    },
  };

  for (const item of queue) {
    try {
      if (Array.isArray(item) && typeof item[0] === 'string' && typeof api[item[0]] === 'function') {
        api[item[0]](...(Array.isArray(item[1]) ? item[1] : [item[1]]));
      }
    } catch {
      // Ignore
    }
  }
  api._Q.length = 0;

  if (typeof window !== 'undefined') {
    window.apstag = api;
  }
})();
