(() => {
  'use strict';

  const existingGpt = window.googletag && typeof window.googletag === 'object' ? window.googletag : {};
  if (existingGpt._67bSurrogate) return;

  const queued = Array.isArray(existingGpt.cmd) ? existingGpt.cmd.slice() : [];
  const slots = [];
  const listeners = new Map();

  function emitEvent(eventName, payload) {
    const fns = listeners.get(eventName) || [];
    for (const fn of fns) {
      try {
        fn(payload);
      } catch {
        // Ignore site callback errors
      }
    }
  }

  function createSlot(adUnitPath, size, optDiv) {
    const slotId = typeof optDiv === 'string' ? optDiv : '';
    const targeting = new Map();
    const slot = {
      addService() {
        return slot;
      },
      setTargeting(key, val) {
        targeting.set(key, val);
        return slot;
      },
      clearTargeting(key) {
        if (key === undefined) targeting.clear();
        else targeting.delete(key);
        return slot;
      },
      getTargeting(key) {
        const val = targeting.get(key);
        return val === undefined ? [] : Array.isArray(val) ? val : [val];
      },
      getTargetingKeys() {
        return [...targeting.keys()];
      },
      defineSizeMapping() {
        return slot;
      },
      setCollapseEmptyDiv() {
        return slot;
      },
      setCategoryExclusion() {
        return slot;
      },
      setClickUrl() {
        return slot;
      },
      setForceSafeFrame() {
        return slot;
      },
      setSafeFrameConfig() {
        return slot;
      },
      getAdUnitPath() {
        return String(adUnitPath || '');
      },
      getSlotElementId() {
        return slotId;
      },
      getSizes() {
        return Array.isArray(size) ? size : [];
      },
    };
    slots.push(slot);
    return slot;
  }

  let initialLoadDisabled = false;
  const pubadsService = {
    enableSingleRequest() {
      return pubadsService;
    },
    collapseEmptyDivs() {
      return pubadsService;
    },
    setCentering() {
      return pubadsService;
    },
    setTargeting() {
      return pubadsService;
    },
    clearTargeting() {
      return pubadsService;
    },
    setPrivacySettings() {
      return pubadsService;
    },
    setRequestNonPersonalizedAds() {
      return pubadsService;
    },
    setCookieOptions() {
      return pubadsService;
    },
    setLocation() {
      return pubadsService;
    },
    disableInitialLoad() {
      initialLoadDisabled = true;
      return pubadsService;
    },
    isInitialLoadDisabled() {
      return initialLoadDisabled;
    },
    enableAsyncRendering() {
      return pubadsService;
    },
    enableSyncRendering() {
      return pubadsService;
    },
    refresh(targetSlots) {
      const list = Array.isArray(targetSlots) && targetSlots.length ? targetSlots : slots;
      for (const slot of list) {
        emitSlotEvents(slot);
      }
    },
    clear() {
      return true;
    },
    addEventListener(type, fn) {
      if (typeof fn !== 'function') return pubadsService;
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
      return pubadsService;
    },
    removeEventListener(type, fn) {
      const arr = listeners.get(type);
      if (arr) {
        listeners.set(
          type,
          arr.filter((item) => item !== fn),
        );
      }
      return pubadsService;
    },
    getSlots() {
      return slots.slice();
    },
  };

  function emitSlotEvents(slot) {
    if (!slot) return;
    emitEvent('slotRenderEnded', {
      slot,
      isEmpty: false,
      size: [300, 250],
      advertiserId: null,
      campaignId: null,
      creativeId: null,
      lineItemId: null,
      serviceName: 'publisher_ads',
      sourceAgnosticCreativeId: null,
      sourceAgnosticLineItemId: null,
    });
    emitEvent('slotOnload', { slot, serviceName: 'publisher_ads' });
    emitEvent('impressionViewable', { slot, serviceName: 'publisher_ads' });
  }

  const companionService = {
    setRefreshUnfilledSlots() {},
    enableSyncLoading() {},
  };

  const sizeMappingBuilder = {
    addSize() {
      return sizeMappingBuilder;
    },
    build() {
      return [];
    },
  };

  const cmdQueue = {
    push(...fns) {
      for (const fn of fns) {
        if (typeof fn === 'function') {
          try {
            fn();
          } catch {
            // Keep page execution resilient
          }
        }
      }
      return 0;
    },
  };

  const gpt = {
    _67bSurrogate: true,
    apiReady: true,
    pubadsReady: true,
    version: '20261201',
    cmd: cmdQueue,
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
    defineSlot(adUnitPath, size, optDiv) {
      return createSlot(adUnitPath, size, optDiv);
    },
    defineOutOfPageSlot(adUnitPath, optDiv) {
      return createSlot(adUnitPath, [1, 1], optDiv);
    },
    destroySlots() {
      slots.length = 0;
      return true;
    },
    pubads() {
      return pubadsService;
    },
    companionAds() {
      return companionService;
    },
    sizeMapping() {
      return sizeMappingBuilder;
    },
    enableServices() {},
    display(slotOrId) {
      const targetSlot =
        typeof slotOrId === 'string'
          ? slots.find((s) => s.getSlotElementId() === slotOrId) ||
            createSlot('', [300, 250], slotOrId)
          : slotOrId;
      emitSlotEvents(targetSlot);
    },
    setAdDeliveryMode() {},
  };

  try {
    window.googletag = gpt;
  } catch {
    // Ignore if locked
  }

  for (const fn of queued) {
    if (typeof fn === 'function') {
      try {
        fn();
      } catch {
        // Ignore errors from queued callbacks
      }
    }
  }
})();
