import { sanitizeWhitelist } from './dnr-manager.js';

export const MAIN_SCRIPTLET_ID = '67block-main-defense';
export const BRIDGE_SCRIPTLET_ID = '67block-bridge';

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
 * Dynamically register or unregister MAIN-world anti-adblock / pop-under scriptlets.
 * Sites in the whitelist are excluded natively by Chrome before document_start.
 */
export async function syncScriptlets(chromeApi, state) {
  const scripting = chromeApi.scripting;
  const ids = [MAIN_SCRIPTLET_ID, BRIDGE_SCRIPTLET_ID];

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
      js: ['content/popunder-guard.js', 'content/anti-adblock.js'],
      matches: ['http://*/*', 'https://*/*'],
      ...(excludeMatches.length > 0 ? { excludeMatches } : {}),
      runAt: 'document_start',
      world: 'MAIN',
      allFrames: true,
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
      persistAcrossSessions: true,
    },
  ];

  await scripting.registerContentScripts(scriptsToRegister);
  return { active: true, excludedPatterns: excludeMatches.length };
}
