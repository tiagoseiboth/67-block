import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRIORITIES,
  isSpecialUrl,
  normalizeDomain,
  parseCustomRules,
} from '../extension/background/rule-parser.js';

test('normalizeDomain extracts clean lowercase apex/subdomain and rejects internal URLs', () => {
  assert.equal(normalizeDomain('https://www.Example.COM/path?q=1'), 'example.com');
  assert.equal(normalizeDomain('sub.site.com.br'), 'sub.site.com.br');
  assert.equal(normalizeDomain('chrome://extensions'), null);
  assert.equal(normalizeDomain('about:blank'), null);
  assert.equal(normalizeDomain('not a domain!'), null);
});

test('isSpecialUrl identifies restricted browser pages', () => {
  assert.equal(isSpecialUrl('chrome://settings'), true);
  assert.equal(isSpecialUrl('https://chromewebstore.google.com/detail/abc'), true);
  assert.equal(isSpecialUrl('https://example.com'), false);
});

test('parseCustomRules parses block, allow, bare domains, modifiers, and reports errors without losing valid lines', () => {
  const input = [
    '! Comment line',
    'tracker.example.com',
    '||ads.site.com^$third-party,script,domain=news.com|~trusted.com',
    '@@||ads.site.com/ok.js^',
    'site.com##.ad-box',
    '||bad.com^$unknownmod',
  ].join('\n');

  const { rules, errors } = parseCustomRules(input);
  assert.equal(rules.length, 3);
  assert.equal(errors.length, 2);

  assert.equal(rules[0].condition.urlFilter, '||tracker.example.com^');
  assert.equal(rules[0].priority, PRIORITIES.CUSTOM_BLOCK);

  assert.equal(rules[1].condition.domainType, 'thirdParty');
  assert.deepEqual(rules[1].condition.resourceTypes, ['script']);
  assert.deepEqual(rules[1].condition.initiatorDomains, ['news.com']);
  assert.deepEqual(rules[1].condition.excludedInitiatorDomains, ['trusted.com']);

  assert.equal(rules[2].action.type, 'allow');
  assert.equal(rules[2].priority, PRIORITIES.CUSTOM_ALLOW);
  assert.ok(rules[2].priority > rules[0].priority);
});
