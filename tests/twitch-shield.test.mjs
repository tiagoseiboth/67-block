import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const EXT_DIR = path.resolve(import.meta.dirname, '..', 'extension');
const TWITCH_SHIELD_SRC = fs.readFileSync(
  path.join(EXT_DIR, 'content', 'twitch-shield.js'),
  'utf8',
);
const APSTAG_SURROGATE_SRC = fs.readFileSync(
  path.join(EXT_DIR, 'resources', 'apstag.js'),
  'utf8',
);

function createStyleObj() {
  const map = new Map();
  return {
    setProperty(k, v) {
      map.set(k, v);
    },
    getPropertyValue(k) {
      return map.get(k) || '';
    },
    removeProperty(k) {
      map.delete(k);
    },
  };
}

function createTwitchEnv({ nativeFetchImpl, workerSources = {}, videos = [], setSrcCalls = [] } = {}) {
  const blobRegistry = new Map();
  const revokedUrls = [];
  const createdWorkers = [];
  let blobSeq = 0;

  class FakeBlob {
    constructor(parts = [], opts = {}) {
      this.parts = parts;
      this.type = opts.type || '';
      this.textContent = parts.map((p) => (typeof p === 'string' ? p : '')).join('');
    }
    async text() {
      return this.textContent;
    }
  }

  class FakeResponse {
    constructor(body, init = {}) {
      this.body = body;
      this.status = init.status ?? 200;
      this.statusText = init.statusText || 'OK';
      this.headers = new Headers(init.headers || {});
      this._bodyText = typeof body === 'string' ? body : '';
    }
    clone() {
      const cloned = new FakeResponse(this.body, {
        status: this.status,
        statusText: this.statusText,
        headers: this.headers,
      });
      cloned.url = this.url;
      return cloned;
    }
    async text() {
      return this._bodyText;
    }
    async json() {
      return JSON.parse(this._bodyText || '{}');
    }
    async blob() {
      return this.body instanceof FakeBlob ? this.body : new FakeBlob([this._bodyText]);
    }
  }

  class FakeXMLHttpRequest {
    open(method, url) {
      this._url = url;
      this.status = 0;
      this.responseText = '';
    }
    overrideMimeType() {}
    send() {
      if (this._url in workerSources) {
        this.status = 200;
        this.responseText = workerSources[this._url];
      } else {
        this.status = 404;
        this.responseText = '';
      }
    }
  }

  class FakeURL extends URL {}
  FakeURL.createObjectURL = (blob) => {
    const id = `blob:https://www.twitch.tv/wrapped-${++blobSeq}`;
    blobRegistry.set(id, blob);
    return id;
  };
  FakeURL.revokeObjectURL = (u) => {
    revokedUrls.push(u);
  };

  class BaseWorker {
    constructor(url) {
      this.scriptUrl = url;
      this._mainListeners = new Map();
      this._workerListeners = new Map();
      this.postedToWorker = [];
      createdWorkers.push(this);

      const blob = blobRegistry.get(url);
      if (blob) {
        const workerSandbox = {
          URL: FakeURL,
          Blob: FakeBlob,
          Response: FakeResponse,
          Headers,
          AbortController,
          Promise,
          Map,
          Set,
          Object,
          Array,
          String,
          Number,
          Boolean,
          Date,
          Math,
          Error,
          TypeError,
          JSON,
          atob: (s) => Buffer.from(s, 'base64').toString('binary'),
          setTimeout,
          clearTimeout,
          fetch: async (input, init) => nativeFetchImpl(input, init),
          addEventListener: (type, fn) => {
            if (!this._workerListeners.has(type)) this._workerListeners.set(type, []);
            this._workerListeners.get(type).push(fn);
          },
          postMessage: (data) => {
            const ev = { data };
            for (const fn of this._mainListeners.get('message') || []) {
              fn(ev);
            }
          },
        };
        workerSandbox.self = workerSandbox;
        workerSandbox.globalThis = workerSandbox;
        this.workerSandbox = workerSandbox;
        vm.runInNewContext(blob.textContent, workerSandbox);
      }
    }
    addEventListener(type, fn) {
      if (!this._mainListeners.has(type)) this._mainListeners.set(type, []);
      this._mainListeners.get(type).push(fn);
    }
    postMessage(data) {
      this.postedToWorker.push(data);
      const ev = { data };
      for (const fn of this._workerListeners.get('message') || []) {
        fn(ev);
      }
    }
  }

  const fakePlayer = {
    isPaused: () => false,
    play() {},
    pause() {},
    getHTMLVideoElement: () => videos[0] || null,
    core: { state: { muted: false, volume: 0.8, quality: { group: 'chunked' } } },
  };
  const fakePlayerState = {
    setSrc(arg) {
      setSrcCalls.push(arg);
    },
    setInitialPlaybackSettings() {},
  };

  let observerCb = null;
  const fakeDoc = {
    readyState: 'complete',
    head: { appendChild() {} },
    documentElement: {},
    createElement: (tag) => ({ tagName: tag.toUpperCase(), id: '', textContent: '' }),
    getElementById(id) {
      if (id === 'root') {
        return {
          isConnected: true,
          _reactRootContainer: {
            _internalRoot: {
              current: {
                child: {
                  props: { mediaPlayerInstance: fakePlayer },
                  sibling: {
                    setSrc: fakePlayerState.setSrc,
                    setInitialPlaybackSettings: fakePlayerState.setInitialPlaybackSettings,
                  },
                },
              },
            },
          },
        };
      }
      return null;
    },
    querySelector: () => null,
    querySelectorAll(sel) {
      if (sel === 'video') return videos;
      return [];
    },
    addEventListener() {},
  };

  const sandbox = {
    URL: FakeURL,
    Blob: FakeBlob,
    Response: FakeResponse,
    Headers,
    Request: class FakeRequest {
      constructor(url, init = {}) {
        this.url = url;
        this.headers = new Headers(init.headers || {});
      }
    },
    XMLHttpRequest: FakeXMLHttpRequest,
    Worker: BaseWorker,
    Promise,
    Map,
    Set,
    WeakSet,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Date,
    Math,
    Error,
    TypeError,
    Symbol,
    Reflect,
    JSON,
    location: {
      href: 'https://www.twitch.tv/streamer',
      origin: 'https://www.twitch.tv',
      hostname: 'www.twitch.tv',
    },
    document: fakeDoc,
    MutationObserver: class {
      constructor(cb) {
        observerCb = cb;
      }
      observe() {}
    },
    localStorage: {
      store: new Map(),
      setItem(k, v) {
        this.store.set(k, v);
      },
      getItem(k) {
        return this.store.get(k) ?? null;
      },
    },
    fetch: (input, init) => nativeFetchImpl(input, init),
    setInterval: () => 1,
    setTimeout,
    clearTimeout,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  vm.runInNewContext(TWITCH_SHIELD_SRC, sandbox);

  return {
    sandbox,
    revokedUrls,
    createdWorkers,
    triggerObserver: () => observerCb && observerCb(),
  };
}

test('twitch-shield main-thread fetch hooks GQL tokens, blocks pbp/CSAI/VOD ads, and preserves non-Twitch workers', async () => {
  const networkCalls = [];
  const { sandbox, revokedUrls, createdWorkers } = createTwitchEnv({
    nativeFetchImpl: async (url, init) => {
      networkCalls.push({ url, init });
      return new Response('{"data":{"streamPlaybackAccessToken":{"signature":"s","value":"v"}}}', {
        status: 200,
      });
    },
    workerSources: {
      'blob:https://www.twitch.tv/native-worker': 'self.__nativeRan = true;',
    },
  });

  // 1. Rewrites playerType on GQL PlaybackAccessToken + blocks picture-by-picture locally
  const initObj = {
    method: 'POST',
    headers: {
      'X-Device-Id': 'dev123',
      'Client-Version': 'v1.2',
      'Client-Session-Id': 'sess456',
      'Client-Integrity': 'integ789',
      Authorization: 'OAuth tok',
    },
    body: JSON.stringify({
      operationName: 'PlaybackAccessToken',
      variables: { login: 'streamer', playerType: 'site' },
    }),
  };
  await sandbox.fetch('https://gql.twitch.tv/gql', initObj);
  assert.equal(JSON.parse(initObj.body).variables.playerType, 'popout');

  const pbpRes = await sandbox.fetch('https://gql.twitch.tv/gql', {
    method: 'POST',
    body: JSON.stringify({
      operationName: 'PlaybackAccessToken',
      variables: { login: 'streamer', playerType: 'picture-by-picture' },
    }),
  });
  assert.equal(pbpRes.status, 200);
  assert.equal(networkCalls.length, 1);

  // 2. Blocks CSAI / VOD ad hosts on fetch
  await assert.rejects(
    () => sandbox.fetch('https://edge.ads.twitch.tv/ads?bp=midroll'),
    /Failed to fetch/,
  );
  await assert.rejects(
    () => sandbox.fetch('https://c.amazon-adsystem.com/aax2/apstag.js'),
    /Failed to fetch/,
  );

  // 3. Non-Twitch workers pass through untouched
  const nonTwitch = new sandbox.Worker('https://cdn.example.com/other-worker.js');
  assert.equal(nonTwitch.scriptUrl, 'https://cdn.example.com/other-worker.js');

  // 4. Twitch worker is wrapped with blob and protected from revokeObjectURL
  const twWorker = new sandbox.Worker('blob:https://www.twitch.tv/native-worker');
  assert.match(twWorker.scriptUrl, /^blob:https:\/\/www\.twitch\.tv\/wrapped-/);
  assert.equal(twWorker.workerSandbox.__nativeRan, true);
  sandbox.URL.revokeObjectURL(twWorker.scriptUrl);
  assert.equal(revokedUrls.includes(twWorker.scriptUrl), false);
  assert.equal(createdWorkers.length, 2);
});

test('twitch-shield worker blocks both pre-roll and mid-roll SSAI ads, strips fallback segments, serves BLANK_MP4, and reloads on exit', async () => {
  const tokenRequests = [];
  const setSrcCalls = [];

  const MASTER_PLAYLIST = [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080,FRAME-RATE=60.000,CODECS="avc1.64002A,mp4a.40.2"',
    'https://video-weaver.sao01.hls.ttvnw.net/v1/playlist/main1080.m3u8',
  ].join('\n');

  const BACKUP_PS4_MASTER = [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080,FRAME-RATE=60.000,CODECS="avc1.64002A,mp4a.40.2"',
    'https://video-weaver.sao01.hls.ttvnw.net/v1/playlist/ps4_1080.m3u8',
  ].join('\n');

  const BACKUP_SITE_MASTER = [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080,FRAME-RATE=60.000,CODECS="avc1.64002A,mp4a.40.2"',
    'https://video-weaver.sao01.hls.ttvnw.net/v1/playlist/site_1080.m3u8',
  ].join('\n');

  let mainPollCount = 0;
  let midrollBackupHasAds = false;

  const env = createTwitchEnv({
    setSrcCalls,
    workerSources: {
      'blob:https://www.twitch.tv/hls-worker': '/* twitch player worker */',
    },
    nativeFetchImpl: async (input, init) => {
      const url = typeof input === 'string' ? input : input?.url || '';

      if (url === 'https://gql.twitch.tv/gql') {
        const parsed = JSON.parse(init.body);
        tokenRequests.push({
          playerType: parsed.variables.playerType,
          platform: parsed.variables.platform,
        });
        const sigName = `${parsed.variables.playerType}-${parsed.variables.platform}`;
        return new Response(
          JSON.stringify({
            data: { streamPlaybackAccessToken: { signature: sigName, value: sigName } },
          }),
          { status: 200 },
        );
      }

      if (url.startsWith('https://usher.ttvnw.net/api/channel/hls/streamer.m3u8')) {
        const u = new URL(url);
        const sig = u.searchParams.get('sig');
        if (sig === 'site-ps4') return new Response(BACKUP_PS4_MASTER, { status: 200 });
        if (sig === 'site-web') return new Response(BACKUP_SITE_MASTER, { status: 200 });
        return new Response(MASTER_PLAYLIST, { status: 200 });
      }

      if (url === 'https://video-weaver.sao01.hls.ttvnw.net/v1/playlist/main1080.m3u8') {
        mainPollCount++;
        if (mainPollCount === 1) {
          // Pre-roll SSAI ad
          return new Response(
            [
              '#EXTM3U',
              '#EXT-X-DATERANGE:ID="ad-1",CLASS="twitch-stitched-ad",X-TV-TWITCH-AD-URL="https://ad.doubleclick.net/beacon"',
              '#EXTINF:2.000,Amazon|Pre-roll',
              'https://cdn-ads.ttvnw.net/preroll1.ts',
            ].join('\n'),
            { status: 200 },
          );
        }
        if (mainPollCount === 2) {
          // Clean live playback with twitch-maf-ad slot marker
          return new Response(
            [
              '#EXTM3U',
              '#EXT-X-DATERANGE:ID="slot-1",CLASS="twitch-maf-ad"',
              '#EXTINF:2.000,live',
              'https://cdn-live.ttvnw.net/live1.ts',
            ].join('\n'),
            { status: 200 },
          );
        }
        // Mid-roll SSAI ad
        return new Response(
          [
            '#EXTM3U',
            '#EXT-X-DATERANGE:ID="mid-1",CLASS="twitch-stitched-ad",X-TV-TWITCH-AD-POD-TYPE="MIDROLL",X-TV-TWITCH-AD-ADVERIFICATIONS="secret"',
            '#EXTINF:2.000,Amazon|Mid-roll',
            'https://cdn-ads.ttvnw.net/adsquared/midroll_ad.ts',
            '#EXTINF:2.000,live',
            'https://cdn-live.ttvnw.net/live2.ts',
          ].join('\n'),
          { status: 200 },
        );
      }

      if (url === 'https://video-weaver.sao01.hls.ttvnw.net/v1/playlist/ps4_1080.m3u8') {
        return new Response(
          '#EXTM3U\n#EXTINF:2.000,live\nhttps://cdn-ps4.ttvnw.net/clean_preroll_live.ts',
          { status: 200 },
        );
      }

      if (url === 'https://video-weaver.sao01.hls.ttvnw.net/v1/playlist/site_1080.m3u8') {
        if (midrollBackupHasAds) {
          return new Response(
            '#EXTM3U\n#EXT-X-DATERANGE:ID="m",CLASS="twitch-stitched-ad"\n#EXTINF:2.0,ad\nhttps://cdn-ads.ttvnw.net/adsquared/m1.ts',
            { status: 200 },
          );
        }
        return new Response(
          '#EXTM3U\n#EXTINF:2.000,live\nhttps://cdn-site.ttvnw.net/clean_midroll_live.ts',
          { status: 200 },
        );
      }

      return new Response('', { status: 200 });
    },
  });

  // Prime headers from main thread GQL fetch
  await env.sandbox.fetch('https://gql.twitch.tv/gql', {
    method: 'POST',
    headers: { 'X-Device-Id': 'dev99', Authorization: 'OAuth usertok' },
    body: JSON.stringify({
      operationName: 'PlaybackAccessToken',
      variables: { login: 'streamer', playerType: 'site' },
    }),
  });
  tokenRequests.length = 0;

  const twWorker = new env.sandbox.Worker('blob:https://www.twitch.tv/hls-worker');
  const wFetch = twWorker.workerSandbox.fetch;

  // Step 1: Load master playlist
  const masterRes = await wFetch(
    'https://usher.ttvnw.net/api/channel/hls/streamer.m3u8?sig=main&token=main&parent_domains=twitch.tv',
  );
  assert.equal(masterRes.status, 200);

  // Step 2: Poll #1 -> Pre-roll triggers site-PS4 clean swap!
  const prerollRes = await wFetch(
    'https://video-weaver.sao01.hls.ttvnw.net/v1/playlist/main1080.m3u8',
  );
  const prerollText = await prerollRes.text();
  assert.ok(prerollText.includes('clean_preroll_live.ts'));
  assert.ok(!prerollText.includes('twitch-stitched-ad'));
  assert.deepEqual(tokenRequests[0], { playerType: 'site', platform: 'ps4' });

  // Step 3: Poll #2 -> Clean live stream removes twitch-maf-ad and reloads player to exit ad state
  const cleanRes = await wFetch(
    'https://video-weaver.sao01.hls.ttvnw.net/v1/playlist/main1080.m3u8',
  );
  const cleanText = await cleanRes.text();
  assert.ok(!cleanText.includes('twitch-maf-ad'));
  assert.ok(cleanText.includes('live1.ts'));
  assert.equal(setSrcCalls.length, 1);

  // Step 4: Poll #3 -> Mid-roll skips site-PS4 and swaps via site-web clean backup!
  tokenRequests.length = 0;
  const midrollRes = await wFetch(
    'https://video-weaver.sao01.hls.ttvnw.net/v1/playlist/main1080.m3u8',
  );
  const midrollText = await midrollRes.text();
  assert.ok(midrollText.includes('clean_midroll_live.ts'));
  assert.equal(
    tokenRequests.some((t) => t.platform === 'ps4'),
    false,
    'Mid-roll should skip preroll-only site-PS4',
  );

  // Step 5: Direct fetch of /adsquared/ segment returns BLANK_MP4 without hitting network
  const segRes = await wFetch('https://cdn-ads.ttvnw.net/adsquared/midroll_ad.ts');
  assert.equal(segRes.status, 200);
  assert.equal(segRes.headers.get('Content-Type'), 'video/mp4');
});

test('twitch-shield hides separate Amazon ad <video> elements and restores them when recycled; apstag surrogate works', async () => {
  const primaryVideo = {
    currentSrc: 'blob:https://www.twitch.tv/main',
    paused: false,
    muted: false,
    style: createStyleObj(),
    dataset: {},
    getAttribute: () => null,
  };
  let separatePaused = false;
  const separateAdVideo = {
    currentSrc: 'https://m.media-amazon.com/images/I/ad-video.mp4',
    paused: false,
    muted: false,
    style: createStyleObj(),
    dataset: {},
    pause() {
      separatePaused = true;
      this.paused = true;
    },
    getAttribute: (k) => (k === 'aria-label' ? 'Advertisement' : null),
  };

  const env = createTwitchEnv({
    nativeFetchImpl: async () => new Response('{}', { status: 200 }),
    videos: [primaryVideo, separateAdVideo],
  });

  await Promise.resolve();
  assert.equal(separateAdVideo.style.getPropertyValue('display'), 'none');
  assert.equal(separateAdVideo.muted, true);
  assert.equal(separatePaused, true);
  assert.equal(separateAdVideo.dataset.t67AdHidden, '1');

  // Simulate Twitch recycling that <video> element for real stream content
  separateAdVideo.currentSrc = 'blob:https://www.twitch.tv/recycled-stream';
  separateAdVideo.getAttribute = () => null;
  env.triggerObserver();
  await Promise.resolve();

  assert.equal(separateAdVideo.style.getPropertyValue('display'), '');
  assert.equal(separateAdVideo.muted, false);
  assert.equal(separateAdVideo.dataset.t67AdHidden, undefined);

  // Validate apstag.js surrogate
  const apstagSandbox = { window: {}, Array };
  apstagSandbox.window = apstagSandbox;
  vm.runInNewContext(APSTAG_SURROGATE_SRC, apstagSandbox);
  let bidsOut = null;
  apstagSandbox.apstag.init({ pubID: '1' });
  apstagSandbox.apstag.fetchBids({ slots: [] }, (bids) => {
    bidsOut = bids;
  });
  assert.deepEqual([...bidsOut], []);
  assert.deepEqual([...apstagSandbox.apstag.targetingKeys()], []);
});
