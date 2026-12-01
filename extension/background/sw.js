import {
  isDomainWhitelisted,
  sanitizeWhitelist,
  syncDnrState,
} from './dnr-manager.js';
import {
  isSpecialUrl,
  normalizeDomain,
  parseCustomRules,
} from './rule-parser.js';
import { syncScriptlets } from './scriptlet-manager.js';

export const DEFAULT_STATE = {
  enabled: true,
  rulesets: {
    ads: true,
    privacy: true,
    popups: true,
    streaming: true,
  },
  scriptletsEnabled: true,
  whitelist: [],
  customRulesText: '',
};

const STORAGE_KEY = 'sixtySevenBlockState';
const POPUNDER_COUNTS_KEY = 'tabPopunderCounts';

// Serialize sync operations to prevent concurrent DNR/scripting races
let syncQueue = Promise.resolve();

function enqueueSync(task) {
  const next = syncQueue.then(task, task);
  syncQueue = next.catch((err) => {
    console.error('[67-block] Erro na fila de sincronização:', err);
  });
  return next;
}

async function loadState() {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  const raw = stored[STORAGE_KEY] || {};
  return {
    enabled: raw.enabled !== undefined ? Boolean(raw.enabled) : DEFAULT_STATE.enabled,
    rulesets: {
      ads: raw.rulesets?.ads !== undefined ? Boolean(raw.rulesets.ads) : true,
      privacy: raw.rulesets?.privacy !== undefined ? Boolean(raw.rulesets.privacy) : true,
      popups: raw.rulesets?.popups !== undefined ? Boolean(raw.rulesets.popups) : true,
      streaming: raw.rulesets?.streaming !== undefined ? Boolean(raw.rulesets.streaming) : true,
    },
    scriptletsEnabled:
      raw.scriptletsEnabled !== undefined ? Boolean(raw.scriptletsEnabled) : true,
    whitelist: sanitizeWhitelist(raw.whitelist || []),
    customRulesText: typeof raw.customRulesText === 'string' ? raw.customRulesText : '',
  };
}

async function saveState(state) {
  await chrome.storage.local.set({ [STORAGE_KEY]: state });
}

async function applyFullSync(state) {
  let dnrResult = null;
  let scriptletResult = null;

  try {
    dnrResult = await syncDnrState(chrome, state);
  } catch (err) {
    console.error('[67-block] Falha ao sincronizar regras DNR:', err);
  }

  try {
    scriptletResult = await syncScriptlets(chrome, state);
  } catch (err) {
    console.error('[67-block] Falha ao registrar scriptlets:', err);
  }

  try {
    await chrome.action.setBadgeBackgroundColor({
      color: state.enabled ? '#e11d48' : '#64748b',
    });
  } catch (err) {
    console.error('[67-block] Falha ao atualizar cor do badge:', err);
  }

  return { dnrResult, scriptletResult };
}

async function loadRulesetMetadata() {
  try {
    const url = chrome.runtime.getURL('rulesets/metadata.json');
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function getPopunderCount(tabId) {
  try {
    const data = await chrome.storage.session.get(POPUNDER_COUNTS_KEY);
    const counts = data[POPUNDER_COUNTS_KEY] || {};
    return counts[String(tabId)] || 0;
  } catch {
    return 0;
  }
}

async function incrementPopunderCount(tabId) {
  if (typeof tabId !== 'number' || tabId < 0) return;
  try {
    const data = await chrome.storage.session.get(POPUNDER_COUNTS_KEY);
    const counts = data[POPUNDER_COUNTS_KEY] || {};
    const key = String(tabId);
    counts[key] = (counts[key] || 0) + 1;
    await chrome.storage.session.set({ [POPUNDER_COUNTS_KEY]: counts });
  } catch {
    // Ignore session storage errors in transient contexts
  }
}

async function clearPopunderCount(tabId) {
  if (typeof tabId !== 'number' || tabId < 0) return;
  try {
    const data = await chrome.storage.session.get(POPUNDER_COUNTS_KEY);
    const counts = data[POPUNDER_COUNTS_KEY] || {};
    delete counts[String(tabId)];
    await chrome.storage.session.set({ [POPUNDER_COUNTS_KEY]: counts });
  } catch {
    // Ignore
  }
}

async function getNetworkBlockedCount(tabId) {
  if (
    typeof tabId !== 'number' ||
    tabId < 0 ||
    typeof chrome.declarativeNetRequest?.getMatchedRules !== 'function'
  ) {
    return null;
  }
  try {
    const result = await chrome.declarativeNetRequest.getMatchedRules({ tabId });
    return Array.isArray(result?.rulesMatchedInfo) ? result.rulesMatchedInfo.length : 0;
  } catch {
    return null;
  }
}

// Lifecycle hooks
chrome.runtime.onInstalled.addListener(() => {
  enqueueSync(async () => {
    const state = await loadState();
    await saveState(state);
    await applyFullSync(state);
  });
});

chrome.runtime.onStartup.addListener(() => {
  enqueueSync(async () => {
    const state = await loadState();
    await applyFullSync(state);
  });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'loading' && changeInfo.url) {
    clearPopunderCount(tabId);
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  clearPopunderCount(tabId);
});

// Message router for Popup, Options, and Content Bridge
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return false;

  const handle = async () => {
    switch (message.type) {
      case 'POPUNDER_BLOCKED': {
        const tabId = sender?.tab?.id;
        await incrementPopunderCount(tabId);
        return { ok: true };
      }

      case 'GET_STATE': {
        const state = await loadState();
        const metadata = await loadRulesetMetadata();
        const parsed = parseCustomRules(state.customRulesText);
        return {
          ok: true,
          state,
          metadata,
          customRulesCount: parsed.rules.length,
          customRuleErrors: parsed.errors,
        };
      }

      case 'GET_TAB_STATS': {
        const state = await loadState();
        const tabId = message.tabId;
        const url = message.url || '';
        const special = isSpecialUrl(url);
        const domain = special ? null : normalizeDomain(url);
        const whitelisted = domain ? isDomainWhitelisted(domain, state.whitelist) : false;
        const networkBlocked = special ? 0 : await getNetworkBlockedCount(tabId);
        const popundersBlocked = special ? 0 : await getPopunderCount(tabId);

        return {
          ok: true,
          enabled: state.enabled,
          scriptletsEnabled: state.scriptletsEnabled,
          domain,
          isSpecialPage: special,
          isWhitelisted: whitelisted,
          networkBlocked,
          popundersBlocked,
          totalBlocked: (networkBlocked ?? 0) + popundersBlocked,
        };
      }

      case 'TOGGLE_GLOBAL': {
        return enqueueSync(async () => {
          const state = await loadState();
          state.enabled = typeof message.enabled === 'boolean' ? message.enabled : !state.enabled;
          await saveState(state);
          const sync = await applyFullSync(state);
          return { ok: true, state, ...sync };
        });
      }

      case 'TOGGLE_SITE': {
        return enqueueSync(async () => {
          const domain = normalizeDomain(message.domain);
          if (!domain) {
            return { ok: false, error: 'Domínio inválido.' };
          }
          const state = await loadState();
          const exists = state.whitelist.includes(domain);
          if (exists) {
            state.whitelist = state.whitelist.filter((d) => d !== domain);
          } else {
            state.whitelist = sanitizeWhitelist([...state.whitelist, domain]);
          }
          await saveState(state);
          const sync = await applyFullSync(state);
          return {
            ok: true,
            state,
            isWhitelisted: !exists,
            ...sync,
          };
        });
      }

      case 'UPDATE_SETTINGS': {
        return enqueueSync(async () => {
          const current = await loadState();
          const next = {
            enabled:
              typeof message.patch?.enabled === 'boolean'
                ? message.patch.enabled
                : current.enabled,
            rulesets: {
              ads:
                typeof message.patch?.rulesets?.ads === 'boolean'
                  ? message.patch.rulesets.ads
                  : current.rulesets.ads,
              privacy:
                typeof message.patch?.rulesets?.privacy === 'boolean'
                  ? message.patch.rulesets.privacy
                  : current.rulesets.privacy,
              popups:
                typeof message.patch?.rulesets?.popups === 'boolean'
                  ? message.patch.rulesets.popups
                  : current.rulesets.popups,
              streaming:
                typeof message.patch?.rulesets?.streaming === 'boolean'
                  ? message.patch.rulesets.streaming
                  : current.rulesets.streaming,
            },
            scriptletsEnabled:
              typeof message.patch?.scriptletsEnabled === 'boolean'
                ? message.patch.scriptletsEnabled
                : current.scriptletsEnabled,
            whitelist: Array.isArray(message.patch?.whitelist)
              ? sanitizeWhitelist(message.patch.whitelist)
              : current.whitelist,
            customRulesText:
              typeof message.patch?.customRulesText === 'string'
                ? message.patch.customRulesText
                : current.customRulesText,
          };

          await saveState(next);
          const { dnrResult, scriptletResult } = await applyFullSync(next);
          return {
            ok: true,
            state: next,
            customRulesCount: dnrResult?.customRulesCount ?? 0,
            customRuleErrors: dnrResult?.customRuleErrors ?? [],
            scriptletResult,
          };
        });
      }

      default:
        return { ok: false, error: `Ação desconhecida: ${message.type}` };
    }
  };

  handle()
    .then(sendResponse)
    .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));

  return true;
});
