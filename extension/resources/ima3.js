(() => {
  'use strict';

  const noop = () => {};

  const AdEvent = {
    Type: {
      ALL_ADS_COMPLETED: 'allAdsCompleted',
      CLICK: 'click',
      COMPLETE: 'complete',
      CONTENT_PAUSE_REQUESTED: 'contentPauseRequested',
      CONTENT_RESUME_REQUESTED: 'contentResumeRequested',
      FIRST_QUARTILE: 'firstQuartile',
      LOADED: 'loaded',
      MIDPOINT: 'midpoint',
      PAUSED: 'paused',
      RESUMED: 'resumed',
      SKIPPED: 'skipped',
      STARTED: 'start',
      THIRD_QUARTILE: 'thirdQuartile',
    },
  };

  const AdErrorEvent = {
    Type: {
      AD_ERROR: 'adError',
    },
  };

  const AdsManagerLoadedEvent = {
    Type: {
      ADS_MANAGER_LOADED: 'adsManagerLoaded',
    },
  };

  class AdDisplayContainer {
    initialize() {}
    destroy() {}
  }

  class AdsRequest {
    constructor() {
      this.adTagUrl = '';
      this.linearAdSlotWidth = 640;
      this.linearAdSlotHeight = 360;
      this.nonLinearAdSlotWidth = 640;
      this.nonLinearAdSlotHeight = 360;
    }
  }

  class AdsRenderingSettings {}

  class AdsManager {
    constructor() {
      this._listeners = new Map();
      this._emitted = false;
    }
    _emit(type) {
      const fns = this._listeners.get(type) || [];
      for (const fn of fns) {
        try {
          fn({ type, getAd: () => ({ isLinear: () => true, getDuration: () => 0 }) });
        } catch {
          // Ignore site listener errors
        }
      }
    }
    _completePlayback() {
      if (this._emitted) return;
      this._emitted = true;
      Promise.resolve().then(() => {
        this._emit(AdEvent.Type.LOADED);
        this._emit(AdEvent.Type.STARTED);
        this._emit(AdEvent.Type.COMPLETE);
        this._emit(AdEvent.Type.CONTENT_RESUME_REQUESTED);
        this._emit(AdEvent.Type.ALL_ADS_COMPLETED);
      });
    }
    init() {}
    start() {
      this._completePlayback();
    }
    resume() {}
    pause() {}
    resize() {}
    skip() {
      this._completePlayback();
    }
    stop() {}
    destroy() {
      this._listeners.clear();
    }
    setVolume() {}
    getRemainingTime() {
      return 0;
    }
    addEventListener(type, fn) {
      if (typeof fn !== 'function') return;
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const arr = this._listeners.get(type);
      if (arr) {
        this._listeners.set(
          type,
          arr.filter((item) => item !== fn),
        );
      }
    }
  }

  class AdsLoader {
    constructor() {
      this._listeners = new Map();
    }
    getSettings() {
      return settings;
    }
    addEventListener(type, fn) {
      if (typeof fn !== 'function') return;
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const arr = this._listeners.get(type);
      if (arr) {
        this._listeners.set(
          type,
          arr.filter((item) => item !== fn),
        );
      }
    }
    requestAds() {
      const loadedListeners = this._listeners.get(AdsManagerLoadedEvent.Type.ADS_MANAGER_LOADED) || [];
      if (loadedListeners.length > 0) {
        const manager = new AdsManager();
        Promise.resolve().then(() => {
          for (const fn of loadedListeners) {
            try {
              fn({ getAdsManager: () => manager });
            } catch {
              // Ignore
            }
          }
        });
      }
    }
    contentComplete() {}
    destroy() {}
  }

  const settings = {
    setVpaidMode: noop,
    setLocale: noop,
    setPlayerType: noop,
    setPlayerVersion: noop,
    setDisableCustomPlaybackForIOS10Plus: noop,
    setNumRedirects: noop,
    setAutoPlayAdBreaks: noop,
  };

  const ima = {
    VERSION: '3.600.0',
    AdDisplayContainer,
    AdsLoader,
    AdsRequest,
    AdsRenderingSettings,
    AdEvent,
    AdErrorEvent,
    AdsManagerLoadedEvent,
    ViewMode: { NORMAL: 'normal', FULLSCREEN: 'fullscreen' },
    OmidAccessMode: { FULL: 'full', DOMAIN: 'domain', LIMITED: 'limited' },
    ImaSdkSettings: {
      VpaidMode: { DISABLED: 0, ENABLED: 1, INSECURE: 2 },
    },
    settings,
  };

  window.google = window.google || {};
  window.google.ima = ima;
})();
