(() => {
  'use strict';

  const SHIELD_FLAG = Symbol.for('__67b_youtube_shield__');
  if (window[SHIELD_FLAG]) return;
  try {
    Object.defineProperty(window, SHIELD_FLAG, { value: true, enumerable: false });
  } catch {
    return;
  }

  const PLAYER_AD_KEYS = [
    'adPlacements',
    'playerAds',
    'adSlots',
    'adBreakHeartbeatParams',
    'adBreakParams',
  ];

  const FEED_AD_KEYS = new Set([
    'adSlotRenderer',
    'promotedSparklesWebRenderer',
    'promotedSparklesTextSearchRenderer',
    'displayAdRenderer',
    'bannerPromoRenderer',
    'inFeedAdLayoutRenderer',
    'actionCompanionAdRenderer',
    'statementBannerRenderer',
    'enforcementMessageViewModel',
  ]);

  const YT_API_PATH_RE =
    /\/(?:youtubei\/v1\/(?:player|next|browse|search|reel\/reel_watch_sequence|navigation\/resolve_url)|get_watch|playlist)(?:[/?#]|$)/i;

  function hasAnyKey(obj, keySet) {
    if (!obj || typeof obj !== 'object') return false;
    for (const k of Object.keys(obj)) {
      if (keySet.has(k)) return true;
    }
    return false;
  }

  function isFeedAdEntry(item) {
    if (!item || typeof item !== 'object') return false;
    if (hasAnyKey(item, FEED_AD_KEYS)) return true;
    if (item.richItemRenderer?.content && hasAnyKey(item.richItemRenderer.content, FEED_AD_KEYS)) {
      return true;
    }
    if (item.command?.reelWatchEndpoint?.adClientParams?.isAd) {
      return true;
    }
    return false;
  }

  function stripPlayerFields(node) {
    if (!node || typeof node !== 'object') return;
    for (const key of PLAYER_AD_KEYS) {
      if (key in node) {
        try {
          delete node[key];
        } catch {
          node[key] = undefined;
        }
      }
    }
    if (node.auxiliaryUi?.messageRenderers && 'bkaEnforcementMessageViewModel' in node.auxiliaryUi.messageRenderers) {
      try {
        delete node.auxiliaryUi.messageRenderers.bkaEnforcementMessageViewModel;
      } catch {
        node.auxiliaryUi.messageRenderers.bkaEnforcementMessageViewModel = undefined;
      }
    }
  }

  function pruneYouTubeData(data, seen = new WeakSet(), depth = 0) {
    if (!data || typeof data !== 'object' || depth > 16) return data;
    if (seen.has(data)) return data;
    seen.add(data);

    if (Array.isArray(data)) {
      for (let i = 0; i < data.length; i++) {
        pruneYouTubeData(data[i], seen, depth + 1);
      }
      return data;
    }

    stripPlayerFields(data);

    if (data.playerResponse && typeof data.playerResponse === 'object') {
      stripPlayerFields(data.playerResponse);
      pruneYouTubeData(data.playerResponse, seen, depth + 1);
    }

    if (data.endpoint?.watchEndpoint?.unserializedPrefetchData?.playerResponse) {
      pruneYouTubeData(
        data.endpoint.watchEndpoint.unserializedPrefetchData.playerResponse,
        seen,
        depth + 1,
      );
    }

    if (Array.isArray(data.entries)) {
      data.entries = data.entries.filter((entry) => !entry?.command?.reelWatchEndpoint?.adClientParams?.isAd);
      for (let i = 0; i < data.entries.length; i++) {
        pruneYouTubeData(data.entries[i], seen, depth + 1);
      }
    }

    if (data.reelWatchSequenceResponse && Array.isArray(data.reelWatchSequenceResponse.entries)) {
      data.reelWatchSequenceResponse.entries = data.reelWatchSequenceResponse.entries.filter(
        (entry) => !entry?.command?.reelWatchEndpoint?.adClientParams?.isAd,
      );
    }

    for (const listKey of ['contents', 'items']) {
      if (Array.isArray(data[listKey])) {
        data[listKey] = data[listKey].filter((item) => !isFeedAdEntry(item));
        for (let i = 0; i < data[listKey].length; i++) {
          pruneYouTubeData(data[listKey][i], seen, depth + 1);
        }
      }
    }

    for (const key of Object.keys(data)) {
      if (key === 'entries' || key === 'contents' || key === 'items' || key === 'playerResponse') {
        continue;
      }
      const val = data[key];
      if (val && typeof val === 'object') {
        pruneYouTubeData(val, seen, depth + 1);
      }
    }

    return data;
  }

  // 1. Trap window.ytInitialPlayerResponse and window.ytInitialData
  function trapGlobalResponse(propName) {
    let currentValue = window[propName];
    if (currentValue && typeof currentValue === 'object') {
      pruneYouTubeData(currentValue);
    }
    try {
      const desc = Object.getOwnPropertyDescriptor(window, propName);
      if (desc && desc.configurable === false) return;
      Object.defineProperty(window, propName, {
        configurable: true,
        enumerable: true,
        get() {
          return currentValue;
        },
        set(val) {
          currentValue = val && typeof val === 'object' ? pruneYouTubeData(val) : val;
        },
      });
    } catch {
      // Ignore if locked
    }
  }

  trapGlobalResponse('ytInitialPlayerResponse');
  trapGlobalResponse('ytInitialData');

  // 2. Wrap JSON.parse to prune YouTube player/feed objects
  try {
    if (typeof JSON !== 'undefined' && typeof JSON.parse === 'function') {
      const nativeParse = JSON.parse;
      const guardedParse = function parse(text) {
        const result = Reflect.apply(nativeParse, this, arguments);
        if (result && typeof result === 'object') {
          if (
            typeof text === 'string' &&
            (text.includes('adPlacements') ||
              text.includes('playerAds') ||
              text.includes('adSlots') ||
              text.includes('adSlotRenderer') ||
              text.includes('adClientParams') ||
              text.includes('enforcementMessageViewModel'))
          ) {
            pruneYouTubeData(result);
          }
        }
        return result;
      };
      try {
        Object.defineProperty(guardedParse, 'name', { value: 'parse' });
      } catch {
        // Ignore
      }
      JSON.parse = guardedParse;
    }
  } catch {
    // Ignore
  }

  // 3. Wrap Response.prototype.json and window.fetch for YouTube API calls
  try {
    if (typeof Response === 'function' && Response.prototype && typeof Response.prototype.json === 'function') {
      const nativeJson = Response.prototype.json;
      Response.prototype.json = function json() {
        return Reflect.apply(nativeJson, this, arguments).then((data) => {
          if (data && typeof data === 'object') {
            pruneYouTubeData(data);
          }
          return data;
        });
      };
    }
  } catch {
    // Ignore
  }

  function extractUrl(input) {
    if (typeof input === 'string') return input;
    if (input && typeof input.url === 'string') return input.url;
    return '';
  }

  try {
    if (typeof window.fetch === 'function') {
      const nativeFetch = window.fetch;
      const guardedFetch = function fetch(input) {
        const reqUrl = extractUrl(input);
        const promise = Reflect.apply(nativeFetch, this, arguments);
        if (!reqUrl || !YT_API_PATH_RE.test(reqUrl) || !promise || typeof promise.then !== 'function') {
          return promise;
        }
        return promise.then((res) => {
          if (!res || typeof res !== 'object') return res;
          if (typeof res.text === 'function') {
            const origText = res.text.bind(res);
            try {
              Object.defineProperty(res, 'text', {
                configurable: true,
                value: () =>
                  origText().then((txt) => {
                    try {
                      if (
                        typeof txt === 'string' &&
                        (txt.includes('adPlacements') ||
                          txt.includes('playerAds') ||
                          txt.includes('adSlots') ||
                          txt.includes('adSlotRenderer') ||
                          txt.includes('adClientParams') ||
                          txt.includes('enforcementMessageViewModel'))
                      ) {
                        const parsed = JSON.parse(txt);
                        pruneYouTubeData(parsed);
                        return JSON.stringify(parsed);
                      }
                    } catch {
                      // Return raw text if non-JSON
                    }
                    return txt;
                  }),
              });
            } catch {
              // Ignore if response is frozen
            }
          }
          return res;
        });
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

  // 4. Defuse YouTube anti-adblock abnormality promise handler
  try {
    if (typeof Promise === 'function' && Promise.prototype && typeof Promise.prototype.then === 'function' && typeof Proxy === 'function') {
      Promise.prototype.then = new Proxy(Promise.prototype.then, {
        apply(target, thisArg, args) {
          const fn = args?.[0];
          if (typeof fn === 'function') {
            try {
              if (Function.prototype.toString.call(fn).includes('onAbnormalityDetected')) {
                args[0] = function () {};
              }
            } catch {
              // Ignore
            }
          }
          return Reflect.apply(target, thisArg, args);
        },
      });
    }
  } catch {
    // Ignore
  }

  // 5. Scoped YouTube ad CSS + SSAI ad-skipper + enforcement dialog cleaner
  const YT_STYLE_CSS = `
    ytd-ad-slot-renderer,
    ytd-in-feed-ad-layout-renderer,
    ytd-promoted-sparkles-web-renderer,
    ytd-display-ad-renderer,
    ytd-banner-promo-renderer,
    ytd-companion-slot-renderer,
    #masthead-ad,
    #player-ads,
    .ytp-ad-overlay-container,
    .ytp-ad-message-container,
    ytd-enforcement-message-view-model,
    yt-mealbar-promo-renderer,
    tp-yt-paper-dialog:has(ytd-enforcement-message-view-model) {
      display: none !important;
    }
  `;

  function injectYouTubeStyle() {
    try {
      if (typeof document === 'undefined' || typeof document.createElement !== 'function') return;
      if (document.getElementById && document.getElementById('67b-yt-style')) return;
      const target = document.head || document.documentElement;
      if (!target || typeof target.appendChild !== 'function') return;
      const style = document.createElement('style');
      style.id = '67b-yt-style';
      style.textContent = YT_STYLE_CSS;
      target.appendChild(style);
    } catch {
      // Ignore
    }
  }

  let savedPlayerState = null;
  let adTickTimer = null;

  function clearEnforcementDialogs() {
    try {
      if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
      const modals = document.querySelectorAll('ytd-enforcement-message-view-model');
      let removed = false;
      for (const modal of modals) {
        const dialog = typeof modal.closest === 'function' ? modal.closest('tp-yt-paper-dialog') : null;
        const target = dialog || modal;
        if (target && typeof target.remove === 'function') {
          target.remove();
          removed = true;
        }
      }
      if (removed) {
        for (const backdrop of document.querySelectorAll('tp-yt-iron-overlay-backdrop')) {
          if (typeof backdrop.remove === 'function') backdrop.remove();
        }
        const video = document.querySelector('#movie_player video, video.html5-main-video');
        if (video && video.paused && typeof video.play === 'function') {
          video.play().catch?.(() => {});
        }
      }
    } catch {
      // Ignore
    }
  }

  function handleAdPlayback() {
    try {
      if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return false;
      const player = document.getElementById ? document.getElementById('movie_player') : null;
      const isAdShowing = Boolean(
        player &&
          player.classList &&
          (player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting')),
      );

      const video =
        (player && typeof player.querySelector === 'function' ? player.querySelector('video') : null) ||
        document.querySelector('video.html5-main-video');

      if (isAdShowing) {
        if (video) {
          if (!savedPlayerState) {
            savedPlayerState = {
              muted: Boolean(video.muted),
              playbackRate: Number.isFinite(video.playbackRate) ? video.playbackRate : 1,
            };
          }
          video.muted = true;
          if (Number.isFinite(video.duration) && video.duration > 0 && video.currentTime < video.duration - 0.1) {
            video.currentTime = video.duration;
          } else {
            video.playbackRate = 16;
          }
        }

        const skipBtn = document.querySelector(
          '.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern',
        );
        if (skipBtn && typeof skipBtn.click === 'function') {
          skipBtn.click();
        }
        return true;
      }

      if (savedPlayerState && video) {
        video.muted = savedPlayerState.muted;
        video.playbackRate = savedPlayerState.playbackRate;
        savedPlayerState = null;
      }
      return false;
    } catch {
      return false;
    }
  }

  function syncYouTubeDom() {
    injectYouTubeStyle();
    clearEnforcementDialogs();
    const adActive = handleAdPlayback();
    if (adActive && !adTickTimer) {
      adTickTimer = setInterval(() => {
        if (!handleAdPlayback()) {
          clearInterval(adTickTimer);
          adTickTimer = null;
        }
      }, 250);
    } else if (!adActive && adTickTimer) {
      clearInterval(adTickTimer);
      adTickTimer = null;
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
          syncYouTubeDom();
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
          obs.observe(root, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['class'],
          });
        }
      }
    }
  } catch {
    // Ignore in minimal test sandboxes
  }
})();
