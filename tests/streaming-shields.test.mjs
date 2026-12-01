import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const EXT_DIR = path.resolve(import.meta.dirname, '..', 'extension');
const YT_SHIELD_SRC = fs.readFileSync(path.join(EXT_DIR, 'content', 'youtube-shield.js'), 'utf8');
const STREAMING_SHIELD_SRC = fs.readFileSync(
  path.join(EXT_DIR, 'content', 'streaming-shield.js'),
  'utf8',
);
const IMA3_SURROGATE_SRC = fs.readFileSync(path.join(EXT_DIR, 'resources', 'ima3.js'), 'utf8');

function createSandbox(hostname = 'www.youtube.com', { fetchImpl, documentMock } = {}) {
  const timers = [];
  const sandbox = {
    URL,
    Promise,
    Proxy,
    Symbol,
    Object,
    Function,
    Reflect,
    Number,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Array,
    String,
    Boolean,
    Error,
    TypeError,
    JSON: {
      parse: JSON.parse,
      stringify: JSON.stringify,
    },
    location: {
      href: `https://${hostname}/`,
      origin: `https://${hostname}`,
      hostname,
    },
    fetch:
      fetchImpl ||
      (async () => ({
        ok: true,
        status: 200,
        async text() {
          return '{}';
        },
        async json() {
          return {};
        },
      })),
    setInterval(fn, delay) {
      timers.push({ fn, delay });
      return timers.length;
    },
    clearInterval() {},
  };

  if (documentMock) {
    sandbox.document = documentMock;
  }

  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  return { sandbox, timers };
}

test('youtube-shield prunes ytInitialPlayerResponse, JSON.parse, fetch(/youtubei/v1/player), Shorts isAd, feed ads, and onAbnormalityDetected', async () => {
  const playerPayload = {
    videoDetails: { videoId: 'abc123' },
    adPlacements: [{ ad: 1 }],
    playerAds: [{ ad: 2 }],
    adSlots: [{ ad: 3 }],
    adBreakHeartbeatParams: 'xyz',
    auxiliaryUi: {
      messageRenderers: {
        bkaEnforcementMessageViewModel: { title: 'Ad blockers violate...' },
      },
    },
    entries: [
      { command: { reelWatchEndpoint: { videoId: 'ok1' } } },
      { command: { reelWatchEndpoint: { adClientParams: { isAd: true } } } },
    ],
    contents: [
      { videoRenderer: { videoId: 'realVideo' } },
      { adSlotRenderer: { ad: true } },
      { richItemRenderer: { content: { adSlotRenderer: { ad: true } } } },
    ],
  };

  const { sandbox } = createSandbox('www.youtube.com', {
    fetchImpl: async (url) => ({
      ok: true,
      status: 200,
      url,
      async text() {
        return JSON.stringify(playerPayload);
      },
    }),
  });

  vm.runInNewContext(YT_SHIELD_SRC, sandbox);

  // 1. ytInitialPlayerResponse setter trap
  sandbox.ytInitialPlayerResponse = JSON.parse(JSON.stringify(playerPayload));
  assert.equal(sandbox.ytInitialPlayerResponse.videoDetails.videoId, 'abc123');
  assert.equal(sandbox.ytInitialPlayerResponse.adPlacements, undefined);
  assert.equal(sandbox.ytInitialPlayerResponse.playerAds, undefined);
  assert.equal(sandbox.ytInitialPlayerResponse.adSlots, undefined);
  assert.equal(
    sandbox.ytInitialPlayerResponse.auxiliaryUi.messageRenderers.bkaEnforcementMessageViewModel,
    undefined,
  );
  assert.equal(sandbox.ytInitialPlayerResponse.entries.length, 1);
  assert.equal(sandbox.ytInitialPlayerResponse.contents.length, 1);

  // 2. JSON.parse pruning
  const parsed = sandbox.JSON.parse(JSON.stringify(playerPayload));
  assert.equal(parsed.adPlacements, undefined);
  assert.equal(parsed.contents.length, 1);

  // 3. fetch('/youtubei/v1/player') .text() pruning
  const res = await sandbox.fetch('https://www.youtube.com/youtubei/v1/player?key=test');
  const textOut = await res.text();
  const objOut = JSON.parse(textOut);
  assert.equal(objOut.adPlacements, undefined);
  assert.equal(objOut.adSlots, undefined);
  assert.equal(objOut.videoDetails.videoId, 'abc123');

  // 4. Promise.prototype.then defuses onAbnormalityDetected
  let triggered = false;
  await sandbox.Promise.resolve('test').then(function checkAbnormality() {
    if (typeof onAbnormalityDetected === 'function') {
      triggered = true;
    }
    triggered = true;
  });
  assert.equal(triggered, false);
});

test('youtube-shield skips .ad-showing ads, clicks skip button, and restores user mute/playbackRate', async () => {
  const appendedStyles = [];
  let skipClicked = false;
  let observerCb = null;

  const fakeVideo = {
    muted: false,
    playbackRate: 1,
    duration: 30,
    currentTime: 2,
    paused: false,
  };

  const fakePlayer = {
    classList: {
      set: new Set(['html5-video-player', 'ad-showing']),
      contains(c) {
        return this.set.has(c);
      },
    },
    querySelector(sel) {
      return sel === 'video' ? fakeVideo : null;
    },
  };

  const fakeSkipBtn = {
    click() {
      skipClicked = true;
    },
  };

  const docMock = {
    readyState: 'complete',
    head: {
      appendChild(el) {
        appendedStyles.push(el);
      },
    },
    documentElement: {},
    createElement(tag) {
      return { tagName: tag.toUpperCase(), id: '', textContent: '' };
    },
    getElementById(id) {
      if (id === '67b-yt-style') return appendedStyles.find((s) => s.id === id) || null;
      if (id === 'movie_player') return fakePlayer;
      return null;
    },
    querySelector(sel) {
      if (sel.includes('skip')) return fakeSkipBtn;
      if (sel.includes('video')) return fakeVideo;
      return null;
    },
    querySelectorAll() {
      return [];
    },
    addEventListener() {},
  };

  const { sandbox } = createSandbox('www.youtube.com', { documentMock: docMock });
  sandbox.MutationObserver = class {
    constructor(cb) {
      observerCb = cb;
    }
    observe() {}
  };

  vm.runInNewContext(YT_SHIELD_SRC, sandbox);
  await Promise.resolve();

  // During ad: muted, skipped to end, skip button clicked, style injected
  assert.equal(appendedStyles.length, 1);
  assert.equal(fakeVideo.muted, true);
  assert.equal(fakeVideo.currentTime, 30);
  assert.equal(skipClicked, true);

  // Ad finishes: restore user's original muted=false and playbackRate=1
  fakePlayer.classList.set.delete('ad-showing');
  observerCb();
  await Promise.resolve();
  assert.equal(fakeVideo.muted, false);
  assert.equal(fakeVideo.playbackRate, 1);
});

test('streaming-shield prunes Crunchyroll ad_breaks and defuses onAdVideoStart intervals', () => {
  const { sandbox, timers } = createSandbox('www.crunchyroll.com');
  vm.runInNewContext(STREAMING_SHIELD_SRC, sandbox);

  const raw = JSON.stringify({
    value: { media: { guid: 'ep1', ad_breaks: [{ offset_ms: 0 }] } },
  });
  const parsed = sandbox.JSON.parse(raw);
  assert.equal(parsed.value.media.guid, 'ep1');
  assert.equal(parsed.value.media.ad_breaks, undefined);

  const blockedId = sandbox.setInterval(function poll() {
    return onAdVideoStart();
  }, 500);
  assert.equal(blockedId, 0);
  assert.equal(timers.length, 0);

  const okId = sandbox.setInterval(function heartbeat() {
    return 1;
  }, 500);
  assert.equal(okId, 1);
  assert.equal(timers.length, 1);
});

test('streaming-shield spoofs Spotify ad-logic, VAST XML on blocked fetch, and mutes/restores Twitch ads', async () => {
  // 1. Spotify Web
  const spotEnv = createSandbox('open.spotify.com', {
    fetchImpl: async () => {
      throw new Error('Should not hit network for Spotify ad-logic');
    },
  });
  vm.runInNewContext(STREAMING_SHIELD_SRC, spotEnv.sandbox);
  const spotRes = await spotEnv.sandbox.fetch('https://spclient.wg.spotify.com/ad-logic/v1/slots');
  assert.equal(spotRes.status, 200);
  assert.equal(await spotRes.text(), '{}');

  // 2. Generic streaming VAST fallback on network block
  const plutoEnv = createSandbox('pluto.tv', {
    fetchImpl: async () => Promise.reject(new TypeError('ERR_BLOCKED_BY_CLIENT')),
  });
  vm.runInNewContext(STREAMING_SHIELD_SRC, plutoEnv.sandbox);
  const vastRes = await plutoEnv.sandbox.fetch('https://pubads.g.doubleclick.net/gampad/ads?sz=640x480');
  assert.equal(vastRes.status, 200);
  assert.ok((await vastRes.text()).includes('<VAST'));

  // 3. Twitch SSAI ad mute/unmute
  let adActive = true;
  let obsCb = null;
  const twitchVideo = { muted: false };
  const twitchDoc = {
    readyState: 'complete',
    head: { appendChild() {} },
    documentElement: {},
    createElement: (t) => ({ tagName: t.toUpperCase(), id: '', textContent: '' }),
    getElementById: () => null,
    querySelector(sel) {
      if (sel.includes('video-ad-label')) return adActive ? {} : null;
      if (sel === 'video') return twitchVideo;
      return null;
    },
    querySelectorAll: () => [],
    addEventListener() {},
  };
  const twitchEnv = createSandbox('www.twitch.tv', { documentMock: twitchDoc });
  twitchEnv.sandbox.MutationObserver = class {
    constructor(cb) {
      obsCb = cb;
    }
    observe() {}
  };
  vm.runInNewContext(STREAMING_SHIELD_SRC, twitchEnv.sandbox);
  await Promise.resolve();
  assert.equal(twitchVideo.muted, true);

  adActive = false;
  obsCb();
  await Promise.resolve();
  assert.equal(twitchVideo.muted, false);
});

test('resources/ima3.js emits CONTENT_RESUME_REQUESTED and ALL_ADS_COMPLETED on start()', async () => {
  const { sandbox } = createSandbox('www.crunchyroll.com');
  vm.runInNewContext(IMA3_SURROGATE_SRC, sandbox);

  const ima = sandbox.google.ima;
  const loader = new ima.AdsLoader();
  const fired = [];

  await new Promise((resolve) => {
    loader.addEventListener(ima.AdsManagerLoadedEvent.Type.ADS_MANAGER_LOADED, (ev) => {
      const manager = ev.getAdsManager();
      manager.addEventListener(ima.AdEvent.Type.CONTENT_RESUME_REQUESTED, () =>
        fired.push('resume'),
      );
      manager.addEventListener(ima.AdEvent.Type.ALL_ADS_COMPLETED, () => {
        fired.push('completed');
        resolve();
      });
      manager.init();
      manager.start();
    });
    loader.requestAds(new ima.AdsRequest());
  });

  assert.deepEqual(fired, ['resume', 'completed']);
});
