import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesPopupRule } from '../extension/background/popup-matcher.js';
import { extractPopupRules } from '../scripts/update-lists.mjs';

test('extractPopupRules extracts domain-scoped, 3P, global, and allow $popup rules', () => {
  const raw = [
    '! comment',
    '/?tag=$popup,domain=fuckingfast.co',
    '$popup,third-party,domain=1337x.buzz|datanodes.to',
    '||popads.net^$popup',
    '||adx.io^$popup,third-party',
    '@@||accounts.google.com^$popup',
    'example.com##+js(aopr, window.open)',
  ].join('\n');

  const { data, stats } = extractPopupRules([raw]);
  assert.equal(stats.matchedLines, 5);
  assert.ok(data.domainRules['fuckingfast.co'].includes('/?tag='));
  assert.ok(data.domainRules['1337x.buzz'].includes('*3p*'));
  assert.ok(data.domainRules['datanodes.to'].includes('*3p*'));
  assert.ok(data.globalHosts.includes('popads.net'));
  assert.ok(data.globalThirdPartyHosts.includes('adx.io'));
  assert.ok(data.allowHosts.includes('accounts.google.com'));
});

test('matchesPopupRule handles fuckingfast.co /?tag=, 3P streaming rules, and @@ allowlists', () => {
  const { data } = extractPopupRules([
    [
      '/?tag=$popup,domain=fuckingfast.co',
      '$popup,third-party,domain=1337x.buzz|datanodes.to',
      '||popads.net^$popup',
      '@@||accounts.google.com^$popup',
    ].join('\n'),
  ]);

  // fuckingfast.co ad tab -> blocked
  assert.equal(
    matchesPopupRule('https://fuckingfast.co/?tag=12345', 'fuckingfast.co', data),
    true,
  );
  // fuckingfast.co direct file download -> allowed
  assert.equal(
    matchesPopupRule('https://fuckingfast.co/dl/Phantom_Blade_Zero.part31.rar', 'fuckingfast.co', data),
    false,
  );
  // /?tag= on unrelated domain -> not blocked by fuckingfast.co-scoped rule
  assert.equal(
    matchesPopupRule('https://other-site.com/?tag=news', 'other-site.com', data),
    false,
  );

  // $popup,third-party,domain=1337x.buzz
  assert.equal(
    matchesPopupRule('https://external-ad.xyz/click', '1337x.buzz', data),
    true,
  );
  assert.equal(
    matchesPopupRule('https://1337x.buzz/torrent/123', '1337x.buzz', data),
    false,
  );

  // @@||accounts.google.com^$popup overrides $popup,third-party
  assert.equal(
    matchesPopupRule('https://accounts.google.com/o/oauth2/v2/auth', '1337x.buzz', data),
    false,
  );

  // Relative query string ?tag=12345 resolved against fuckingfast.co -> blocked
  assert.equal(
    matchesPopupRule('?tag=12345', 'fuckingfast.co', data),
    true,
  );

  // Opening topanimes.net from google.com or direct -> never matched
  assert.equal(
    matchesPopupRule('https://topanimes.net/', 'google.com', data),
    false,
  );
  assert.equal(
    matchesPopupRule('https://topanimes.net/', '', data),
    false,
  );
});
