import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterNetworkLines,
  sanitizeDnrRule,
  finalizeRules,
  compileFilterTexts,
  validateMv3Budgets,
} from '../scripts/update-lists.mjs';

test('filterNetworkLines strips cosmetic, comments, and empty lines', () => {
  const input = [
    '! Comment line',
    '[Adblock Plus 2.0]',
    '',
    '||ads.example.com^',
    'example.com##.ad-banner',
    'example.com#@#.allow-banner',
    'example.com#%#//scriptlet("abort")',
    '@@||ads.example.com/safe.js^',
  ].join('\n');

  const result = filterNetworkLines(input);
  assert.equal(result, '||ads.example.com^\n@@||ads.example.com/safe.js^');
});

test('sanitizeDnrRule accepts queryTransform redirects, rejects arbitrary redirects and PCRE lookarounds', () => {
  assert.equal(
    sanitizeDnrRule({
      id: 1,
      action: { type: 'redirect', redirect: { extensionPath: '/x.js' } },
      condition: { urlFilter: '||a.com^' },
    }),
    null,
  );

  assert.equal(
    sanitizeDnrRule({
      id: 2,
      action: { type: 'redirect', redirect: { url: 'https://evil.example/' } },
      condition: { urlFilter: '||a.com^' },
    }),
    null,
  );

  const qtRule = sanitizeDnrRule({
    id: 3,
    action: {
      type: 'redirect',
      redirect: { transform: { queryTransform: { removeParams: ['fbclid', 'utm_source'] } } },
    },
    condition: { urlFilter: '^fbclid=', resourceTypes: ['main_frame'] },
  });
  assert.ok(qtRule);
  assert.deepEqual(qtRule.action.redirect.transform.queryTransform.removeParams, [
    'fbclid',
    'utm_source',
  ]);

  assert.equal(
    sanitizeDnrRule({
      id: 4,
      action: { type: 'block' },
      condition: { regexFilter: 'foo(?=bar)' },
    }),
    null,
  );

  assert.equal(
    sanitizeDnrRule({
      id: 5,
      action: { type: 'block' },
      condition: { urlFilter: '||münchen.de^' },
    }),
    null,
  );

  assert.equal(
    sanitizeDnrRule({
      id: 6,
      action: { type: 'block' },
      condition: { urlFilter: '||a.com^', regexFilter: 'a\\.com' },
    }),
    null,
  );

  const valid = sanitizeDnrRule({
    id: 7,
    priority: 10,
    action: { type: 'block' },
    condition: { urlFilter: '||doubleclick.net^', resourceTypes: ['script'] },
  });
  assert.equal(valid.priority, 10);
  assert.equal(valid.condition.urlFilter, '||doubleclick.net^');
});

test('finalizeRules deduplicates, enforces regex and total budgets, and assigns sequential IDs', () => {
  const raw = [
    { id: 99, priority: 1, action: { type: 'block' }, condition: { urlFilter: '||a.com^' } },
    { id: 100, priority: 1, action: { type: 'block' }, condition: { urlFilter: '||a.com^' } },
    { id: 101, priority: 1, action: { type: 'block' }, condition: { regexFilter: '^https://b\\.com/' } },
    { id: 102, priority: 1, action: { type: 'block' }, condition: { regexFilter: '^https://c\\.com/' } },
    { id: 103, priority: 1, action: { type: 'block' }, condition: { urlFilter: '||d.com^' } },
  ];

  const { rules, stats } = finalizeRules(raw, { maxRules: 3, maxRegexRules: 1 });
  assert.equal(rules.length, 3);
  assert.deepEqual(
    rules.map((r) => r.id),
    [1, 2, 3],
  );
  assert.equal(stats.regexCount, 1);
  assert.equal(stats.droppedDuplicates, 1);
  assert.equal(stats.droppedBudget, 1);
});

test('compileFilterTexts compiles ABP network rules and preserves allowlist higher priority', async () => {
  const { rules, stats } = await compileFilterTexts(
    ['||ads.example.com^\n@@||ads.example.com/ok^\nexample.com##.banner'],
    { maxRules: 100, maxRegexRules: 10 },
  );

  assert.equal(rules.length, 2);
  assert.equal(stats.total, 2);
  const blockRule = rules.find((r) => r.action.type === 'block');
  const allowRule = rules.find((r) => r.action.type === 'allow');
  assert.ok(blockRule);
  assert.ok(allowRule);
  assert.ok(allowRule.priority > blockRule.priority);
});

test('validateMv3Budgets throws when total rules or regex rules exceed Chrome limits', () => {
  assert.throws(() =>
    validateMv3Budgets([{ total: 300001, regexCount: 10 }], {
      maxTotalStaticRules: 300000,
      maxTotalRegexRules: 950,
    }),
  );

  assert.throws(() =>
    validateMv3Budgets([{ total: 100, regexCount: 951 }], {
      maxTotalStaticRules: 300000,
      maxTotalRegexRules: 950,
    }),
  );
});
