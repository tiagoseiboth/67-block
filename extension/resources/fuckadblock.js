(() => {
  'use strict';

  const noop = function () {
    return this;
  };

  function createStub() {
    return {
      _options: { checkOnLoad: false, resetOnEnd: false },
      setOption: noop,
      check() {
        return false;
      },
      emitEvent() {
        return this;
      },
      clearEvent: noop,
      on(detected, fn) {
        if (!detected && typeof fn === 'function') {
          Promise.resolve().then(() => {
            try {
              fn();
            } catch {
              // Ignore
            }
          });
        }
        return this;
      },
      onDetected: noop,
      onNotDetected(fn) {
        return this.on(false, fn);
      },
    };
  }

  const stub = createStub();
  function Ctor() {
    return createStub();
  }
  Ctor.prototype = stub;

  for (const name of ['blockAdBlock', 'fuckAdBlock', 'sniffAdBlock']) {
    try {
      window[name] = stub;
    } catch {
      // Ignore
    }
  }
  for (const ctorName of ['BlockAdBlock', 'FuckAdBlock', 'SniffAdBlock']) {
    try {
      window[ctorName] = Ctor;
    } catch {
      // Ignore
    }
  }
})();
