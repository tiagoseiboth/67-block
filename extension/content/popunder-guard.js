(() => {
  'use strict';

  const GUARD_FLAG = Symbol.for('__67b_popunder_guard__');
  const GUARDED_FN = Symbol.for('__67b_guarded_fn__');
  const POPUP_RULES = window.__67B_POPUP_RULES__ || null;
  try {
    delete window.__67B_POPUP_RULES__;
  } catch {
    // Ignore if non-configurable
  }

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
    /(?:^|\.)(accounts\.google\.com|login\.microsoftonline\.com|login\.live\.com|appleid\.apple\.com|github\.com|discord\.com|facebook\.com|x\.com|twitter\.com|stripe\.com|paypal\.com|mercadopago\.com(?:\.br)?|mercadolivre\.com\.br|gov\.br|auth0\.com|okta\.com|steampowered\.com|steamcommunity\.com|epicgames\.com|linkedin\.com|whatsapp\.com|t\.me|telegram\.org)$/i;

  const AD_QUERY_RE =
    /[?&](?:tag|zoneid|popunder|pop_id|clickid|adurl|aff_id|offer_id|subid|bannerid|campaign_id)=|[?&][a-f0-9]{6,10}=[a-f0-9]{6,10}&data=/i;

  const DIRECT_FILE_EXT_RE =
    /\.(?:rar|zip|7z|tar|gz|bz2|xz|exe|msi|iso|dmg|apk|pdf|mp4|mkv|avi|mp3|flac|bin|csv|xlsx|docx|pptx|png|jpe?g|webp|svg|txt)$/i;

  const TWO_LEVEL_TLDS = new Set([
    'com.br', 'org.br', 'net.br', 'gov.br', 'edu.br',
    'co.uk', 'org.uk', 'ac.uk', 'gov.uk',
    'com.au', 'net.au', 'org.au',
    'co.jp', 'ne.jp', 'or.jp',
    'com.ar', 'com.mx', 'com.co', 'com.pe', 'com.cl', 'com.tr',
  ]);

  function getRegistrableDomain(hostname) {
    if (!hostname) return '';
    const clean = hostname.toLowerCase().replace(/\.$/, '');
    const parts = clean.split('.').filter(Boolean);
    if (parts.length <= 2) return clean;
    const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
    if (TWO_LEVEL_TLDS.has(lastTwo) && parts.length >= 3) {
      return `${parts[parts.length - 3]}.${lastTwo}`;
    }
    return lastTwo;
  }

  function hostMatches(hostname, ruleHost) {
    return Boolean(hostname && ruleHost && (hostname === ruleHost || hostname.endsWith(`.${ruleHost}`)));
  }

  function isSeparatorChar(ch) {
    if (!ch) return true;
    const code = ch.charCodeAt(0);
    const isAlnum =
      (code >= 48 && code <= 57) ||
      (code >= 97 && code <= 122) ||
      (code >= 65 && code <= 90);
    if (isAlnum) return false;
    return ch !== '_' && ch !== '-' && ch !== '.' && ch !== '%';
  }

  function matchAbpPattern(urlLower, pattern) {
    if (!pattern) return false;
    if (!pattern.includes('*') && !pattern.includes('^') && !pattern.startsWith('|')) {
      return urlLower.includes(pattern);
    }
    let startAnchor = false;
    let domainAnchor = false;
    let body = pattern;
    if (body.startsWith('||')) {
      domainAnchor = true;
      body = body.slice(2);
    } else if (body.startsWith('|')) {
      startAnchor = true;
      body = body.slice(1);
    }
    const endAnchor = body.endsWith('|');
    if (endAnchor) body = body.slice(0, -1);
    if (!body) return false;

    const segments = body.split('*');
    const matchFrom = (pos) => {
      let idx = pos;
      for (let s = 0; s < segments.length; s++) {
        const seg = segments[s];
        if (!seg) continue;
        if (!seg.includes('^')) {
          if (s === 0 && (startAnchor || domainAnchor)) {
            if (!urlLower.startsWith(seg, idx)) return false;
            idx += seg.length;
          } else {
            const found = urlLower.indexOf(seg, idx);
            if (found === -1) return false;
            idx = found + seg.length;
          }
          continue;
        }
        const subParts = seg.split('^');
        const mustStartAtIdx = s === 0 && (startAnchor || domainAnchor);
        const searchStart = idx;
        const maxStart = mustStartAtIdx ? searchStart : urlLower.length;
        let matchedSeg = false;
        for (let cand = searchStart; cand <= maxStart; cand++) {
          let cur = cand;
          let ok = true;
          for (let p = 0; p < subParts.length; p++) {
            const part = subParts[p];
            if (part) {
              if (!urlLower.startsWith(part, cur)) {
                ok = false;
                break;
              }
              cur += part.length;
            }
            if (p < subParts.length - 1) {
              if (cur < urlLower.length && !isSeparatorChar(urlLower[cur])) {
                ok = false;
                break;
              }
              if (cur < urlLower.length) cur++;
            }
          }
          if (ok) {
            idx = cur;
            matchedSeg = true;
            break;
          }
          if (mustStartAtIdx) break;
        }
        if (!matchedSeg) return false;
      }
      if (endAnchor && idx !== urlLower.length) return false;
      return true;
    };

    if (startAnchor) return matchFrom(0);
    if (domainAnchor) {
      const schemeIdx = urlLower.indexOf('://');
      const hostStart = schemeIdx !== -1 ? schemeIdx + 3 : 0;
      const pathSlash = urlLower.indexOf('/', hostStart);
      const hostEnd = pathSlash === -1 ? urlLower.length : pathSlash;
      let pos = hostStart;
      while (pos < hostEnd) {
        if (matchFrom(pos)) return true;
        const dot = urlLower.indexOf('.', pos);
        if (dot === -1 || dot >= hostEnd) break;
        pos = dot + 1;
      }
      return false;
    }
    return matchFrom(0);
  }

  function parseTargetUrl(rawUrl) {
    if (!rawUrl || rawUrl === 'about:blank') {
      return { isBlank: true, host: '', origin: '', href: 'about:blank' };
    }
    try {
      const parsed = new URL(String(rawUrl), window.location.href);
      return {
        isBlank: parsed.protocol === 'about:' || parsed.protocol === 'javascript:',
        host: parsed.hostname.toLowerCase(),
        origin: parsed.origin,
        href: parsed.href.toLowerCase(),
      };
    } catch {
      return { isBlank: true, host: '', origin: '', href: String(rawUrl).toLowerCase() };
    }
  }

  function getCurrentHostname() {
    if (window.location.hostname) return window.location.hostname.toLowerCase();
    try {
      return new URL(window.location.href).hostname.toLowerCase();
    } catch {
      return '';
    }
  }

  function isAllowlistedPopup(resolvedHref, targetHost) {
    if (!POPUP_RULES || !resolvedHref) return false;
    const lowerUrl = String(resolvedHref).trim().toLowerCase();
    if (targetHost && Array.isArray(POPUP_RULES.allowHosts)) {
      for (const h of POPUP_RULES.allowHosts) {
        if (hostMatches(targetHost, h)) return true;
      }
    }
    if (Array.isArray(POPUP_RULES.allowSubstrings)) {
      for (const pat of POPUP_RULES.allowSubstrings) {
        if (matchAbpPattern(lowerUrl, pat)) return true;
      }
    }
    return false;
  }

  function matchesPopupRule(rawUrl, openerHostname) {
    if (!POPUP_RULES || !rawUrl || typeof rawUrl !== 'string') return false;
    const trimmed = rawUrl.trim();
    if (!trimmed) return false;
    const rawLower = trimmed.toLowerCase();
    if (
      rawLower.startsWith('chrome://') ||
      rawLower.startsWith('chrome-extension://') ||
      rawLower.startsWith('edge://') ||
      rawLower.startsWith('about:') ||
      rawLower.startsWith('javascript:')
    ) {
      return false;
    }

    const info = parseTargetUrl(trimmed);
    const resolvedHref = info.href || rawLower;
    if (isAllowlistedPopup(resolvedHref, info.host)) return false;

    const openerClean = (openerHostname || '').toLowerCase().replace(/\.$/, '');
    const openerBase = getRegistrableDomain(openerClean);
    const targetBase = getRegistrableDomain(info.host);
    const isThirdParty = Boolean(openerBase && targetBase && openerBase !== targetBase);

    if (openerClean && POPUP_RULES.domainRules) {
      const parts = openerClean.split('.');
      for (let i = 0; i <= parts.length - 2; i++) {
        const candidate = parts.slice(i).join('.');
        const patterns = POPUP_RULES.domainRules[candidate];
        if (!Array.isArray(patterns)) continue;
        for (const pat of patterns) {
          if (pat === '*3p*') {
            if (isThirdParty) return true;
          } else if (pat.startsWith('3p:')) {
            if (isThirdParty && matchAbpPattern(resolvedHref, pat.slice(3))) return true;
          } else if (matchAbpPattern(resolvedHref, pat)) {
            return true;
          }
        }
      }
    }

    if (info.host && Array.isArray(POPUP_RULES.globalHosts)) {
      for (const h of POPUP_RULES.globalHosts) {
        if (hostMatches(info.host, h)) return true;
      }
    }
    if (isThirdParty && info.host && Array.isArray(POPUP_RULES.globalThirdPartyHosts)) {
      for (const h of POPUP_RULES.globalThirdPartyHosts) {
        if (hostMatches(info.host, h)) return true;
      }
    }
    if (Array.isArray(POPUP_RULES.globalSubstrings)) {
      for (const pat of POPUP_RULES.globalSubstrings) {
        if (matchAbpPattern(resolvedHref, pat)) return true;
      }
    }
    if (isThirdParty && Array.isArray(POPUP_RULES.globalThirdPartySubstrings)) {
      for (const pat of POPUP_RULES.globalThirdPartySubstrings) {
        if (matchAbpPattern(resolvedHref, pat)) return true;
      }
    }

    return false;
  }

  let lastGesture = {
    time: 0,
    interactive: false,
    href: '',
  };

  let captureAnchorSnapshot = {
    anchor: null,
    href: '',
    target: '',
    time: 0,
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

  function findClosestAnchor(node, ev) {
    if (ev && typeof ev.composedPath === 'function') {
      try {
        const path = ev.composedPath();
        const limit = Math.min(path.length, 10);
        for (let i = 0; i < limit; i++) {
          const item = path[i];
          if (item && item.nodeType === 1) {
            const tag = (item.tagName || '').toUpperCase();
            if (tag === 'A' || tag === 'AREA') return item;
          }
        }
      } catch {
        // Fallback to parentElement walk
      }
    }
    let el = node;
    let depth = 0;
    while (el && el.nodeType === 1 && depth < 6) {
      const tag = (el.tagName || '').toUpperCase();
      if (tag === 'A' || tag === 'AREA') {
        return el;
      }
      el = el.parentElement;
      depth++;
    }
    return null;
  }

  function findClosestAnchorHref(node, ev) {
    const anchor = findClosestAnchor(node, ev);
    return anchor && anchor.href ? String(anchor.href) : '';
  }

  function isNewTabTarget(el) {
    const rawTarget =
      (el && (typeof el.getAttribute === 'function' ? el.getAttribute('target') : null)) ||
      (el && el.target) ||
      '';
    const t = String(rawTarget).trim().toLowerCase();
    if (t === '_self' || t === '_parent' || t === '_top') return false;
    if (t !== '') return true;

    try {
      if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
        const base = document.querySelector('base[target]');
        if (base) {
          const btRaw =
            (typeof base.getAttribute === 'function' ? base.getAttribute('target') : null) ||
            base.target ||
            '';
          const bt = String(btRaw).trim().toLowerCase();
          if (bt && bt !== '_self' && bt !== '_parent' && bt !== '_top') {
            return true;
          }
        }
      }
    } catch {
      // Ignore in restricted environments
    }

    return false;
  }

  function isDirectFileDownloadUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    const trimmed = rawUrl.trim();
    if (/^blob:/i.test(trimmed)) return true;

    const info = parseTargetUrl(trimmed);
    const currentHost = getCurrentHostname();
    if (
      (info.host && POPUNDER_HOST_RE.test(info.host)) ||
      matchesPopupRule(trimmed, currentHost) ||
      AD_QUERY_RE.test(info.href || trimmed)
    ) {
      return false;
    }

    try {
      const pathname = new URL(trimmed, window.location.href).pathname.toLowerCase();
      return (
        pathname.includes('/dl/') ||
        pathname.includes('/download/') ||
        DIRECT_FILE_EXT_RE.test(pathname)
      );
    } catch {
      return false;
    }
  }

  function isInvisibleSyntheticAnchor(el) {
    if (!el) return false;
    const tag = (el.tagName || '').toUpperCase();
    if (tag !== 'A' && tag !== 'AREA') return false;
    if (el.download || (typeof el.hasAttribute === 'function' && el.hasAttribute('download'))) {
      return false;
    }
    if (!el.isConnected) return true;
    const text = (el.textContent || '').trim();
    const childCount = el.children ? el.children.length : 0;
    return text === '' && childCount === 0;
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
    return {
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
  }

  function shouldBlockPopup(rawUrl) {
    const info = parseTargetUrl(rawUrl);
    const now = Date.now();
    const hasRecentGesture = now - lastGesture.time <= GESTURE_WINDOW_MS;
    const currentHost = getCurrentHostname();
    const resolvedHref = info.href || String(rawUrl || '');

    // 1. Preserve trusted OAuth/payment or compiled allowlisted popups backed by a user gesture
    if (
      hasRecentGesture &&
      ((info.host && TRUSTED_POPUP_HOST_RE.test(info.host)) ||
        isAllowlistedPopup(resolvedHref, info.host))
    ) {
      return false;
    }

    // 2. Always block known pop-under hosts or compiled $popup rules (BEFORE same-origin check)
    if (
      (info.host && POPUNDER_HOST_RE.test(info.host)) ||
      matchesPopupRule(rawUrl, currentHost)
    ) {
      return true;
    }

    const currentBase = getRegistrableDomain(currentHost);
    const targetBase = getRegistrableDomain(info.host);
    const isSameSite = Boolean(
      (info.origin && info.origin === window.location.origin) ||
        (currentBase && targetBase && currentBase === targetBase),
    );

    // 3. Block same-site ad-redirect URLs matching common ad tracking params
    if (isSameSite && AD_QUERY_RE.test(resolvedHref)) {
      return true;
    }

    // 4. Preserve legitimate same-site popups backed by a recent user gesture
    if (hasRecentGesture && isSameSite) {
      return false;
    }

    // 5. Block popups opened with no recent user gesture
    if (!hasRecentGesture) {
      return true;
    }

    // 6. Block cross-origin or about:blank popups fired from non-interactive clicks
    if (!lastGesture.interactive) {
      return true;
    }

    // 7. Cross-site popup not in trusted hosts: only allow if user clicked a real <a href> pointing to that exact host
    if (lastGesture.href && info.host) {
      const clickedInfo = parseTargetUrl(lastGesture.href);
      if (clickedInfo.host && clickedInfo.host === info.host) {
        return false;
      }
    }

    return true;
  }

  function shouldBlockLinkNavigation(
    rawUrl,
    {
      isSynthetic = false,
      isDetached = false,
      mutatedToCrossSite = false,
      isInvisibleSynthetic = false,
    } = {},
  ) {
    const info = parseTargetUrl(rawUrl);
    const currentHost = getCurrentHostname();
    const resolvedHref = info.href || String(rawUrl || '');
    const isTrustedOrAllow =
      (info.host && TRUSTED_POPUP_HOST_RE.test(info.host)) ||
      isAllowlistedPopup(resolvedHref, info.host);

    if (!isSynthetic && !mutatedToCrossSite && isTrustedOrAllow) {
      return false;
    }

    if (info.host && POPUNDER_HOST_RE.test(info.host)) {
      return true;
    }

    if (matchesPopupRule(rawUrl, currentHost)) {
      return true;
    }

    const currentBase = getRegistrableDomain(currentHost);
    const targetBase = getRegistrableDomain(info.host);
    const isSameSite = Boolean(
      (info.origin && info.origin === window.location.origin) ||
        (currentBase && targetBase && currentBase === targetBase),
    );

    if (isSameSite && AD_QUERY_RE.test(resolvedHref)) {
      return true;
    }

    if (isInvisibleSynthetic && !isDirectFileDownloadUrl(rawUrl) && !isTrustedOrAllow) {
      return true;
    }

    if (isSynthetic || isDetached || mutatedToCrossSite) {
      if (info.isBlank) return true;
      if (!isSameSite && !isTrustedOrAllow) return true;
    }

    return false;
  }

  // Neutralize transparent fullscreen click-hijacking overlays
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

  function handleCaptureEvent(ev) {
    if (!ev) return;

    // Untrusted synthetic events must never forge a gesture, and must be checked for anchor hijack
    if (ev.isTrusted === false) {
      if (ev.type === 'click') {
        const anchor = findClosestAnchor(ev.target, ev);
        if (anchor && anchor.href) {
          const opensNewTab =
            isNewTabTarget(anchor) ||
            ev.ctrlKey ||
            ev.metaKey ||
            ev.button === 1;
          if (
            opensNewTab &&
            shouldBlockLinkNavigation(String(anchor.href), {
              isSynthetic: true,
              isDetached: !anchor.isConnected,
              isInvisibleSynthetic: isInvisibleSyntheticAnchor(anchor),
            })
          ) {
            ev.preventDefault();
            ev.stopImmediatePropagation();
            notifyBlocked();
          }
        }
      }
      return;
    }

    if (ev.type === 'click' || ev.type === 'pointerdown' || ev.type === 'mousedown') {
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

    if (ev.type === 'click') {
      const anchor = findClosestAnchor(ev.target, ev);
      const anchorHref = anchor && anchor.href ? String(anchor.href) : '';
      const anchorTarget = anchor ? (anchor.target || '').toLowerCase() : '';
      captureAnchorSnapshot = {
        anchor,
        href: anchorHref,
        target: anchorTarget,
        time: Date.now(),
      };

      if (anchor && isNewTabTarget(anchor) && anchorHref) {
        if (
          shouldBlockLinkNavigation(anchorHref, {
            isSynthetic: false,
            isDetached: !anchor.isConnected,
            isInvisibleSynthetic: !anchor.isConnected,
          })
        ) {
          // Prevent opening the ad tab while letting legitimate site click handlers advance state
          ev.preventDefault();
          notifyBlocked();
        }
      }
    }

    lastGesture = {
      time: Date.now(),
      interactive: isInteractiveTarget(ev.target),
      href: findClosestAnchorHref(ev.target, ev),
    };
  }

  // Bubble-phase guard catches anchors whose href/target was mutated during click handlers
  function handleBubbleLinkEvent(ev) {
    if (!ev || ev.defaultPrevented) return;
    const anchor = findClosestAnchor(ev.target, ev);
    if (!anchor || !anchor.href) return;

    const anchorHref = String(anchor.href);
    const opensNewTab =
      isNewTabTarget(anchor) ||
      (ev.type === 'auxclick' && ev.button === 1) ||
      ev.ctrlKey ||
      ev.metaKey;
    if (!opensNewTab) return;

    let mutatedToCrossSite = false;
    if (
      captureAnchorSnapshot.anchor === anchor &&
      Date.now() - captureAnchorSnapshot.time <= 2000
    ) {
      const currentBase = getRegistrableDomain(getCurrentHostname());
      const beforeInfo = parseTargetUrl(captureAnchorSnapshot.href);
      const afterInfo = parseTargetUrl(anchorHref);
      const beforeWasPlaceholder =
        !captureAnchorSnapshot.href ||
        captureAnchorSnapshot.href.endsWith('#') ||
        beforeInfo.isBlank ||
        Boolean(beforeInfo.host && currentBase && getRegistrableDomain(beforeInfo.host) === currentBase);
      const afterIsCrossSite = Boolean(
        afterInfo.host && currentBase && getRegistrableDomain(afterInfo.host) !== currentBase,
      );
      if (beforeWasPlaceholder && afterIsCrossSite && beforeInfo.host !== afterInfo.host) {
        mutatedToCrossSite = true;
      }
    }

    const isUntrusted = ev.isTrusted === false;
    if (
      shouldBlockLinkNavigation(anchorHref, {
        isSynthetic: isUntrusted,
        isDetached: !anchor.isConnected,
        mutatedToCrossSite,
        isInvisibleSynthetic: isUntrusted ? isInvisibleSyntheticAnchor(anchor) : !anchor.isConnected,
      })
    ) {
      ev.preventDefault();
      notifyBlocked();
    }
  }

  try {
    for (const evt of ['pointerdown', 'mousedown', 'click', 'keydown']) {
      window.addEventListener(evt, handleCaptureEvent, true);
    }
    window.addEventListener('click', handleBubbleLinkEvent, false);
    window.addEventListener('auxclick', handleBubbleLinkEvent, false);
  } catch {
    // Ignore in minimal environments
  }

  function lockProp(obj, prop, value) {
    try {
      Object.defineProperty(obj, prop, {
        value,
        writable: false,
        configurable: false,
      });
    } catch {
      try {
        obj[prop] = value;
      } catch {
        // Ignore
      }
    }
  }

  function shouldBlockFormSubmit(form) {
    if (!form || !isNewTabTarget(form)) return false;
    const action =
      (typeof form.getAttribute === 'function' ? form.getAttribute('action') : '') ||
      form.action ||
      window.location.href;
    return (
      shouldBlockLinkNavigation(action, {
        isSynthetic: false,
        isDetached: !form.isConnected,
      }) || shouldBlockPopup(action)
    );
  }

  function createGuardedClick(nativeClick) {
    const guardedClick = function click() {
      const tag = (this?.tagName || '').toUpperCase();
      const href = this?.href ? String(this.href) : '';
      if ((tag === 'A' || tag === 'AREA') && isNewTabTarget(this) && href) {
        if (
          shouldBlockLinkNavigation(href, {
            isSynthetic: true,
            isDetached: !this.isConnected,
            isInvisibleSynthetic: isInvisibleSyntheticAnchor(this),
          })
        ) {
          notifyBlocked();
          return;
        }
      }
      return Reflect.apply(nativeClick, this, arguments);
    };
    try {
      Object.defineProperty(guardedClick, 'name', { value: 'click' });
      Object.defineProperty(guardedClick, 'toString', {
        value: () => 'function click() { [native code] }',
      });
      Object.defineProperty(guardedClick, GUARDED_FN, { value: true });
    } catch {
      guardedClick[GUARDED_FN] = true;
    }
    return guardedClick;
  }

  const wrappedWindows = new WeakSet();

  function installWindowGuards(win) {
    try {
      if (!win || wrappedWindows.has(win)) return;
      wrappedWindows.add(win);

      // 1. Guard win.open
      const nativeOpen = win.open;
      if (typeof nativeOpen === 'function' && !nativeOpen[GUARDED_FN]) {
        const guardedOpen = function open(url) {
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
          Object.defineProperty(guardedOpen, GUARDED_FN, { value: true });
        } catch {
          guardedOpen[GUARDED_FN] = true;
        }
        lockProp(win, 'open', guardedOpen);
      }

      // 2. Guard win.Window.prototype.open
      const winProto = win.Window?.prototype;
      const nativeProtoOpen = winProto?.open;
      if (typeof nativeProtoOpen === 'function' && !nativeProtoOpen[GUARDED_FN]) {
        const guardedProtoOpen = function open(url) {
          if (shouldBlockPopup(url)) {
            notifyBlocked();
            return createFakeWindow();
          }
          return Reflect.apply(nativeProtoOpen, this, arguments);
        };
        try {
          Object.defineProperty(guardedProtoOpen, 'name', { value: 'open' });
          Object.defineProperty(guardedProtoOpen, 'toString', {
            value: () => 'function open() { [native code] }',
          });
          Object.defineProperty(guardedProtoOpen, GUARDED_FN, { value: true });
        } catch {
          guardedProtoOpen[GUARDED_FN] = true;
        }
        lockProp(winProto, 'open', guardedProtoOpen);
      }

      // 3. Guard HTMLElement.prototype.click AND HTMLAnchorElement.prototype.click
      const htmlProto = win.HTMLElement?.prototype;
      const anchorProto = win.HTMLAnchorElement?.prototype;
      const nativeHtmlClick =
        htmlProto && typeof htmlProto.click === 'function' ? htmlProto.click : null;
      const ownAnchorClick =
        anchorProto &&
        Object.prototype.hasOwnProperty.call(anchorProto, 'click') &&
        typeof anchorProto.click === 'function'
          ? anchorProto.click
          : null;

      if (nativeHtmlClick && !nativeHtmlClick[GUARDED_FN]) {
        lockProp(htmlProto, 'click', createGuardedClick(nativeHtmlClick));
      }
      if (anchorProto) {
        const baseAnchorClick = ownAnchorClick || nativeHtmlClick;
        if (baseAnchorClick && !baseAnchorClick[GUARDED_FN]) {
          lockProp(anchorProto, 'click', createGuardedClick(baseAnchorClick));
        }
      }

      // 4. Guard EventTarget.prototype.dispatchEvent
      const etProto = win.EventTarget?.prototype;
      const nativeDispatch = etProto?.dispatchEvent;
      if (typeof nativeDispatch === 'function' && !nativeDispatch[GUARDED_FN]) {
        const guardedDispatch = function dispatchEvent(ev) {
          if (!ev || (ev.type !== 'click' && ev.type !== 'submit')) {
            return Reflect.apply(nativeDispatch, this, arguments);
          }

          const tag = (this?.tagName || '').toUpperCase();
          if (ev.type === 'click' && (tag === 'A' || tag === 'AREA') && this.href) {
            const opensNewTab =
              isNewTabTarget(this) || ev.ctrlKey || ev.metaKey || ev.button === 1;
            if (
              opensNewTab &&
              shouldBlockLinkNavigation(String(this.href), {
                isSynthetic: true,
                isDetached: !this.isConnected,
                isInvisibleSynthetic: isInvisibleSyntheticAnchor(this),
              })
            ) {
              notifyBlocked();
              return false;
            }
          }

          if (ev.type === 'submit' && tag === 'FORM' && isNewTabTarget(this)) {
            const action =
              (typeof this.getAttribute === 'function' ? this.getAttribute('action') : '') ||
              this.action ||
              window.location.href;
            if (
              shouldBlockLinkNavigation(action, {
                isSynthetic: true,
                isDetached: !this.isConnected,
              }) ||
              shouldBlockPopup(action)
            ) {
              notifyBlocked();
              return false;
            }
          }

          return Reflect.apply(nativeDispatch, this, arguments);
        };
        try {
          Object.defineProperty(guardedDispatch, 'name', { value: 'dispatchEvent' });
          Object.defineProperty(guardedDispatch, GUARDED_FN, { value: true });
        } catch {
          guardedDispatch[GUARDED_FN] = true;
        }
        lockProp(etProto, 'dispatchEvent', guardedDispatch);
      }

      // 5. Guard HTMLFormElement.prototype.submit & requestSubmit
      const formProto = win.HTMLFormElement?.prototype;
      if (formProto) {
        const nativeFormSubmit = formProto.submit;
        if (typeof nativeFormSubmit === 'function' && !nativeFormSubmit[GUARDED_FN]) {
          const guardedSubmit = function submit() {
            if (shouldBlockFormSubmit(this)) {
              notifyBlocked();
              return;
            }
            return Reflect.apply(nativeFormSubmit, this, arguments);
          };
          try {
            Object.defineProperty(guardedSubmit, GUARDED_FN, { value: true });
          } catch {
            guardedSubmit[GUARDED_FN] = true;
          }
          lockProp(formProto, 'submit', guardedSubmit);
        }

        const nativeRequestSubmit = formProto.requestSubmit;
        if (typeof nativeRequestSubmit === 'function' && !nativeRequestSubmit[GUARDED_FN]) {
          const guardedRequestSubmit = function requestSubmit() {
            if (shouldBlockFormSubmit(this)) {
              notifyBlocked();
              return;
            }
            return Reflect.apply(nativeRequestSubmit, this, arguments);
          };
          try {
            Object.defineProperty(guardedRequestSubmit, GUARDED_FN, { value: true });
          } catch {
            guardedRequestSubmit[GUARDED_FN] = true;
          }
          lockProp(formProto, 'requestSubmit', guardedRequestSubmit);
        }
      }
    } catch {
      // Ignore cross-origin or restricted windows
    }
  }

  installWindowGuards(window);

  // Guard child iframe windows accessed via contentWindow OR contentDocument.defaultView
  try {
    if (typeof HTMLIFrameElement !== 'undefined' && HTMLIFrameElement.prototype) {
      const descWin = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow');
      if (descWin && typeof descWin.get === 'function') {
        Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
          configurable: true,
          enumerable: descWin.enumerable,
          get() {
            const cw = descWin.get.call(this);
            try {
              if (cw) installWindowGuards(cw);
            } catch {
              // Cross-origin frame
            }
            return cw;
          },
        });
      }

      const descDoc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentDocument');
      if (descDoc && typeof descDoc.get === 'function') {
        Object.defineProperty(HTMLIFrameElement.prototype, 'contentDocument', {
          configurable: true,
          enumerable: descDoc.enumerable,
          get() {
            const doc = descDoc.get.call(this);
            try {
              if (doc && doc.defaultView) installWindowGuards(doc.defaultView);
            } catch {
              // Cross-origin frame
            }
            return doc;
          },
        });
      }
    }
  } catch {
    // Ignore
  }

  try {
    window.addEventListener(
      'submit',
      (ev) => {
        if (ev && !ev.defaultPrevented && shouldBlockFormSubmit(ev.target)) {
          ev.preventDefault();
          notifyBlocked();
        }
      },
      false,
    );
  } catch {
    // Ignore
  }
})();
