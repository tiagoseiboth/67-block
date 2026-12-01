import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const CONTENT_DIR = path.resolve(import.meta.dirname, '..', 'extension', 'content');
const POPUNDER_SRC = fs.readFileSync(path.join(CONTENT_DIR, 'popunder-guard.js'), 'utf8');
const ANTI_ADBLOCK_SRC = fs.readFileSync(path.join(CONTENT_DIR, 'anti-adblock.js'), 'utf8');

function createBrowserSandbox(origin = 'https://news.example.com') {
  const listeners = new Map();
  const dispatched = [];
  const nativeOpens = [];
  const scheduledTimers = [];

  class FakeCustomEvent {
    constructor(type, opts = {}) {
      this.type = type;
      this.detail = opts.detail;
    }
  }

  const sandbox = {
    URL,
    Promise,
    Date,
    Symbol,
    Object,
    Function,
    Reflect,
    Number,
    CustomEvent: FakeCustomEvent,
    location: {
      href: `${origin}/article`,
      origin,
    },
    innerWidth: 1280,
    innerHeight: 720,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(ev) {
      dispatched.push(ev);
      for (const fn of listeners.get(ev.type) || []) {
        fn(ev);
      }
      return true;
    },
    open(url) {
      nativeOpens.push(url);
      return { real: true, url };
    },
    setTimeout(fn, delay) {
      scheduledTimers.push({ type: 'timeout', fn, delay });
      return scheduledTimers.length;
    },
    setInterval(fn, delay) {
      scheduledTimers.push({ type: 'interval', fn, delay });
      return scheduledTimers.length;
    },
  };

  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  return {
    sandbox,
    dispatched,
    nativeOpens,
    scheduledTimers,
    emit(type, eventObj) {
      for (const fn of listeners.get(type) || []) {
        fn({ type, isTrusted: true, ...eventObj });
      }
    },
  };
}

test('popunder-guard blocks ungestured popups and known pop-under domains, returning stealth fake window', () => {
  const env = createBrowserSandbox();
  vm.runInNewContext(POPUNDER_SRC, env.sandbox);

  // 1. Ungestured popup -> blocked
  const fake1 = env.sandbox.open('https://random-ad.example.net/offer');
  assert.equal(env.nativeOpens.length, 0);
  assert.equal(fake1.closed, false);
  assert.equal(env.dispatched.filter((e) => e.detail === 'popunder').length, 1);

  // 2. Click on a button targeting a known pop-under domain -> still blocked!
  env.emit('click', {
    target: { nodeType: 1, tagName: 'BUTTON', getAttribute: () => null, parentElement: null },
  });
  const fake2 = env.sandbox.open('https://cdn.popads.net/pop');
  assert.equal(env.nativeOpens.length, 0);
  assert.equal(typeof fake2.close, 'function');
  assert.equal(env.dispatched.filter((e) => e.detail === 'popunder').length, 2);
});

test('popunder-guard preserves legitimate same-origin and OAuth popups after real user click', () => {
  const env = createBrowserSandbox('https://myapp.example.com');
  vm.runInNewContext(POPUNDER_SRC, env.sandbox);

  env.emit('click', {
    target: { nodeType: 1, tagName: 'BUTTON', getAttribute: () => null, parentElement: null },
  });

  const oauthWin = env.sandbox.open('https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(oauthWin.real, true);
  assert.equal(env.nativeOpens.length, 1);

  const sameOriginWin = env.sandbox.open('https://myapp.example.com/print');
  assert.equal(sameOriginWin.real, true);
  assert.equal(env.nativeOpens.length, 2);
});

test('anti-adblock sets benign stubs, neutralizes fuckAdBlock, and selectively defuses anti-adblock timers', async () => {
  const env = createBrowserSandbox();
  vm.runInNewContext(ANTI_ADBLOCK_SRC, env.sandbox);

  assert.equal(env.sandbox.canRunAds, true);
  assert.equal(env.sandbox.isAdBlockActive, false);
  assert.equal(env.sandbox.adsbygoogle.loaded, true);

  let detectedCalled = false;
  let notDetectedCalled = false;
  env.sandbox.fuckAdBlock.onDetected(() => {
    detectedCalled = true;
  });
  env.sandbox.fuckAdBlock.onNotDetected(() => {
    notDetectedCalled = true;
  });

  await Promise.resolve();
  assert.equal(detectedCalled, false);
  assert.equal(notDetectedCalled, true);

  // Anti-adblock timer -> defused (returns 0, not scheduled)
  const blockedTimerId = env.sandbox.setTimeout(function checkSite() {
    if (!window.canRunAds) return 'blocked';
  }, 500);
  assert.equal(blockedTimerId, 0);
  assert.equal(env.scheduledTimers.length, 0);

  // Normal timer -> allowed and scheduled
  const normalTimerId = env.sandbox.setTimeout(function updateClock() {
    return 42;
  }, 500);
  assert.equal(normalTimerId, 1);
  assert.equal(env.scheduledTimers.length, 1);
});
