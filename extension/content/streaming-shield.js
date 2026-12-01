(() => {
  'use strict';

  const SHIELD_FLAG = Symbol.for('__67b_streaming_shield__');
  if (window[SHIELD_FLAG]) return;
  try {
    Object.defineProperty(window, SHIELD_FLAG, { value: true, enumerable: false });
  } catch {
    return;
  }

  const host = (window.location?.hostname || '').toLowerCase();
  const isCrunchyroll = host === 'crunchyroll.com' || host.endsWith('.crunchyroll.com');
  const isSpotify = host === 'open.spotify.com' || host.endsWith('.spotify.com');
  const isTwitch = host === 'twitch.tv' || host.endsWith('.twitch.tv');

  const VAST_TAG_RE =
    /(?:pubads\.g\.doubleclick\.net\/gampad\/ads|googleads\.g\.doubleclick\.net\/pagead\/ads|vast\.xml|\/vmap(?:[/?#]|$)|soundcloud\.com\/audio-ads\?)/i;

  const SPOTIFY_AD_RE =
    /(?:spclient\.wg\.spotify\.com\/(?:ad-logic|ads)\/|open\.spotify\.com\/api\/ads\/)/i;

  function extractUrl(input) {
    if (typeof input === 'string') return input;
    if (input && typeof input.url === 'string') return input.url;
    return '';
  }

  function createSyntheticResponse(body, contentType) {
    if (typeof Response === 'function') {
      return new Response(body, {
        status: 200,
        statusText: 'OK',
        headers: { 'Content-Type': contentType },
      });
    }
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: { get: () => contentType },
      text: async () => body,
      json: async () => (contentType.includes('json') ? JSON.parse(body) : {}),
    };
  }

  function injectStyle(id, cssText) {
    try {
      if (typeof document === 'undefined' || typeof document.createElement !== 'function') return;
      if (document.getElementById && document.getElementById(id)) return;
      const target = document.head || document.documentElement;
      if (!target || typeof target.appendChild !== 'function') return;
      const style = document.createElement('style');
      style.id = id;
      style.textContent = cssText;
      target.appendChild(style);
    } catch {
      // Ignore
    }
  }

  // 1. Crunchyroll: prune ad_breaks from JSON payloads + defuse onAdVideoStart intervals
  function pruneAdBreaks(node, seen = new WeakSet(), depth = 0) {
    if (!node || typeof node !== 'object' || depth > 12) return node;
    if (seen.has(node)) return node;
    seen.add(node);

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        pruneAdBreaks(node[i], seen, depth + 1);
      }
      return node;
    }

    if ('ad_breaks' in node) {
      try {
        delete node.ad_breaks;
      } catch {
        node.ad_breaks = undefined;
      }
    }

    for (const k of Object.keys(node)) {
      const v = node[k];
      if (v && typeof v === 'object') {
        pruneAdBreaks(v, seen, depth + 1);
      }
    }
    return node;
  }

  if (isCrunchyroll) {
    try {
      if (typeof JSON !== 'undefined' && typeof JSON.parse === 'function') {
        const nativeParse = JSON.parse;
        JSON.parse = function parse(text) {
          const result = Reflect.apply(nativeParse, this, arguments);
          if (result && typeof result === 'object' && typeof text === 'string' && text.includes('ad_breaks')) {
            pruneAdBreaks(result);
          }
          return result;
        };
      }
    } catch {
      // Ignore
    }

    try {
      if (typeof Response === 'function' && Response.prototype && typeof Response.prototype.json === 'function') {
        const nativeJson = Response.prototype.json;
        Response.prototype.json = function json() {
          return Reflect.apply(nativeJson, this, arguments).then((data) => {
            if (data && typeof data === 'object') {
              pruneAdBreaks(data);
            }
            return data;
          });
        };
      }
    } catch {
      // Ignore
    }

    try {
      if (typeof window.setInterval === 'function') {
        const nativeSetInterval = window.setInterval;
        const guardedInterval = function setInterval(callback) {
          let src = '';
          if (typeof callback === 'string') {
            src = callback;
          } else if (typeof callback === 'function') {
            try {
              src = Function.prototype.toString.call(callback);
            } catch {
              src = '';
            }
          }
          if (src && src.includes('onAdVideoStart')) {
            return 0;
          }
          return Reflect.apply(nativeSetInterval, this, arguments);
        };
        try {
          Object.defineProperty(guardedInterval, 'name', { value: 'setInterval' });
          Object.defineProperty(guardedInterval, 'toString', {
            value: () => 'function setInterval() { [native code] }',
          });
        } catch {
          // Ignore
        }
        window.setInterval = guardedInterval;
      }
    } catch {
      // Ignore
    }
  }

  // 2. Fetch spoofing for Spotify Web ad-logic & generic VAST/VMAP ad tags
  try {
    if (typeof window.fetch === 'function') {
      const nativeFetch = window.fetch;
      const guardedFetch = function fetch(input) {
        const reqUrl = extractUrl(input);
        if (reqUrl && isSpotify && SPOTIFY_AD_RE.test(reqUrl)) {
          return Promise.resolve(createSyntheticResponse('{}', 'application/json'));
        }

        const result = Reflect.apply(nativeFetch, this, arguments);
        if (reqUrl && VAST_TAG_RE.test(reqUrl) && result && typeof result.catch === 'function') {
          return result.catch(() =>
            createSyntheticResponse('<?xml version="1.0" encoding="UTF-8"?><VAST version="3.0"/>', 'application/xml'),
          );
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

  // 3. Twitch: hide display banners + mute/restore during stitched SSAI ad breaks
  let savedTwitchMuted = null;

  function handleTwitchAds() {
    injectStyle(
      '67b-twitch-style',
      '.stream-display-ad__wrapper, .tw-ad-banner, [data-test-selector="ad-banner-default-text"] { display: none !important; }',
    );
    try {
      if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
      const adLabel = document.querySelector(
        '[data-a-target="video-ad-label"], [data-a-target="video-ad-countdown"]',
      );
      const video = document.querySelector('video');
      if (!video) return;

      if (adLabel) {
        if (savedTwitchMuted === null) {
          savedTwitchMuted = Boolean(video.muted);
        }
        video.muted = true;
      } else if (savedTwitchMuted !== null) {
        video.muted = savedTwitchMuted;
        savedTwitchMuted = null;
      }
    } catch {
      // Ignore
    }
  }

  // 4. Spotify Web + Generic streaming skip-ad observer
  function syncStreamingDom() {
    if (isSpotify) {
      injectStyle(
        '67b-spotify-style',
        '[data-testid="ad-slot"], [data-testid="leaderboard-ad"], [data-testid="hpto-parent-container"] { display: none !important; }',
      );
    }

    if (isTwitch) {
      handleTwitchAds();
    }

    try {
      if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
      const skipButtons = document.querySelectorAll(
        '[class*="skip-ad"], [data-testid*="skip-ad"], .vjs-skip-ad-button',
      );
      for (const btn of skipButtons) {
        if (btn && typeof btn.click === 'function' && btn.offsetParent !== null) {
          btn.click();
        }
      }
    } catch {
      // Ignore
    }
  }

  try {
    if (typeof document !== 'undefined') {
      let scheduled = false;
      const schedule = () => {
        if (scheduled) return;
        scheduled = true;
        const run = () => {
          scheduled = false;
          syncStreamingDom();
        };
        if (typeof queueMicrotask === 'function') queueMicrotask(run);
        else Promise.resolve().then(run);
      };

      if (document.readyState === 'loading' && typeof document.addEventListener === 'function') {
        document.addEventListener('DOMContentLoaded', schedule, { once: true });
      } else {
        schedule();
      }

      if (typeof MutationObserver === 'function') {
        const obs = new MutationObserver(() => schedule());
        const root = document.documentElement || document;
        if (root) {
          obs.observe(root, { childList: true, subtree: true });
        }
      }
    }
  } catch {
    // Ignore in minimal test sandboxes
  }
})();
