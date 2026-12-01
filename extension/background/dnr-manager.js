import {
  PRIORITIES,
  normalizeDomain,
  parseCustomRules,
} from './rule-parser.js';

export const ALL_STATIC_RULESET_IDS = ['ads', 'privacy', 'popups', 'streaming', 'surrogates'];
export const MAX_DYNAMIC_RULES = 30000;
const CUSTOM_RULES_START_ID = 50000;

/**
 * Normalize and deduplicate a list of whitelisted domains.
 */
export function sanitizeWhitelist(whitelist) {
  if (!Array.isArray(whitelist)) return [];
  const seen = new Set();
  const cleaned = [];
  for (const raw of whitelist) {
    const domain = normalizeDomain(raw);
    if (domain && !seen.has(domain)) {
      seen.add(domain);
      cleaned.push(domain);
    }
  }
  return cleaned;
}

/**
 * Check whether a hostname matches any domain in the whitelist (exact or subdomain).
 */
export function isDomainWhitelisted(hostname, whitelist) {
  const normalized = normalizeDomain(hostname);
  if (!normalized) return false;
  const cleanList = sanitizeWhitelist(whitelist);
  return cleanList.some(
    (entry) => normalized === entry || normalized.endsWith(`.${entry}`),
  );
}

/**
 * Build Chrome MV3 allowAllRequests rules for whitelisted domains.
 */
export function buildWhitelistRules(whitelist, startId = 1) {
  const domains = sanitizeWhitelist(whitelist);
  return domains.map((domain, idx) => ({
    id: startId + idx,
    priority: PRIORITIES.WHITELIST,
    action: { type: 'allowAllRequests' },
    condition: {
      requestDomains: [domain],
      resourceTypes: ['main_frame', 'sub_frame'],
    },
  }));
}

/**
 * Compute the full set of dynamic DNR rules for the given extension state.
 */
export function buildDynamicRules(state) {
  if (!state.enabled) {
    return { rules: [], errors: [], truncated: false, customRulesCount: 0 };
  }

  const whitelistRules = buildWhitelistRules(state.whitelist, 1);
  const remainingBudget = Math.max(0, MAX_DYNAMIC_RULES - whitelistRules.length);
  const custom = parseCustomRules(state.customRulesText || '', {
    startId: CUSTOM_RULES_START_ID,
    maxRules: remainingBudget,
  });

  return {
    rules: [...whitelistRules, ...custom.rules],
    errors: custom.errors,
    truncated: custom.truncated,
    customRulesCount: custom.rules.length,
  };
}

/**
 * Compute which static rulesets should be enabled vs disabled for the current state.
 */
export function computeStaticRulesetDiff(state) {
  const enableRulesetIds = [];
  const disableRulesetIds = [];

  for (const id of ALL_STATIC_RULESET_IDS) {
    const isWanted =
      id === 'surrogates'
        ? state.scriptletsEnabled !== false
        : Boolean(state.rulesets?.[id]);
    const shouldEnable = Boolean(state.enabled) && isWanted;
    if (shouldEnable) enableRulesetIds.push(id);
    else disableRulesetIds.push(id);
  }

  return { enableRulesetIds, disableRulesetIds };
}

/**
 * Synchronize Chrome's static rulesets, dynamic rules, and action badge counter with state.
 */
export async function syncDnrState(chromeApi, state) {
  const dnr = chromeApi.declarativeNetRequest;
  const { enableRulesetIds, disableRulesetIds } = computeStaticRulesetDiff(state);

  await dnr.updateEnabledRulesets({
    enableRulesetIds,
    disableRulesetIds,
  });

  const existingDynamic = await dnr.getDynamicRules();
  const removeRuleIds = existingDynamic.map((r) => r.id);
  const { rules: addRules, errors, truncated, customRulesCount } = buildDynamicRules(state);

  await dnr.updateDynamicRules({
    removeRuleIds,
    addRules,
  });

  if (typeof dnr.setExtensionActionOptions === 'function') {
    await dnr.setExtensionActionOptions({
      displayActionCountAsBadgeText: Boolean(state.enabled),
    });
  }

  return {
    enabledRulesets: enableRulesetIds,
    dynamicRulesCount: addRules.length,
    customRulesCount,
    customRuleErrors: errors,
    truncated,
  };
}
