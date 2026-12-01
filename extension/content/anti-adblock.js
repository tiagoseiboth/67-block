(() => {
  'use strict';

  const FLAG = Symbol.for('__67b_anti_adblock__');
  if (window[FLAG]) return;
  try {
    Object.defineProperty(window, FLAG, { value: true, enumerable: false });
  } catch {
    return;
  }

  function safeDefine(target, prop, descriptor) {
    try {
      const existing = Object.getOwnPropertyDescriptor(target, prop);
      if (existing && existing.configurable === false) return false;
      Object.defineProperty(target, prop, {
        configurable: true,
        enumerable: true,
        ...descriptor,
      });
      return true;
    } catch {
      return false;
    }
  }

  // 1. Classic boolean flags probed by common anti-adblock scripts
  const benignFlags = {
    canRunAds: true,
    canRunAdvertise: true,
    isAdBlockActive: false,
    adblock: false,
    adblockDetected: false,
    adBlockDetected: false,
    adsBlocked: false,
    noAdBlock: true,
  };

  for (const [key, val] of Object.entries(benignFlags)) {
    safeDefine(window, key, {
      get: () => val,
      set: () => {},
    });
  }

  // 2. Harmless Google AdSense stub (prevents sites from assuming adsbygoogle failed)
  try {
    if (!window.adsbygoogle || !Array.isArray(window.adsbygoogle)) {
      const stub = [];
      stub.loaded = true;
      stub.push = () => 0;
      safeDefine(window, 'adsbygoogle', {
        value: stub,
        writable: true,
      });
    }
  } catch {
    // Ignore
  }

  // 3. BlockAdBlock / FuckAdBlock benign implementation
  function createBlockAdBlockStub() {
    const noop = function () {
      return this;
    };
    const api = {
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
          try {
            Promise.resolve().then(() => fn());
          } catch {
            // Ignore
          }
        }
        return this;
      },
      onDetected: noop,
      onNotDetected(fn) {
        return this.on(false, fn);
      },
    };
    return api;
  }

  const babStub = createBlockAdBlockStub();
  function BlockAdBlockCtor() {
    return createBlockAdBlockStub();
  }
  BlockAdBlockCtor.prototype = babStub;

  for (const name of ['blockAdBlock', 'fuckAdBlock', 'sniffAdBlock']) {
    safeDefine(window, name, {
      get: () => babStub,
      set: () => {},
    });
  }
  for (const ctorName of ['BlockAdBlock', 'FuckAdBlock', 'SniffAdBlock']) {
    safeDefine(window, ctorName, {
      get: () => BlockAdBlockCtor,
      set: () => {},
    });
  }

  // 4. Admiral / anti-adblock queue stubs
  try {
    if (typeof window.admiral === 'undefined') {
      const admiralStub = function () {};
      admiralStub.q = [];
      safeDefine(window, 'admiral', {
        get: () => admiralStub,
        set: () => {},
      });
    }
  } catch {
    // Ignore
  }

  // 5. Targeted setTimeout / setInterval defuser for explicit anti-adblock detector callbacks
  const ANTI_ADBLOCK_CB_RE =
    /\b(?:fuckAdBlock|blockAdBlock|sniffAdBlock|detectAdBlock|adblockDetected|adBlockDetected|adBlockEnabled|canRunAds|ad-blocker-detected|admiral)\b/i;

  function wrapTimer(timerName) {
    const nativeTimer = window[timerName];
    if (typeof nativeTimer !== 'function') return;

    const wrapped = function (callback, delay) {
      let source = '';
      if (typeof callback === 'string') {
        source = callback;
      } else if (typeof callback === 'function') {
        try {
          source = Function.prototype.toString.call(callback);
        } catch {
          source = '';
        }
      }

      if (source && ANTI_ADBLOCK_CB_RE.test(source)) {
        return 0;
      }

      return Reflect.apply(nativeTimer, this, arguments);
    };

    try {
      Object.defineProperty(wrapped, 'name', { value: timerName });
      Object.defineProperty(wrapped, 'toString', {
        value: () => `function ${timerName}() { [native code] }`,
      });
    } catch {
      // Ignore
    }

    try {
      window[timerName] = wrapped;
    } catch {
      // Ignore
    }
  }

  wrapTimer('setTimeout');
  wrapTimer('setInterval');
})();
