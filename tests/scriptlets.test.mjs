import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const EXT_DIR = path.resolve(import.meta.dirname, '..', 'extension');
const POPUNDER_SRC = fs.readFileSync(path.join(EXT_DIR, 'content', 'popunder-guard.js'), 'utf8');
const ANTI_ADBLOCK_SRC = fs.readFileSync(path.join(EXT_DIR, 'content', 'anti-adblock.js'), 'utf8');
const GPT_SURROGATE_SRC = fs.readFileSync(path.join(EXT_DIR, 'resources', 'gpt.js'), 'utf8');

function createStyleObj(initial = {}) {
  const map = new Map(Object.entries(initial));
  const toCamel = (s) => s.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
  const obj = {
    setProperty(k, v) {
      map.set(k, v);
      obj[k] = v;
      obj[toCamel(k)] = v;
    },
    getPropertyValue(k) {
      return map.get(k) || '';
    },
  };
  for (const [k, v] of Object.entries(initial)) {
    obj[k] = v;
    obj[toCamel(k)] = v;
  }
  return obj;
}

function createFakeElement(tagName, { text = '', style = {}, attrs = {}, parent = null } = {}) {
  const el = {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    textContent: text,
    isConnected: true,
    children: [],
    parentElement: parent,
    style: createStyleObj(style),
    getAttribute(k) {
      return attrs[k] ?? null;
    },
    setAttribute(k, v) {
      attrs[k] = String(v);
    },
    remove() {
      this.isConnected = false;
    },
    querySelectorAll() {
      return [];
    },
    dispatchEvent() {
      return true;
    },
  };
  return el;
}

function createBrowserSandbox(origin = 'https://news.example.com', { fetchRejects = false } = {}) {
  const captureListeners = new Map();
  const bubbleListeners = new Map();
  const dispatched = [];
  const nativeOpens = [];
  const scheduledTimers = [];
  const hostname = new URL(origin).hostname;

  class FakeCustomEvent {
    constructor(type, opts = {}) {
      this.type = type;
      this.detail = opts.detail;
    }
  }

  class FakeEvent {
    constructor(type) {
      this.type = type;
    }
  }

  class FakeEventTarget {}
  const nativeDispatches = [];
  FakeEventTarget.prototype.dispatchEvent = function dispatchEvent(ev) {
    nativeDispatches.push({ target: this, ev });
    return true;
  };

  const nativeClicks = [];
  class FakeHTMLElement extends FakeEventTarget {}
  FakeHTMLElement.prototype.click = function click() {
    nativeClicks.push(this.href || '');
  };
  class FakeHTMLAnchorElement extends FakeHTMLElement {}

  class FakeWindow {}
  FakeWindow.prototype.open = function open(url) {
    nativeOpens.push(url);
    return { real: true, url };
  };

  const sandbox = {
    URL,
    Promise,
    Date,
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
    CustomEvent: FakeCustomEvent,
    Event: FakeEvent,
    EventTarget: FakeEventTarget,
    HTMLElement: FakeHTMLElement,
    HTMLAnchorElement: FakeHTMLAnchorElement,
    Window: FakeWindow,
    location: {
      href: `${origin}/article`,
      origin,
      hostname,
    },
    innerWidth: 1280,
    innerHeight: 720,
    addEventListener(type, fn, useCapture = false) {
      const store = useCapture ? captureListeners : bubbleListeners;
      if (!store.has(type)) store.set(type, []);
      store.get(type).push(fn);
    },
    dispatchEvent(ev) {
      dispatched.push(ev);
      for (const fn of captureListeners.get(ev.type) || []) fn(ev);
      for (const fn of bubbleListeners.get(ev.type) || []) fn(ev);
      return !ev.defaultPrevented;
    },
    open(url) {
      nativeOpens.push(url);
      return { real: true, url };
    },
    fetch(input) {
      if (fetchRejects) {
        return Promise.reject(new TypeError('Failed to fetch'));
      }
      const url = typeof input === 'string' ? input : input?.url || '';
      return Promise.resolve({ ok: true, status: 200, url });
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
    nativeClicks,
    nativeDispatches,
    scheduledTimers,
    emit(type, eventObj, onTargetMutate) {
      const ev = {
        type,
        isTrusted: true,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        stopImmediatePropagation() {},
        ...eventObj,
      };
      for (const fn of captureListeners.get(type) || []) {
        fn(ev);
      }
      if (typeof onTargetMutate === 'function') {
        onTargetMutate(ev);
      }
      for (const fn of bubbleListeners.get(type) || []) {
        fn(ev);
      }
      return ev;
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

test('popunder-guard blocks fuckingfast.co /?tag= and unrelated cross-origin ad popup on button click', () => {
  const env = createBrowserSandbox('https://fuckingfast.co');
  env.sandbox.__67B_POPUP_RULES__ = {
    allowHosts: ['accounts.google.com'],
    allowSubstrings: [],
    domainRules: { 'fuckingfast.co': ['/?tag='] },
    globalHosts: [],
    globalThirdPartyHosts: [],
    globalSubstrings: [],
    globalThirdPartySubstrings: [],
  };

  vm.runInNewContext(POPUNDER_SRC, env.sandbox);
  assert.equal(env.sandbox.__67B_POPUP_RULES__, undefined);

  // User clicks DOWNLOAD button
  env.emit('click', {
    target: { nodeType: 1, tagName: 'BUTTON', getAttribute: () => null, parentElement: null },
  });

  // Same-origin /?tag= ad redirect -> blocked!
  const adWin1 = env.sandbox.open('https://fuckingfast.co/?tag=99182');
  assert.equal(env.nativeOpens.length, 0);
  assert.equal(adWin1.closed, false);

  // Unknown third-party ad domain triggered by <button> -> blocked!
  const adWin2 = env.sandbox.open('https://unknown-ad-redirect.xyz/go');
  assert.equal(env.nativeOpens.length, 0);
  assert.equal(adWin2.closed, false);

  // Same-origin actual download page -> allowed!
  const dlWin = env.sandbox.open('https://fuckingfast.co/dl/Phantom_Blade_Zero.part31.rar');
  assert.equal(dlWin.real, true);
  assert.equal(env.nativeOpens.length, 1);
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

test('anti-adblock sets benign stubs, spoofs fetch probes, neutralizes fuckAdBlock, and defuses anti-adblock timers', async () => {
  const env = createBrowserSandbox('https://subsbr.net', { fetchRejects: true });
  vm.runInNewContext(ANTI_ADBLOCK_SRC, env.sandbox);

  assert.equal(env.sandbox.canRunAds, true);
  assert.equal(env.sandbox.isAdBlockActive, false);
  assert.equal(env.sandbox.ai_adb, false);
  assert.equal(env.sandbox.adsbygoogle.loaded, true);
  assert.equal(env.sandbox.googletag.apiReady, true);
  assert.equal(env.sandbox.googletag.pubadsReady, true);

  // Ad probe fetch rejection -> spoofed 200 OK
  const res = await env.sandbox.fetch('https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js');
  assert.equal(res.status, 200);
  assert.equal(res.ok, true);

  // Normal API fetch rejection -> still rejects
  await assert.rejects(() => env.sandbox.fetch('https://subsbr.net/wp-json/app/v1/profile'));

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

test('resources/gpt.js drains queued cmd, exposes OutOfPageFormat, and emits slotRenderEnded on display', () => {
  const env = createBrowserSandbox('https://subsbr.net');
  let renderedEvent = null;
  env.sandbox.googletag = { cmd: [] };
  env.sandbox.googletag.cmd.push(() => {
    const pubads = env.sandbox.googletag.pubads();
    pubads.addEventListener('slotRenderEnded', (ev) => {
      renderedEvent = ev;
    });
    const slot = env.sandbox.googletag.defineOutOfPageSlot(
      '/123/interstitial',
      env.sandbox.googletag.enums.OutOfPageFormat.INTERSTITIAL,
    );
    slot.addService(pubads);
    env.sandbox.googletag.enableServices();
    env.sandbox.googletag.display(slot);
  });

  vm.runInNewContext(GPT_SURROGATE_SRC, env.sandbox);
  assert.equal(env.sandbox.googletag.apiReady, true);
  assert.equal(env.sandbox.googletag.pubadsReady, true);
  assert.ok(renderedEvent);
  assert.equal(renderedEvent.isEmpty, false);
});

test('anti-adblock neutralizes fixed PT-BR anti-adblock modal and restores blur/scroll while sparing normal articles', async () => {
  const env = createBrowserSandbox('https://subsbr.net');
  const htmlEl = createFakeElement('html', { style: { overflow: 'hidden' } });
  const appWrapper = createFakeElement('div', { style: { filter: 'blur(8px)', pointerEvents: 'none' } });
  const fixedWall = createFakeElement('div', {
    text: 'Bloqueador de anúncios detectado. Identificamos sinais de que os anúncios necessários para continuar estão sendo bloqueados.',
    style: { position: 'fixed', zIndex: '999999' },
    attrs: { role: 'dialog' },
  });
  const normalArticle = createFakeElement('article', {
    text: 'Bloqueador de anúncios detectado é uma mensagem comum em blogs modernos.',
    style: { position: 'static' },
  });

  const bodyEl = createFakeElement('body', { style: { overflow: 'hidden' } });
  bodyEl.children = [appWrapper, fixedWall, normalArticle];
  bodyEl.querySelectorAll = () => [fixedWall, normalArticle];
  fixedWall.parentElement = bodyEl;
  normalArticle.parentElement = bodyEl;

  env.sandbox.document = {
    readyState: 'complete',
    documentElement: htmlEl,
    body: bodyEl,
    addEventListener() {},
  };
  env.sandbox.getComputedStyle = (el) => el.style;

  vm.runInNewContext(ANTI_ADBLOCK_SRC, env.sandbox);
  await Promise.resolve();

  // Fixed anti-adblock modal removed & scroll/blur restored
  assert.equal(fixedWall.isConnected, false);
  assert.equal(bodyEl.style.overflow, 'auto');
  assert.equal(htmlEl.style.overflow, 'auto');
  assert.equal(appWrapper.style.filter, 'none');
  assert.equal(appWrapper.style.pointerEvents, 'auto');

  // Normal non-fixed article untouched
  assert.equal(normalArticle.isConnected, true);
});

test('popunder-guard blocks relative ?tag=, Window.prototype.open, iframe.contentWindow.open, detached dispatchEvent, and mutated anchors before opening', () => {
  const env = createBrowserSandbox('https://fuckingfast.co');
  env.sandbox.__67B_POPUP_RULES__ = {
    allowHosts: ['accounts.google.com'],
    allowSubstrings: [],
    domainRules: { 'fuckingfast.co': ['/?tag=', '*3p*'] },
    globalHosts: [],
    globalThirdPartyHosts: [],
    globalSubstrings: [],
    globalThirdPartySubstrings: [],
  };

  const fakeChildWin = {
    open(url) {
      env.nativeOpens.push(`iframe:${url}`);
      return { real: true };
    },
  };
  class FakeHTMLIFrameElement {}
  Object.defineProperty(FakeHTMLIFrameElement.prototype, 'contentWindow', {
    configurable: true,
    get() {
      return fakeChildWin;
    },
  });
  env.sandbox.HTMLIFrameElement = FakeHTMLIFrameElement;

  vm.runInNewContext(POPUNDER_SRC, env.sandbox);

  // User clicks DOWNLOAD button
  env.emit('click', {
    target: { nodeType: 1, tagName: 'BUTTON', getAttribute: () => null, parentElement: null },
  });

  // 1. Relative '?tag=555' on fuckingfast.co -> blocked BEFORE open
  const relWin = env.sandbox.open('?tag=555');
  assert.equal(relWin.closed, false);
  assert.equal(env.nativeOpens.length, 0);

  // 2. Window.prototype.open.call(window, 'https://fuckingfast.co/?tag=555') -> blocked
  const protoWin = env.sandbox.Window.prototype.open.call(env.sandbox, 'https://fuckingfast.co/?tag=555');
  assert.equal(protoWin.closed, false);
  assert.equal(env.nativeOpens.length, 0);

  // 3. iframe.contentWindow.open('https://ad-network.xyz/pop') -> blocked
  const iframe = new env.sandbox.HTMLIFrameElement();
  const childWin = iframe.contentWindow.open('https://ad-network.xyz/pop');
  assert.equal(childWin.closed, false);
  assert.equal(env.nativeOpens.length, 0);

  // 4. Detached <a target="_blank" href="https://ad-network.xyz/pop">.dispatchEvent(click) -> blocked
  const detachedAnchor = new env.sandbox.EventTarget();
  detachedAnchor.tagName = 'A';
  detachedAnchor.target = '_blank';
  detachedAnchor.href = 'https://ad-network.xyz/pop';
  detachedAnchor.isConnected = false;
  const dispatchOk = detachedAnchor.dispatchEvent({ type: 'click' });
  assert.equal(dispatchOk, false);
  assert.equal(env.nativeDispatches.length, 0);

  // 5. Anchor mutated from '#' to cross-site ad URL during click -> bubble-phase calls preventDefault()
  const mutatedAnchor = {
    nodeType: 1,
    tagName: 'A',
    target: '',
    href: 'https://fuckingfast.co/#',
    isConnected: true,
    getAttribute: () => null,
    parentElement: null,
  };
  const clickEv = env.emit(
    'click',
    { target: mutatedAnchor },
    () => {
      mutatedAnchor.target = '_blank';
      mutatedAnchor.href = 'https://ad-network.xyz/pop';
    },
  );
  assert.equal(clickEv.defaultPrevented, true);
});

test('popunder-guard allows unmutated external link click (e.g. topanimes.net from google.com) and anti-adblock spoofs fetch(Request)', async () => {
  // 1. Clicking a genuine <a target="_blank" href="https://topanimes.net/"> from google.com
  const googleEnv = createBrowserSandbox('https://www.google.com');
  vm.runInNewContext(POPUNDER_SRC, googleEnv.sandbox);

  const realLink = {
    nodeType: 1,
    tagName: 'A',
    target: '_blank',
    href: 'https://topanimes.net/',
    isConnected: true,
    getAttribute: () => null,
    parentElement: null,
  };
  const ev = googleEnv.emit('click', { target: realLink });
  assert.equal(ev.defaultPrevented, false);

  // 2. topanimes.net exact anti-adblock probe: fetch(new Request('https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js'))
  const animeEnv = createBrowserSandbox('https://topanimes.net', { fetchRejects: true });
  vm.runInNewContext(ANTI_ADBLOCK_SRC, animeEnv.sandbox);
  const reqObj = { url: 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js' };
  const res = await animeEnv.sandbox.fetch(reqObj);
  assert.equal(res.status, 200);
  assert.equal(res.ok, true);
});

test('popunder-guard blocks fuckingfast.co bundle.js invisible programmatic anchor, HTMLElement.click, named targets, and contentDocument.defaultView while preserving file downloads', () => {
  const env = createBrowserSandbox('https://fuckingfast.co');

  const fakeDocChildWin = {
    open(url) {
      env.nativeOpens.push(`doc:${url}`);
      return { real: true };
    },
  };
  class FakeHTMLIFrameElement {}
  Object.defineProperty(FakeHTMLIFrameElement.prototype, 'contentDocument', {
    configurable: true,
    get() {
      return { defaultView: fakeDocChildWin };
    },
  });
  env.sandbox.HTMLIFrameElement = FakeHTMLIFrameElement;

  vm.runInNewContext(POPUNDER_SRC, env.sandbox);

  function makeAnchor({ href, target = '_blank', textContent = '', isConnected = true, download = '' }) {
    const a = new env.sandbox.HTMLAnchorElement();
    a.tagName = 'A';
    a.href = href;
    a.target = target;
    a.textContent = textContent;
    a.children = [];
    a.isConnected = isConnected;
    a.download = download;
    a.hasAttribute = (k) => (k === 'download' ? Boolean(download) : false);
    return a;
  }

  // 1. Exact bundle.js pattern: same-site redirect URL via invisible attached <a target="_blank">.click()
  const sameSiteAdAnchor = makeAnchor({ href: 'https://fuckingfast.co/r/abc123', target: '_blank' });
  sameSiteAdAnchor.click();
  assert.equal(env.nativeClicks.length, 0);

  // 2. Cross-site ad URL (extract-*.click/?7fc853a=...&data=...)
  const crossSiteAdAnchor = makeAnchor({
    href: 'https://extract-cmrzl91mg9ovp.click/?7fc853a=ddc94b8f&data=eyJpZCI6MX0',
    target: '_blank',
  });
  crossSiteAdAnchor.click();
  assert.equal(env.nativeClicks.length, 0);

  // 3. Direct HTMLElement.prototype.click.call(n) bypass
  env.sandbox.HTMLElement.prototype.click.call(sameSiteAdAnchor);
  assert.equal(env.nativeClicks.length, 0);

  // 4. Named targets (_new, ad_tab)
  const namedTargetAnchor = makeAnchor({ href: 'https://fuckingfast.co/go', target: 'ad_tab' });
  namedTargetAnchor.click();
  const newTargetAnchor = makeAnchor({ href: 'https://fuckingfast.co/go', target: '_new' });
  newTargetAnchor.click();
  assert.equal(env.nativeClicks.length, 0);

  // 5. Overwriting HTMLElement.prototype.click or window.open after guard init is ignored (locked)
  try {
    env.sandbox.HTMLElement.prototype.click = () => env.nativeClicks.push('hijacked');
  } catch {
    // Strict mode throws on non-writable property
  }
  try {
    env.sandbox.open = () => env.nativeOpens.push('hijacked');
  } catch {
    // Strict mode throws on non-writable property
  }
  sameSiteAdAnchor.click();
  const blockedOpen = env.sandbox.open('https://ad-after-lock.xyz/');
  assert.equal(env.nativeClicks.length, 0);
  assert.equal(env.nativeOpens.length, 0);
  assert.equal(blockedOpen.closed, false);

  // 6. iframe.contentDocument.defaultView.open('https://ad.xyz/pop') -> blocked
  const iframe = new env.sandbox.HTMLIFrameElement();
  const childWin = iframe.contentDocument.defaultView.open('https://ad.xyz/pop');
  assert.equal(childWin.closed, false);
  assert.equal(env.nativeOpens.length, 0);

  // 7. Legitimate programmatic blob: download -> ALLOWED
  const blobDownload = makeAnchor({
    href: 'blob:https://fuckingfast.co/uuid-1234',
    target: '_blank',
    download: 'report.pdf',
  });
  blobDownload.click();
  assert.equal(env.nativeClicks.length, 1);

  // 8. Legitimate programmatic /dl/*.rar download -> ALLOWED
  const fileDownload = makeAnchor({
    href: 'https://fuckingfast.co/dl/Phantom_Blade_Zero.part38.rar',
    target: '_blank',
  });
  fileDownload.click();
  assert.equal(env.nativeClicks.length, 2);
});
