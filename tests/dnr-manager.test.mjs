import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDynamicRules,
  buildWhitelistRules,
  computeStaticRulesetDiff,
  isDomainWhitelisted,
  syncDnrState,
} from '../extension/background/dnr-manager.js';
import { PRIORITIES } from '../extension/background/rule-parser.js';
import {
  YOUTUBE_SCRIPTLET_ID,
  STREAMING_SCRIPTLET_ID,
  TWITCH_SCRIPTLET_ID,
  buildExcludeMatches,
  syncScriptlets,
} from '../extension/background/scriptlet-manager.js';

test('whitelist rules outrank all static and custom rules', () => {
  const rules = buildWhitelistRules(['https://www.Example.com/test', 'example.com']);
  assert.equal(rules.length, 1);
  assert.equal(rules[0].action.type, 'allowAllRequests');
  assert.equal(rules[0].priority, PRIORITIES.WHITELIST);
  assert.ok(rules[0].priority > PRIORITIES.CUSTOM_ALLOW);
  assert.ok(PRIORITIES.CUSTOM_ALLOW > PRIORITIES.CUSTOM_BLOCK);
  assert.ok(PRIORITIES.CUSTOM_BLOCK > 2000000); // Above AdGuard $important static priority
});

test('isDomainWhitelisted matches apex and subdomains', () => {
  assert.equal(isDomainWhitelisted('sub.example.com', ['example.com']), true);
  assert.equal(isDomainWhitelisted('example.com', ['example.com']), true);
  assert.equal(isDomainWhitelisted('notexample.com', ['example.com']), false);
});

test('paused global state disables all static rulesets and clears dynamic rules', () => {
  const state = {
    enabled: false,
    rulesets: { ads: true, privacy: true, popups: true, streaming: true },
    whitelist: ['example.com'],
    customRulesText: '||ads.test.com^',
  };

  const diff = computeStaticRulesetDiff(state);
  assert.deepEqual(diff.enableRulesetIds, []);
  assert.deepEqual(diff.disableRulesetIds, ['ads', 'privacy', 'popups', 'streaming', 'surrogates']);

  const dyn = buildDynamicRules(state);
  assert.equal(dyn.rules.length, 0);
});

test('surrogates ruleset follows scriptletsEnabled toggle', () => {
  const withScriptlets = computeStaticRulesetDiff({
    enabled: true,
    scriptletsEnabled: true,
    rulesets: { ads: true, privacy: true, popups: true, streaming: true },
  });
  assert.deepEqual(withScriptlets.enableRulesetIds, ['ads', 'privacy', 'popups', 'streaming', 'surrogates']);

  const withoutScriptlets = computeStaticRulesetDiff({
    enabled: true,
    scriptletsEnabled: false,
    rulesets: { ads: true, privacy: true, popups: true, streaming: true },
  });
  assert.deepEqual(withoutScriptlets.enableRulesetIds, ['ads', 'privacy', 'popups', 'streaming']);
  assert.deepEqual(withoutScriptlets.disableRulesetIds, ['surrogates']);
});

test('syncDnrState and syncScriptlets interact cleanly with Chrome APIs', async () => {
  const calls = { enabled: null, dynamic: null, badge: null, registered: [] };
  const fakeChrome = {
    declarativeNetRequest: {
      async updateEnabledRulesets(opts) {
        calls.enabled = opts;
      },
      async getDynamicRules() {
        return [{ id: 999 }];
      },
      async updateDynamicRules(opts) {
        calls.dynamic = opts;
      },
      async setExtensionActionOptions(opts) {
        calls.badge = opts;
      },
    },
    scripting: {
      async getRegisteredContentScripts() {
        return [];
      },
      async unregisterContentScripts() {},
      async registerContentScripts(scripts) {
        calls.registered = scripts;
      },
    },
  };

  const state = {
    enabled: true,
    rulesets: { ads: true, privacy: true, popups: false, streaming: true },
    scriptletsEnabled: true,
    whitelist: ['trusted.org'],
    customRulesText: '||spam.example.com^',
  };

  await syncDnrState(fakeChrome, state);
  assert.deepEqual(calls.enabled.enableRulesetIds, ['ads', 'privacy', 'streaming', 'surrogates']);
  assert.deepEqual(calls.enabled.disableRulesetIds, ['popups']);
  assert.deepEqual(calls.dynamic.removeRuleIds, [999]);
  assert.equal(calls.dynamic.addRules.length, 2);
  assert.equal(calls.badge.displayActionCountAsBadgeText, true);

  await syncScriptlets(fakeChrome, state);
  assert.equal(calls.registered.length, 5);
  assert.equal(calls.registered[0].world, 'MAIN');
  assert.deepEqual(calls.registered[0].excludeMatches, buildExcludeMatches(['trusted.org']));
  assert.ok(calls.registered.some((s) => s.id === YOUTUBE_SCRIPTLET_ID));
  assert.ok(calls.registered.some((s) => s.id === STREAMING_SCRIPTLET_ID));
  assert.ok(calls.registered.some((s) => s.id === TWITCH_SCRIPTLET_ID));

  // Disabling streaming skips youtube-shield, streaming-shield, and twitch-shield registration
  await syncScriptlets(fakeChrome, {
    ...state,
    rulesets: { ...state.rulesets, streaming: false },
  });
  assert.equal(calls.registered.length, 2);
  assert.equal(calls.registered.some((s) => s.id === YOUTUBE_SCRIPTLET_ID), false);
  assert.equal(calls.registered.some((s) => s.id === STREAMING_SCRIPTLET_ID), false);
  assert.equal(calls.registered.some((s) => s.id === TWITCH_SCRIPTLET_ID), false);
});
