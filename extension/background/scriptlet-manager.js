import { sanitizeWhitelist } from './dnr-manager.js';

export const MAIN_SCRIPTLET_ID = '67block-main-defense';
export const BRIDGE_SCRIPTLET_ID = '67block-bridge';
export const YOUTUBE_SCRIPTLET_ID = '67block-youtube-shield';
export const STREAMING_SCRIPTLET_ID = '67block-streaming-shield';
export const TWITCH_SCRIPTLET_ID = '67block-twitch-shield';

const TWITCH_MATCHES = [
  '*://*.twitch.tv/*',
  '*://twitch.tv/*',
];

const YOUTUBE_MATCHES = [
  '*://*.youtube.com/*',
  '*://youtube.com/*',
  '*://*.youtube-nocookie.com/*',
  '*://*.youtubekids.com/*',
];

const STREAMING_MATCHES = [
  '*://*.crunchyroll.com/*',
  '*://crunchyroll.com/*',
  '*://open.spotify.com/*',
  '*://*.globoplay.globo.com/*',
  '*://globoplay.globo.com/*',
  '*://*.globo.com/*',
  '*://*.pluto.tv/*',
  '*://pluto.tv/*',
  '*://*.dailymotion.com/*',
  '*://dailymotion.com/*',
  '*://*.soundcloud.com/*',
  '*://soundcloud.com/*',
  '*://*.primevideo.com/*',
  '*://primevideo.com/*',
  '*://*.paramountplus.com/*',
  '*://paramountplus.com/*',
  '*://*.max.com/*',
  '*://max.com/*',
  '*://*.disneyplus.com/*',
  '*://disneyplus.com/*',
  '*://*.kick.com/*',
  '*://kick.com/*',
  '*://*.rumble.com/*',
  '*://rumble.com/*',
  '*://*.vimeo.com/*',
  '*://vimeo.com/*',
];

/**
 * Convert whitelisted domains into Chrome match patterns covering apex and subdomains.
 */
export function buildExcludeMatches(whitelist) {
  const domains = sanitizeWhitelist(whitelist);
  const patterns = [];
  for (const domain of domains) {
    patterns.push(`*://${domain}/*`);
    patterns.push(`*://*.${domain}/*`);
  }
  return patterns;
}

/**
 * Dynamically register or unregister MAIN-world anti-adblock, pop-under, YouTube, and streaming scriptlets.
 * Sites in the whitelist are excluded natively by Chrome before document_start.
 */
export async function syncScriptlets(chromeApi, state) {
  const scripting = chromeApi.scripting;
  const ids = [
    MAIN_SCRIPTLET_ID,
    BRIDGE_SCRIPTLET_ID,
    YOUTUBE_SCRIPTLET_ID,
    STREAMING_SCRIPTLET_ID,
    TWITCH_SCRIPTLET_ID,
  ];

  const registered = await scripting.getRegisteredContentScripts({ ids });
  if (registered.length > 0) {
    await scripting.unregisterContentScripts({
      ids: registered.map((s) => s.id),
    });
  }

  if (!state.enabled || !state.scriptletsEnabled) {
    return { active: false, excludedPatterns: 0 };
  }

  const excludeMatches = buildExcludeMatches(state.whitelist);

  const scriptsToRegister = [
    {
      id: MAIN_SCRIPTLET_ID,
      js: ['content/popup-rules-data.js', 'content/popunder-guard.js', 'content/anti-adblock.js'],
      matches: ['http://*/*', 'https://*/*'],
      ...(excludeMatches.length > 0 ? { excludeMatches } : {}),
      runAt: 'document_start',
      world: 'MAIN',
      allFrames: true,
      matchOriginAsFallback: true,
      persistAcrossSessions: true,
    },
    {
      id: BRIDGE_SCRIPTLET_ID,
      js: ['content/bridge.js'],
      matches: ['http://*/*', 'https://*/*'],
      ...(excludeMatches.length > 0 ? { excludeMatches } : {}),
      runAt: 'document_start',
      world: 'ISOLATED',
      allFrames: true,
      matchOriginAsFallback: true,
      persistAcrossSessions: true,
    },
  ];

  if (state.rulesets?.streaming !== false) {
    scriptsToRegister.push(
      {
        id: YOUTUBE_SCRIPTLET_ID,
        js: ['content/youtube-shield.js'],
        matches: YOUTUBE_MATCHES,
        ...(excludeMatches.length > 0 ? { excludeMatches } : {}),
        runAt: 'document_start',
        world: 'MAIN',
        allFrames: true,
        persistAcrossSessions: true,
      },
      {
        id: STREAMING_SCRIPTLET_ID,
        js: ['content/streaming-shield.js'],
        matches: STREAMING_MATCHES,
        ...(excludeMatches.length > 0 ? { excludeMatches } : {}),
        runAt: 'document_start',
        world: 'MAIN',
        allFrames: true,
        persistAcrossSessions: true,
      },
      {
        id: TWITCH_SCRIPTLET_ID,
        js: ['content/twitch-shield.js'],
        matches: TWITCH_MATCHES,
        ...(excludeMatches.length > 0 ? { excludeMatches } : {}),
        runAt: 'document_start',
        world: 'MAIN',
        allFrames: true,
        persistAcrossSessions: true,
      },
    );
  }

  await scripting.registerContentScripts(scriptsToRegister);
  return { active: true, excludedPatterns: excludeMatches.length };
}
