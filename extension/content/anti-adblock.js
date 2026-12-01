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
    ai_adb: false,
    ai_adb_detected: false,
    ai_adb_active: false,
  };

  for (const [key, val] of Object.entries(benignFlags)) {
    safeDefine(window, key, {
      get: () => val,
      set: () => {},
    });
  }

  // Ad Inserter defensive no-op callbacks if undefined
  for (const fnName of ['ai_adb_process_blocks', 'ai_adb_action']) {
    if (typeof window[fnName] === 'undefined') {
      safeDefine(window, fnName, {
        value: () => {},
        writable: true,
      });
    }
  }

  // 2. Harmless Google AdSense stub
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

  // 3. Early benign Google Publisher Tag (window.googletag) & Funding Choices (googlefc) stubs
  try {
    if (!window.googletag || !window.googletag._67bSurrogate) {
      const existingCmd =
        window.googletag && Array.isArray(window.googletag.cmd)
          ? window.googletag.cmd.slice()
          : [];
      const slots = [];
      const listeners = new Map();

      const emitEvent = (eventName, payload) => {
        for (const fn of listeners.get(eventName) || []) {
          try {
            fn(payload);
          } catch {
            // Ignore
          }
        }
      };

      const createSlot = (adUnitPath, size, optDiv) => {
        const slot = {
          addService: () => slot,
          setTargeting: () => slot,
          clearTargeting: () => slot,
          getTargeting: () => [],
          getTargetingKeys: () => [],
          defineSizeMapping: () => slot,
          setCollapseEmptyDiv: () => slot,
          setCategoryExclusion: () => slot,
          setClickUrl: () => slot,
          setForceSafeFrame: () => slot,
          setSafeFrameConfig: () => slot,
          getAdUnitPath: () => String(adUnitPath || ''),
          getSlotElementId: () => (typeof optDiv === 'string' ? optDiv : ''),
          getSizes: () => (Array.isArray(size) ? size : []),
        };
        slots.push(slot);
        return slot;
      };

      const pubadsService = {
        enableSingleRequest: () => pubadsService,
        collapseEmptyDivs: () => pubadsService,
        setCentering: () => pubadsService,
        setTargeting: () => pubadsService,
        clearTargeting: () => pubadsService,
        setPrivacySettings: () => pubadsService,
        setRequestNonPersonalizedAds: () => pubadsService,
        setCookieOptions: () => pubadsService,
        setLocation: () => pubadsService,
        disableInitialLoad: () => pubadsService,
        isInitialLoadDisabled: () => false,
        enableAsyncRendering: () => pubadsService,
        enableSyncRendering: () => pubadsService,
        refresh: () => {},
        clear: () => true,
        addEventListener(type, fn) {
          if (typeof fn === 'function') {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
          }
          return pubadsService;
        },
        removeEventListener: () => pubadsService,
        getSlots: () => slots.slice(),
      };

      const sizeMappingBuilder = {
        addSize: () => sizeMappingBuilder,
        build: () => [],
      };

      const earlyGpt = {
        _67bEarlyStub: true,
        apiReady: true,
        pubadsReady: true,
        version: '20261201',
        cmd: {
          push(...fns) {
            for (const fn of fns) {
              if (typeof fn === 'function') {
                try {
                  fn();
                } catch {
                  // Ignore
                }
              }
            }
            return 0;
          },
        },
        enums: {
          OutOfPageFormat: {
            INTERSTITIAL: 5,
            REWARDED: 7,
            TOP_ANCHOR: 2,
            BOTTOM_ANCHOR: 3,
            LEFT_SIDE_RAIL: 8,
            RIGHT_SIDE_RAIL: 9,
          },
        },
        defineSlot: createSlot,
        defineOutOfPageSlot: (adUnitPath, optDiv) => createSlot(adUnitPath, [1, 1], optDiv),
        destroySlots: () => {
          slots.length = 0;
          return true;
        },
        pubads: () => pubadsService,
        companionAds: () => ({ setRefreshUnfilledSlots() {}, enableSyncLoading() {} }),
        sizeMapping: () => sizeMappingBuilder,
        enableServices() {},
        display(slotOrId) {
          const targetSlot =
            typeof slotOrId === 'string'
              ? slots.find((s) => s.getSlotElementId() === slotOrId) ||
                createSlot('', [300, 250], slotOrId)
              : slotOrId;
          if (targetSlot) {
            emitEvent('slotRenderEnded', {
              slot: targetSlot,
              isEmpty: false,
              size: [300, 250],
              serviceName: 'publisher_ads',
            });
          }
        },
        setAdDeliveryMode() {},
      };

      safeDefine(window, 'googletag', { value: earlyGpt, writable: true });
      for (const fn of existingCmd) {
        if (typeof fn === 'function') {
          try {
            fn();
          } catch {
            // Ignore
          }
        }
      }
    }
  } catch {
    // Ignore
  }

  try {
    if (typeof window.googlefc === 'undefined') {
      safeDefine(window, 'googlefc', {
        value: {
          callbackQueue: [],
          getAllowAdsStatus: () => 1,
          getConsentStatus: () => 1,
        },
        writable: true,
      });
    }
  } catch {
    // Ignore
  }

  // 4. BlockAdBlock / FuckAdBlock benign implementation
  function createBlockAdBlockStub() {
    const noop = function () {
      return this;
    };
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

  // 5. Admiral stub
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

  // 6. Targeted setTimeout / setInterval defuser for explicit anti-adblock detector callbacks
  const ANTI_ADBLOCK_CB_RE =
    /\b(?:fuckAdBlock|blockAdBlock|sniffAdBlock|detectAdBlock|adblockDetected|adBlockDetected|adBlockEnabled|canRunAds|ad-blocker-detected|admiral|ai_adb)\b/i;

  function wrapTimer(timerName) {
    const nativeTimer = window[timerName];
    if (typeof nativeTimer !== 'function') return;

    const wrapped = function (callback) {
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

  // 7. Ad-probe spoofing for fetch(), XMLHttpRequest, and <script>/<img onerror>
  const AD_PROBE_URL_RE =
    /(?:googlesyndication\.com|doubleclick\.net|googleadservices\.com|adservice\.google\.|imasdk\.googleapis\.com|fundingchoicesmessages\.google\.com|uswa-ads\.co\.uk|vidverto\.io|popads\.net|exoclick\.com|adsterra\.com|propellerads\.com|taboola\.com|outbrain\.com|mgid\.com|pagead\/|adsbygoogle|\/gpt\.js|fuckadblock|blockadblock|\/(?:ads?|adframe|prebid|adblock|advert(?:isement)?)\.js\b)/i;

  function createSyntheticOkResponse() {
    if (typeof Response === 'function') {
      return new Response('/* 67-block */', {
        status: 200,
        statusText: 'OK',
        headers: { 'Content-Type': 'application/javascript' },
      });
    }
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: { get: () => 'application/javascript' },
      text: async () => '/* 67-block */',
      json: async () => ({}),
    };
  }

  function extractRequestUrl(input) {
    if (typeof input === 'string') return input;
    if (input && typeof input.url === 'string') return input.url;
    return '';
  }

  try {
    if (typeof window.fetch === 'function') {
      const nativeFetch = window.fetch;
      const guardedFetch = function fetch(input) {
        const reqUrl = extractRequestUrl(input);
        const result = Reflect.apply(nativeFetch, this, arguments);
        if (reqUrl && AD_PROBE_URL_RE.test(reqUrl) && result && typeof result.catch === 'function') {
          return result.catch(() => createSyntheticOkResponse());
        }
        return result;
      };
      try {
        Object.defineProperty(guardedFetch, 'name', { value: 'fetch' });
        Object.defineProperty(guardedFetch, 'toString', {
          value: () => 'function fetch() { [native code] }',
        });
      } catch {
        // Ignore
      }
      window.fetch = guardedFetch;
    }
  } catch {
    // Ignore
  }

  try {
    if (typeof XMLHttpRequest === 'function' && XMLHttpRequest.prototype) {
      const xhrUrls = new WeakMap();
      const nativeOpen = XMLHttpRequest.prototype.open;
      const nativeSend = XMLHttpRequest.prototype.send;

      XMLHttpRequest.prototype.open = function open(method, url) {
        if (typeof url === 'string') {
          xhrUrls.set(this, url);
        }
        return Reflect.apply(nativeOpen, this, arguments);
      };

      XMLHttpRequest.prototype.send = function send() {
        const url = xhrUrls.get(this) || '';
        if (url && AD_PROBE_URL_RE.test(url)) {
          this.addEventListener(
            'error',
            (ev) => {
              if (this.status !== 0) return;
              ev.stopImmediatePropagation();
              try {
                Object.defineProperty(this, 'readyState', { value: 4, configurable: true });
                Object.defineProperty(this, 'status', { value: 200, configurable: true });
                Object.defineProperty(this, 'statusText', { value: 'OK', configurable: true });
                Object.defineProperty(this, 'responseText', { value: '', configurable: true });
                Object.defineProperty(this, 'response', { value: '', configurable: true });
              } catch {
                // Ignore if XHR fields are locked
              }
              try {
                this.dispatchEvent(new Event('readystatechange'));
                this.dispatchEvent(new Event('load'));
                this.dispatchEvent(new Event('loadend'));
              } catch {
                // Ignore
              }
            },
            true,
          );
        }
        return Reflect.apply(nativeSend, this, arguments);
      };
    }
  } catch {
    // Ignore
  }

  try {
    const spoofedElements = new WeakSet();
    window.addEventListener(
      'error',
      (ev) => {
        const target = ev?.target;
        if (!target || target.nodeType !== 1 || spoofedElements.has(target)) return;
        const tag = (target.tagName || '').toUpperCase();
        if (tag !== 'SCRIPT' && tag !== 'IMG') return;
        const src = target.src || target.currentSrc || '';
        if (!src || !AD_PROBE_URL_RE.test(src)) return;

        spoofedElements.add(target);
        ev.stopImmediatePropagation();
        try {
          if (typeof Event === 'function') {
            target.dispatchEvent(new Event('load'));
          }
        } catch {
          // Ignore
        }
      },
      true,
    );
  } catch {
    // Ignore
  }

  // 8. Surgical Anti-Adblock Wall Neutralizer (PT-BR & EN overlays)
  const WALL_TEXT_RE =
    /(?:bloqueador de an[uú]ncios detectado|desative\s+(?:o\s+|seu\s+)?bloqueador\s+de\s+an[uú]ncios|desative\s+(?:o\s+|seu\s+)?adblock|adblock\s+detectado|an[uú]ncios\s+necess[aá]rios\s+para\s+continuar|ad\s?block(?:er)?\s+detected|disable\s+(?:your\s+)?ad\s?block(?:er)?|turn\s+off\s+(?:your\s+)?ad\s?block(?:er)?|please\s+disable\s+(?:your\s+)?ad\s?block|we\s+detected\s+an\s+ad\s?block)/i;

  function isOverlayElement(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'HTML' || tag === 'BODY') return false;

    const role = typeof el.getAttribute === 'function' ? el.getAttribute('role') : null;
    const ariaModal = typeof el.getAttribute === 'function' ? el.getAttribute('aria-modal') : null;
    if (role === 'dialog' || ariaModal === 'true') return true;

    if (typeof window.getComputedStyle === 'function') {
      const style = window.getComputedStyle(el);
      if (style) {
        if (style.position === 'fixed' || style.position === 'sticky') return true;
        const z = Number.parseInt(style.zIndex, 10);
        if (style.position === 'absolute' && Number.isFinite(z) && z >= 999) return true;
      }
    }

    const inlinePos = el.style?.position;
    if (inlinePos === 'fixed' || inlinePos === 'sticky') return true;
    return false;
  }

  function unlockPageScrollAndBlur() {
    if (typeof document === 'undefined') return;
    for (const root of [document.documentElement, document.body]) {
      if (!root) continue;
      try {
        const computed = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(root) : null;
        if (
          root.style?.overflow === 'hidden' ||
          root.style?.overflowY === 'hidden' ||
          computed?.overflow === 'hidden' ||
          computed?.overflowY === 'hidden'
        ) {
          root.style.setProperty('overflow', 'auto', 'important');
          root.style.setProperty('overflow-y', 'auto', 'important');
        }
        if (root.style?.pointerEvents === 'none' || computed?.pointerEvents === 'none') {
          root.style.setProperty('pointer-events', 'auto', 'important');
        }
      } catch {
        // Ignore
      }
    }

    const bodyChildren = document.body?.children || [];
    for (const child of bodyChildren) {
      if (!child || child.nodeType !== 1) continue;
      try {
        const computed = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(child) : null;
        const filter = child.style?.filter || computed?.filter || '';
        if (filter.includes('blur')) {
          child.style.setProperty('filter', 'none', 'important');
        }
        if (child.style?.pointerEvents === 'none' || computed?.pointerEvents === 'none') {
          child.style.setProperty('pointer-events', 'auto', 'important');
        }
      } catch {
        // Ignore
      }
    }
  }

  function scanAndNeutralizeWalls() {
    if (typeof document === 'undefined' || !document.body) return false;
    let neutralized = false;

    const candidates = document.body.querySelectorAll('div, section, aside, dialog, [role="dialog"], [aria-modal="true"]');
    for (const el of candidates) {
      if (!el || !el.isConnected) continue;
      const text = (el.textContent || '').trim();
      if (!text || text.length >= 1800) continue;
      if (!WALL_TEXT_RE.test(text)) continue;

      // Walk up to the outermost fixed/sticky/dialog backdrop ancestor (never body/html)
      let target = el;
      let cur = el;
      while (cur && cur !== document.body && cur !== document.documentElement) {
        if (isOverlayElement(cur)) {
          const curText = (cur.textContent || '').trim();
          if (curText.length < 1800) {
            target = cur;
          }
        }
        cur = cur.parentElement;
      }

      if (!isOverlayElement(target)) continue;

      try {
        target.style.setProperty('display', 'none', 'important');
        target.style.setProperty('visibility', 'hidden', 'important');
        target.style.setProperty('pointer-events', 'none', 'important');
        if (typeof target.remove === 'function') {
          target.remove();
        }
        neutralized = true;
      } catch {
        // Ignore
      }
    }

    if (neutralized) {
      unlockPageScrollAndBlur();
    }
    return neutralized;
  }

  try {
    if (typeof document !== 'undefined') {
      let scanScheduled = false;
      const scheduleScan = () => {
        if (scanScheduled) return;
        scanScheduled = true;
        const run = () => {
          scanScheduled = false;
          scanAndNeutralizeWalls();
        };
        if (typeof queueMicrotask === 'function') queueMicrotask(run);
        else Promise.resolve().then(run);
      };

      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', scheduleScan, { once: true });
      } else {
        scheduleScan();
      }

      if (typeof MutationObserver === 'function') {
        const observer = new MutationObserver(() => scheduleScan());
        const targetNode = document.documentElement || document;
        if (targetNode) {
          observer.observe(targetNode, { childList: true, subtree: true });
        }
      }
    }
  } catch {
    // Ignore in minimal test sandboxes
  }
})();
