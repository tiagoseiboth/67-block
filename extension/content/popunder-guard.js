(() => {
  'use strict';

  const GUARD_FLAG = Symbol.for('__67b_popunder_guard__');
  if (window[GUARD_FLAG]) return;
  try {
    Object.defineProperty(window, GUARD_FLAG, { value: true, enumerable: false });
  } catch {
    return;
  }

  const EVENT_NAME = '__67b_ev__';
  const GESTURE_WINDOW_MS = 1200;

  // Known aggressive pop-under / ad-redirect hosts (always blocked on popup open)
  const POPUNDER_HOST_RE =
    /(?:^|\.)(popads\.net|popcash\.net|propellerads\.com|propellerclick\.com|monetag\.com|alwingulla\.com|thaudray\.com|propu\.sh|adsterra\.com|adsterratools\.com|highperformanceformat\.com|topcreativeformat\.com|profitabledisplaynetwork\.com|profitablecpmrate\.com|admaven\.com|ad-maven\.com|clickadu\.com|clkmg\.com|exoclick\.com|exosrv\.com|realsrv\.com|hilltopads\.(?:net|com)|juicyads\.com|trafficjunky\.net|trafficstars\.com|adcash\.com|acscdn\.com|onclickalgo\.com|onclickmax\.com|onclkds\.com|zeroredirect\d*\.com|deloplen\.com|dolohen\.com)$/i;

  // Legitimate OAuth / SSO / payment hosts preserved when triggered by user interaction
  const TRUSTED_POPUP_HOST_RE =
    /(?:^|\.)(accounts\.google\.com|login\.microsoftonline\.com|login\.live\.com|appleid\.apple\.com|github\.com|discord\.com|facebook\.com|stripe\.com|paypal\.com|mercadopago\.com(?:\.br)?|mercadolivre\.com\.br|gov\.br|auth0\.com|okta\.com)$/i;

  let lastGesture = {
    time: 0,
    interactive: false,
    href: '',
  };

  function notifyBlocked() {
    try {
      window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: 'popunder' }));
    } catch {
      // Ignore in restricted frames
    }
  }

  function isInteractiveTarget(node) {
    let el = node;
    let depth = 0;
    while (el && el.nodeType === 1 && depth < 6) {
      const tag = (el.tagName || '').toUpperCase();
      if (
        tag === 'A' ||
        tag === 'BUTTON' ||
        tag === 'INPUT' ||
        tag === 'SELECT' ||
        tag === 'LABEL' ||
        tag === 'SUMMARY'
      ) {
        return true;
      }
      const role = typeof el.getAttribute === 'function' ? el.getAttribute('role') : null;
      if (role === 'button' || role === 'link' || role === 'menuitem') {
        return true;
      }
      el = el.parentElement;
      depth++;
    }
    return false;
  }

  function findClosestAnchorHref(node) {
    let el = node;
    let depth = 0;
    while (el && el.nodeType === 1 && depth < 6) {
      if ((el.tagName || '').toUpperCase() === 'A' && el.href) {
        return String(el.href);
      }
      el = el.parentElement;
      depth++;
    }
    return '';
  }

  function parseTargetUrl(rawUrl) {
    if (!rawUrl || rawUrl === 'about:blank') {
      return { isBlank: true, host: '', origin: '' };
    }
    try {
      const parsed = new URL(String(rawUrl), window.location.href);
      return {
        isBlank: parsed.protocol === 'about:' || parsed.protocol === 'javascript:',
        host: parsed.hostname.toLowerCase(),
        origin: parsed.origin,
      };
    } catch {
      return { isBlank: true, host: '', origin: '' };
    }
  }

  function createFakeWindow() {
    const noop = () => {};
    const fakeLocation = {
      href: 'about:blank',
      assign: noop,
      replace: noop,
      reload: noop,
    };
    const fakeDoc = {
      open: noop,
      write: noop,
      writeln: noop,
      close: noop,
      createElement: () => ({ style: {}, setAttribute: noop, appendChild: noop }),
    };
    const fakeWin = {
      closed: false,
      opener: window,
      location: fakeLocation,
      document: fakeDoc,
      focus: noop,
      blur: noop,
      close() {
        this.closed = true;
      },
      postMessage: noop,
      addEventListener: noop,
      removeEventListener: noop,
    };
    return fakeWin;
  }

  function shouldBlockPopup(rawUrl) {
    const info = parseTargetUrl(rawUrl);

    // 1. Always block known pop-under / malvertising hosts
    if (info.host && POPUNDER_HOST_RE.test(info.host)) {
      return true;
    }

    const now = Date.now();
    const hasRecentGesture = now - lastGesture.time <= GESTURE_WINDOW_MS;
    const isSameOrigin = Boolean(info.origin && info.origin === window.location.origin);

    // 2. Always preserve trusted OAuth/payment popups when backed by a user gesture
    if (hasRecentGesture && info.host && TRUSTED_POPUP_HOST_RE.test(info.host)) {
      return false;
    }

    // 3. Always preserve same-origin popups when backed by a user gesture
    if (hasRecentGesture && isSameOrigin) {
      return false;
    }

    // 4. Block popups opened with no recent user gesture
    if (!hasRecentGesture) {
      return true;
    }

    // 5. Block cross-origin or about:blank popups fired from non-interactive background clicks
    if (!lastGesture.interactive) {
      return true;
    }

    // 6. Block cross-origin hijack when user clicked a legitimate link pointing to a different host
    if (lastGesture.href && info.host) {
      const clickedInfo = parseTargetUrl(lastGesture.href);
      if (
        clickedInfo.host &&
        clickedInfo.host !== info.host &&
        !TRUSTED_POPUP_HOST_RE.test(info.host)
      ) {
        return true;
      }
    }

    return false;
  }

  // Track real user gestures + neutralize transparent fullscreen click-hijacking overlays
  function isClickHijackOverlay(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'HTML' || tag === 'BODY' || tag === 'VIDEO' || tag === 'CANVAS') return false;
    if (typeof window.getComputedStyle !== 'function' || typeof el.getBoundingClientRect !== 'function') {
      return false;
    }

    const style = window.getComputedStyle(el);
    if (!style) return false;
    const pos = style.position;
    if (pos !== 'fixed' && pos !== 'absolute') return false;

    const zIndex = Number.parseInt(style.zIndex, 10);
    if (!Number.isFinite(zIndex) || zIndex < 9999) return false;

    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth || 0;
    const vh = window.innerHeight || 0;
    if (vw <= 0 || vh <= 0) return false;
    if (rect.width < vw * 0.7 || rect.height < vh * 0.7) return false;

    const opacity = Number.parseFloat(style.opacity);
    const bg = (style.backgroundColor || '').replace(/\s+/g, '');
    const isInvisible =
      opacity === 0 || bg === 'transparent' || bg === 'rgba(0,0,0,0)';
    const hasNoContent = (el.textContent || '').trim().length === 0 && el.children.length === 0;

    return isInvisible && hasNoContent;
  }

  function recordGesture(ev) {
    if (ev && ev.isTrusted === false) return;
    if (ev && (ev.type === 'click' || ev.type === 'pointerdown' || ev.type === 'mousedown')) {
      if (isClickHijackOverlay(ev.target)) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        try {
          ev.target.style.setProperty('pointer-events', 'none', 'important');
          ev.target.style.setProperty('display', 'none', 'important');
        } catch {
          // Ignore
        }
        notifyBlocked();
        return;
      }
    }
    lastGesture = {
      time: Date.now(),
      interactive: isInteractiveTarget(ev?.target),
      href: findClosestAnchorHref(ev?.target),
    };
  }

  try {
    for (const evt of ['pointerdown', 'mousedown', 'click', 'keydown']) {
      window.addEventListener(evt, recordGesture, true);
    }
  } catch {
    // Ignore in minimal environments
  }

  // Wrap window.open
  try {
    const nativeOpen = window.open;
    if (typeof nativeOpen === 'function') {
      const guardedOpen = function open(url, target, features) {
        if (shouldBlockPopup(url)) {
          notifyBlocked();
          return createFakeWindow();
        }
        return Reflect.apply(nativeOpen, this, arguments);
      };
      try {
        Object.defineProperty(guardedOpen, 'name', { value: 'open' });
        Object.defineProperty(guardedOpen, 'toString', {
          value: () => 'function open() { [native code] }',
        });
      } catch {
        // Ignore
      }
      window.open = guardedOpen;
    }
  } catch {
    // Ignore if non-writable
  }

  // Guard synthetic hidden <a target="_blank">.click() pop-unders
  try {
    if (typeof HTMLAnchorElement !== 'undefined' && HTMLAnchorElement.prototype) {
      const nativeAnchorClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function click() {
        const target = (this.target || '').toLowerCase();
        const isUnattached = !this.isConnected;
        const href = this.href || '';
        if (target === '_blank' && href) {
          const info = parseTargetUrl(href);
          if (
            (info.host && POPUNDER_HOST_RE.test(info.host)) ||
            (isUnattached && shouldBlockPopup(href))
          ) {
            notifyBlocked();
            return;
          }
        }
        return Reflect.apply(nativeAnchorClick, this, arguments);
      };
    }
  } catch {
    // Ignore
  }
})();
