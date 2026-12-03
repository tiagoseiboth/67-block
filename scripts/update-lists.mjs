import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Filter, FilterConverter } from '@adguard/dnr-converter';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const SOURCES_PATH = path.join(ROOT_DIR, 'scripts', 'sources.json');
const CACHE_DIR = path.join(ROOT_DIR, '.cache', 'lists');
const RULESETS_DIR = path.join(ROOT_DIR, 'extension', 'rulesets');
const POPUP_DATA_JS_PATH = path.join(ROOT_DIR, 'extension', 'content', 'popup-rules-data.js');

const ASCII_RE = /^[\x00-\x7F]*$/;
const PCRE_UNSUPPORTED_RE = /\(\?[=!<]|\\[1-9]/;
const ALLOWED_ACTION_TYPES = new Set([
  'block',
  'allow',
  'allowAllRequests',
  'upgradeScheme',
  'modifyHeaders',
  'redirect',
]);
const DOMAIN_ARRAY_FIELDS = [
  'initiatorDomains',
  'excludedInitiatorDomains',
  'requestDomains',
  'excludedRequestDomains',
];

/**
 * Strip pure cosmetic / HTML / scriptlet rules so the converter only processes network rules.
 */
export function filterNetworkLines(rawText) {
  const lines = rawText.split(/\r?\n/);
  const kept = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('!') || line.startsWith('[')) continue;
    // Skip cosmetic, extended CSS, HTML filtering, and scriptlet injection rules
    if (
      line.includes('##') ||
      line.includes('#@#') ||
      line.includes('#?#') ||
      line.includes('#@?#') ||
      line.includes('#$#') ||
      line.includes('#@$#') ||
      line.includes('#%#') ||
      line.includes('#@%#') ||
      line.includes('$$') ||
      line.includes('$@$')
    ) {
      continue;
    }
    kept.push(line);
  }
  return kept.join('\n');
}

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function sanitizeQueryTransformRedirect(redirect) {
  if (!isPlainObject(redirect)) return null;
  const redirectKeys = Object.keys(redirect);
  if (redirectKeys.length !== 1 || redirectKeys[0] !== 'transform') return null;

  const transform = redirect.transform;
  if (!isPlainObject(transform)) return null;
  const transformKeys = Object.keys(transform);
  if (transformKeys.length !== 1 || transformKeys[0] !== 'queryTransform') return null;

  const qt = transform.queryTransform;
  if (!isPlainObject(qt)) return null;

  const cleanQt = {};
  let hasClause = false;

  if (qt.removeParams !== undefined) {
    if (!Array.isArray(qt.removeParams) || qt.removeParams.length === 0) return null;
    const cleaned = qt.removeParams.filter(
      (p) => typeof p === 'string' && p.length > 0 && ASCII_RE.test(p),
    );
    if (cleaned.length !== qt.removeParams.length) return null;
    cleanQt.removeParams = cleaned;
    hasClause = true;
  }

  if (qt.addOrReplaceParams !== undefined) {
    if (!Array.isArray(qt.addOrReplaceParams) || qt.addOrReplaceParams.length === 0) return null;
    const cleaned = [];
    for (const entry of qt.addOrReplaceParams) {
      if (
        !isPlainObject(entry) ||
        typeof entry.key !== 'string' ||
        entry.key.length === 0 ||
        !ASCII_RE.test(entry.key) ||
        typeof entry.value !== 'string' ||
        !ASCII_RE.test(entry.value)
      ) {
        return null;
      }
      cleaned.push({
        key: entry.key,
        value: entry.value,
        ...(entry.replaceOnly !== undefined ? { replaceOnly: Boolean(entry.replaceOnly) } : {}),
      });
    }
    cleanQt.addOrReplaceParams = cleaned;
    hasClause = true;
  }

  if (!hasClause) return null;
  return { transform: { queryTransform: cleanQt } };
}

/**
 * Validate and sanitize a single Chrome MV3 DNR rule.
 * Returns null if the rule could be rejected by Chrome.
 */
export function sanitizeDnrRule(rule) {
  if (!rule || typeof rule !== 'object') return null;
  if (!rule.action || !ALLOWED_ACTION_TYPES.has(rule.action.type)) return null;
  if (!rule.condition || typeof rule.condition !== 'object') return null;

  let cleanAction = rule.action;
  if (rule.action.type === 'redirect') {
    const cleanRedirect = sanitizeQueryTransformRedirect(rule.action.redirect);
    if (!cleanRedirect) return null;
    cleanAction = { type: 'redirect', redirect: cleanRedirect };
  }

  const cond = { ...rule.condition };

  // Chrome rejects rules that have both urlFilter and regexFilter
  if (cond.urlFilter && cond.regexFilter) return null;

  // Chrome requires ASCII-only urlFilter and regexFilter
  if (typeof cond.urlFilter === 'string') {
    if (!cond.urlFilter.length || !ASCII_RE.test(cond.urlFilter)) return null;
  }
  if (typeof cond.regexFilter === 'string') {
    if (
      !cond.regexFilter.length ||
      !ASCII_RE.test(cond.regexFilter) ||
      PCRE_UNSUPPORTED_RE.test(cond.regexFilter)
    ) {
      return null;
    }
  }

  // Validate domain arrays (must be non-empty ASCII strings)
  for (const field of DOMAIN_ARRAY_FIELDS) {
    if (cond[field] !== undefined) {
      if (!Array.isArray(cond[field]) || cond[field].length === 0) return null;
      const cleaned = cond[field].filter(
        (d) => typeof d === 'string' && d.length > 0 && ASCII_RE.test(d),
      );
      if (cleaned.length === 0) return null;
      cond[field] = cleaned;
    }
  }

  // Validate resourceTypes / excludedResourceTypes
  if (Array.isArray(cond.resourceTypes) && cond.resourceTypes.length === 0) return null;
  if (Array.isArray(cond.excludedResourceTypes) && cond.excludedResourceTypes.length === 0) {
    delete cond.excludedResourceTypes;
  }
  if (cond.resourceTypes && cond.excludedResourceTypes) return null;

  // allowAllRequests requires main_frame and/or sub_frame resourceTypes
  if (rule.action.type === 'allowAllRequests') {
    const validTypes = (cond.resourceTypes || []).filter(
      (t) => t === 'main_frame' || t === 'sub_frame',
    );
    if (validTypes.length === 0) return null;
    cond.resourceTypes = validTypes;
  }

  // Validate priority is a positive integer
  const priority =
    Number.isInteger(rule.priority) && rule.priority >= 1 ? rule.priority : 1;

  return {
    id: rule.id,
    priority,
    action: cleanAction,
    condition: cond,
  };
}

/**
 * Deduplicate, enforce per-ruleset budgets, and assign deterministic sequential IDs (1..N).
 */
export function finalizeRules(rawRules, { maxRules, maxRegexRules }) {
  const seen = new Set();
  const finalized = [];
  let regexCount = 0;
  let droppedInvalid = 0;
  let droppedDuplicates = 0;
  let droppedBudget = 0;

  for (const raw of rawRules) {
    const clean = sanitizeDnrRule(raw);
    if (!clean) {
      droppedInvalid++;
      continue;
    }

    const isRegex = typeof clean.condition.regexFilter === 'string';
    if (isRegex && regexCount >= maxRegexRules) {
      droppedBudget++;
      continue;
    }

    const fingerprint = JSON.stringify([clean.priority, clean.action, clean.condition]);
    if (seen.has(fingerprint)) {
      droppedDuplicates++;
      continue;
    }
    seen.add(fingerprint);

    if (finalized.length >= maxRules) {
      droppedBudget++;
      continue;
    }

    if (isRegex) regexCount++;
    finalized.push({
      ...clean,
      id: finalized.length + 1,
    });
  }

  return {
    rules: finalized,
    stats: {
      total: finalized.length,
      regexCount,
      droppedInvalid,
      droppedDuplicates,
      droppedBudget,
    },
  };
}

/**
 * Compile one or more raw ABP filter texts into a validated MV3 DNR ruleset array.
 */
export async function compileFilterTexts(texts, { maxRules, maxRegexRules }) {
  const filters = texts.map((text, idx) => new Filter(idx + 1, filterNetworkLines(text)));
  const converter = new FilterConverter();
  const [result] = await converter.convert(filters, {
    combine: true,
    maxNumberOfRules: maxRules,
    maxNumberOfRegexpRules: maxRegexRules,
  });

  const rawRules = result.ruleset.getDeclarativeRules();
  const { rules, stats } = finalizeRules(rawRules, { maxRules, maxRegexRules });

  return {
    rules,
    stats: {
      ...stats,
      conversionErrors: result.errors.length,
      limitations: result.limitations.length,
    },
  };
}

/**
 * Validate global Chrome MV3 budgets across all compiled rulesets.
 */
export function validateMv3Budgets(rulesetSummaries, mv3Limits) {
  const totalRules = rulesetSummaries.reduce((acc, s) => acc + s.total, 0);
  const totalRegex = rulesetSummaries.reduce((acc, s) => acc + s.regexCount, 0);

  if (totalRules > mv3Limits.maxTotalStaticRules) {
    throw new Error(
      `Orçamento MV3 excedido: ${totalRules} regras estáticas > limite ${mv3Limits.maxTotalStaticRules}`,
    );
  }
  if (totalRegex > mv3Limits.maxTotalRegexRules) {
    throw new Error(
      `Orçamento MV3 de regex excedido: ${totalRegex} regras regex > limite ${mv3Limits.maxTotalRegexRules}`,
    );
  }

  return { totalRules, totalRegex };
}

const PURE_HOST_RE = /^\|\|([a-z0-9.-]+)\^?$/i;

/**
 * Extract non-cosmetic $popup rules (including @@ allow exceptions) from raw ABP filter texts.
 * DNR converters drop $popup rules because MV3 DNR has no native popup resourceType.
 */
export function extractPopupRules(rawTexts) {
  const allowHosts = new Set();
  const allowSubstrings = new Set();
  const domainRules = new Map();
  const globalHosts = new Set();
  const globalThirdPartyHosts = new Set();
  const globalSubstrings = new Set();
  const globalThirdPartySubstrings = new Set();

  let matchedLines = 0;

  for (const rawText of rawTexts) {
    if (typeof rawText !== 'string') continue;
    const lines = rawText.split(/\r?\n/);

    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith('!') || line.startsWith('[')) continue;
      if (
        line.includes('##') ||
        line.includes('#@#') ||
        line.includes('#?#') ||
        line.includes('#%#')
      ) {
        continue;
      }

      const dollarIdx = line.lastIndexOf('$');
      if (dollarIdx < 0) continue;

      const modStr = line.slice(dollarIdx + 1).trim();
      if (!modStr) continue;

      const mods = modStr.split(',').map((m) => m.trim().toLowerCase()).filter(Boolean);
      if (!mods.includes('popup')) continue;

      const isAllow = line.startsWith('@@');
      let pattern = (isAllow ? line.slice(2, dollarIdx) : line.slice(0, dollarIdx)).trim();

      // Skip regex patterns (/.../) to avoid false positives or ReDoS
      if (pattern.startsWith('/') && pattern.endsWith('/') && pattern.length > 2) {
        continue;
      }

      // Skip overly broad negations-only or unsupported modifier combos
      const isThirdParty = mods.includes('third-party') || mods.includes('3p');
      const domainMod = mods.find((m) => m.startsWith('domain='));
      const patternLower = pattern.toLowerCase();

      if (isAllow) {
        const hostMatch = patternLower.match(PURE_HOST_RE);
        if (hostMatch && !hostMatch[1].includes('*')) {
          allowHosts.add(hostMatch[1].replace(/\.$/, ''));
          matchedLines++;
        } else if (patternLower && patternLower !== '*' && patternLower.length >= 4) {
          allowSubstrings.add(patternLower);
          matchedLines++;
        }
        continue;
      }

      if (domainMod) {
        const domainSpec = domainMod.slice('domain='.length).split('|').filter(Boolean);
        const positiveDomains = domainSpec.filter((d) => !d.startsWith('~') && !d.includes('*'));
        if (positiveDomains.length === 0) {
          // Negated-only domain= rule (e.g. ://ads.$popup,domain=~ads.reddit.com)
          // Only keep specific URL patterns (>= 5 chars)
          if (patternLower.length >= 5 && patternLower !== '*') {
            if (isThirdParty) globalThirdPartySubstrings.add(patternLower);
            else globalSubstrings.add(patternLower);
            matchedLines++;
          }
          continue;
        }

        const entry = !patternLower || patternLower === '*'
          ? (isThirdParty ? '*3p*' : null)
          : (isThirdParty ? `3p:${patternLower}` : patternLower);

        if (!entry) continue;

        for (const dom of positiveDomains) {
          const cleanDom = dom.replace(/\.$/, '');
          if (!domainRules.has(cleanDom)) domainRules.set(cleanDom, new Set());
          domainRules.get(cleanDom).add(entry);
        }
        matchedLines++;
        continue;
      }

      // Global $popup rules (no domain= scoping)
      const hostMatch = patternLower.match(PURE_HOST_RE);
      if (hostMatch && !hostMatch[1].includes('*') && hostMatch[1].includes('.')) {
        const cleanHost = hostMatch[1].replace(/\.$/, '');
        if (isThirdParty) globalThirdPartyHosts.add(cleanHost);
        else globalHosts.add(cleanHost);
        matchedLines++;
        continue;
      }

      if (patternLower && patternLower !== '*' && patternLower.length >= 5) {
        if (isThirdParty) globalThirdPartySubstrings.add(patternLower);
        else globalSubstrings.add(patternLower);
        matchedLines++;
      }
    }
  }

  const domainRulesObj = {};
  for (const [dom, set] of [...domainRules.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    domainRulesObj[dom] = [...set];
  }

  return {
    data: {
      allowHosts: [...allowHosts].sort(),
      allowSubstrings: [...allowSubstrings].sort(),
      domainRules: domainRulesObj,
      globalHosts: [...globalHosts].sort(),
      globalThirdPartyHosts: [...globalThirdPartyHosts].sort(),
      globalSubstrings: [...globalSubstrings].sort(),
      globalThirdPartySubstrings: [...globalThirdPartySubstrings].sort(),
    },
    stats: {
      matchedLines,
      domainCount: Object.keys(domainRulesObj).length,
      globalHostCount: globalHosts.size + globalThirdPartyHosts.size,
      globalSubstringCount: globalSubstrings.size + globalThirdPartySubstrings.size,
      allowCount: allowHosts.size + allowSubstrings.size,
    },
  };
}

function slugify(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

async function fetchSourceText(source) {
  if (source.localFile) {
    const filePath = path.join(ROOT_DIR, source.localFile);
    return {
      text: fs.readFileSync(filePath, 'utf8'),
      fromCache: false,
    };
  }

  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const cacheFile = path.join(CACHE_DIR, `${slugify(source.name)}.txt`);

  try {
    const res = await fetch(source.url, {
      headers: { 'User-Agent': '67-block-builder/1.0' },
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (text.trim().length < 50) throw new Error('Resposta vazia ou truncada');
    fs.writeFileSync(cacheFile, text, 'utf8');
    return { text, fromCache: false };
  } catch (err) {
    if (fs.existsSync(cacheFile)) {
      console.warn(`  [cache fallback] ${source.name}: ${err.message}`);
      return {
        text: fs.readFileSync(cacheFile, 'utf8'),
        fromCache: true,
      };
    }
    throw new Error(`Falha ao baixar ${source.name} (${source.url}): ${err.message}`);
  }
}

export async function runBuild() {
  const config = JSON.parse(fs.readFileSync(SOURCES_PATH, 'utf8'));
  fs.mkdirSync(RULESETS_DIR, { recursive: true });

  const summaries = [];
  const compiledOutputs = [];
  const allRawTexts = [];

  for (const rs of config.rulesets) {
    console.log(`\n[67-block] Compilando ruleset "${rs.id}" (${rs.name})...`);
    const texts = [];
    const sourceMeta = [];

    for (const src of rs.sources) {
      const { text, fromCache } = await fetchSourceText(src);
      const lineCount = text.split(/\r?\n/).length;
      console.log(
        `  - ${src.name}: ${lineCount.toLocaleString('pt-BR')} linhas${fromCache ? ' (cache)' : ''}`,
      );
      texts.push(text);
      allRawTexts.push(text);
      sourceMeta.push({
        name: src.name,
        url: src.url || src.localFile,
        fromCache,
        rawLines: lineCount,
      });
    }

    const { rules, stats } = await compileFilterTexts(texts, {
      maxRules: rs.maxRules,
      maxRegexRules: rs.maxRegexRules,
    });

    console.log(
      `  => ${stats.total.toLocaleString('pt-BR')} regras válidas (${stats.regexCount} regex, ${stats.droppedDuplicates} dup, ${stats.droppedInvalid} inválidas)`,
    );

    summaries.push({
      id: rs.id,
      name: rs.name,
      ...stats,
      sources: sourceMeta,
    });
    compiledOutputs.push({ id: rs.id, rules });
  }

  const totals = validateMv3Budgets(summaries, config.mv3Limits);
  const popupExtracted = extractPopupRules(allRawTexts);

  // Atomic write only after all rulesets pass MV3 budget checks
  for (const out of compiledOutputs) {
    const outPath = path.join(RULESETS_DIR, `${out.id}.json`);
    fs.writeFileSync(outPath, JSON.stringify(out.rules), 'utf8');
  }

  fs.writeFileSync(
    path.join(RULESETS_DIR, 'popup-rules.json'),
    JSON.stringify(popupExtracted.data),
    'utf8',
  );
  fs.mkdirSync(path.dirname(POPUP_DATA_JS_PATH), { recursive: true });
  fs.writeFileSync(
    POPUP_DATA_JS_PATH,
    `window.__67B_POPUP_RULES__ = ${JSON.stringify(popupExtracted.data)};\n`,
    'utf8',
  );

  const metadata = {
    version: '1.0.0',
    updatedAt: new Date().toISOString(),
    totals: {
      rules: totals.totalRules,
      regexRules: totals.totalRegex,
      maxStaticRules: config.mv3Limits.maxTotalStaticRules,
      maxRegexRules: config.mv3Limits.maxTotalRegexRules,
      popupRulesCount: popupExtracted.stats.matchedLines,
      popupDomainCount: popupExtracted.stats.domainCount,
    },
    popupRules: popupExtracted.stats,
    rulesets: summaries,
  };

  fs.writeFileSync(
    path.join(RULESETS_DIR, 'metadata.json'),
    JSON.stringify(metadata, null, 2),
    'utf8',
  );

  console.log(
    `\n[67-block] Build concluído: ${totals.totalRules.toLocaleString('pt-BR')} regras DNR + ${popupExtracted.stats.matchedLines.toLocaleString('pt-BR')} regras $popup salvas em extension/rulesets/`,
  );
  return metadata;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  runBuild().catch((err) => {
    console.error('[67-block] Erro no build das listas:', err);
    process.exit(1);
  });
}
