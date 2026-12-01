const TWO_LEVEL_TLDS = new Set([
  'com.br', 'org.br', 'net.br', 'gov.br', 'edu.br',
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk',
  'com.au', 'net.au', 'org.au',
  'co.jp', 'ne.jp', 'or.jp',
  'com.ar', 'com.mx', 'com.co', 'com.pe', 'com.cl', 'com.tr',
]);

/**
 * Extract a best-effort registrable domain (eTLD+1) for same-site vs third-party checks.
 */
export function getRegistrableDomain(hostname) {
  if (!hostname || typeof hostname !== 'string') return '';
  const clean = hostname.toLowerCase().replace(/\.$/, '');
  const parts = clean.split('.').filter(Boolean);
  if (parts.length <= 2) return clean;

  const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
  if (TWO_LEVEL_TLDS.has(lastTwo) && parts.length >= 3) {
    return `${parts[parts.length - 3]}.${lastTwo}`;
  }
  return lastTwo;
}

export function hostMatches(hostname, ruleHost) {
  if (!hostname || !ruleHost) return false;
  return hostname === ruleHost || hostname.endsWith(`.${ruleHost}`);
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

/**
 * Match a normalized lowercase ABP pattern (with optional |, ||, *, ^) against a lowercase URL.
 */
export function matchAbpPattern(urlLower, pattern) {
  if (!pattern) return false;

  // Fast path for plain substrings without anchors, wildcards, or separators
  if (
    !pattern.includes('*') &&
    !pattern.includes('^') &&
    !pattern.startsWith('|')
  ) {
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

      // Segment contains '^' separator tokens
      const subParts = seg.split('^');
      const mustStartAtIdx = s === 0 && (startAnchor || domainAnchor);
      const searchStart = idx;
      let matchedSeg = false;

      const maxStart = mustStartAtIdx ? searchStart : urlLower.length;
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

/**
 * Evaluate whether opening targetUrl from openerHostname matches any compiled $popup rule.
 */
export function matchesPopupRule(targetUrl, openerHostname, popupRules) {
  if (!popupRules || !targetUrl || typeof targetUrl !== 'string') return false;

  const trimmed = targetUrl.trim();
  if (!trimmed) return false;

  const lowerUrl = trimmed.toLowerCase();
  if (
    lowerUrl.startsWith('chrome://') ||
    lowerUrl.startsWith('chrome-extension://') ||
    lowerUrl.startsWith('edge://') ||
    lowerUrl.startsWith('about:') ||
    lowerUrl.startsWith('javascript:')
  ) {
    return false;
  }

  let targetHost = '';
  let resolvedHref = lowerUrl;
  try {
    const base = openerHostname ? `https://${openerHostname}` : undefined;
    const parsed = new URL(trimmed, base);
    targetHost = parsed.hostname.toLowerCase();
    resolvedHref = parsed.href.toLowerCase();
  } catch {
    targetHost = '';
  }

  // 1. Exceptions always win
  if (targetHost && Array.isArray(popupRules.allowHosts)) {
    for (const h of popupRules.allowHosts) {
      if (hostMatches(targetHost, h)) return false;
    }
  }
  if (Array.isArray(popupRules.allowSubstrings)) {
    for (const pat of popupRules.allowSubstrings) {
      if (matchAbpPattern(resolvedHref, pat)) return false;
    }
  }

  const openerClean = (openerHostname || '').toLowerCase().replace(/\.$/, '');
  const openerBase = getRegistrableDomain(openerClean);
  const targetBase = getRegistrableDomain(targetHost);
  const isThirdParty = Boolean(openerBase && targetBase && openerBase !== targetBase);

  // 2. Domain-scoped rules (e.g. /?tag=$popup,domain=fuckingfast.co or $popup,third-party,domain=...)
  if (openerClean && popupRules.domainRules) {
    const parts = openerClean.split('.');
    for (let i = 0; i <= parts.length - 2; i++) {
      const candidate = parts.slice(i).join('.');
      const patterns = popupRules.domainRules[candidate];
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

  // 3. Global host rules
  if (targetHost && Array.isArray(popupRules.globalHosts)) {
    for (const h of popupRules.globalHosts) {
      if (hostMatches(targetHost, h)) return true;
    }
  }
  if (isThirdParty && targetHost && Array.isArray(popupRules.globalThirdPartyHosts)) {
    for (const h of popupRules.globalThirdPartyHosts) {
      if (hostMatches(targetHost, h)) return true;
    }
  }

  // 4. Global URL substring/pattern rules
  if (Array.isArray(popupRules.globalSubstrings)) {
    for (const pat of popupRules.globalSubstrings) {
      if (matchAbpPattern(resolvedHref, pat)) return true;
    }
  }
  if (isThirdParty && Array.isArray(popupRules.globalThirdPartySubstrings)) {
    for (const pat of popupRules.globalThirdPartySubstrings) {
      if (matchAbpPattern(resolvedHref, pat)) return true;
    }
  }

  return false;
}
