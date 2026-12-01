const ASCII_RE = /^[\x00-\x7F]+$/;
const HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export const PRIORITIES = {
  CUSTOM_BLOCK: 5000000,
  CUSTOM_ALLOW: 6000000,
  WHITELIST: 10000000,
};

const RESOURCE_TYPE_MAP = {
  script: 'script',
  image: 'image',
  stylesheet: 'stylesheet',
  css: 'stylesheet',
  xmlhttprequest: 'xmlhttprequest',
  xhr: 'xmlhttprequest',
  subdocument: 'sub_frame',
  sub_frame: 'sub_frame',
  frame: 'sub_frame',
  document: 'main_frame',
  main_frame: 'main_frame',
  media: 'media',
  font: 'font',
  websocket: 'websocket',
  ping: 'ping',
  object: 'object',
  other: 'other',
};

/**
 * Normalize a user-supplied domain or URL to a lowercase registrable hostname (stripping leading www.).
 * Returns null for invalid hostnames or browser-internal URLs (chrome://, about:, etc.).
 */
export function normalizeDomain(input) {
  if (typeof input !== 'string') return null;
  let value = input.trim().toLowerCase();
  if (!value) return null;

  if (
    value.startsWith('chrome://') ||
    value.startsWith('chrome-extension://') ||
    value.startsWith('edge://') ||
    value.startsWith('about:') ||
    value.startsWith('file://') ||
    value.startsWith('view-source:')
  ) {
    return null;
  }

  try {
    const withScheme = value.includes('://') ? value : `https://${value}`;
    const url = new URL(withScheme);
    value = url.hostname.toLowerCase();
  } catch {
    return null;
  }

  value = value.replace(/^www\./, '').replace(/\.$/, '');
  if (!value || !ASCII_RE.test(value) || !HOSTNAME_RE.test(value)) {
    return null;
  }
  return value;
}

/**
 * Check if a tab URL belongs to a special/restricted browser page.
 */
export function isSpecialUrl(url) {
  if (typeof url !== 'string' || !url) return true;
  const lower = url.toLowerCase();
  if (!lower.startsWith('http://') && !lower.startsWith('https://')) return true;
  try {
    const parsed = new URL(url);
    if (
      parsed.hostname === 'chromewebstore.google.com' ||
      parsed.hostname === 'chrome.google.com'
    ) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

/**
 * Parse a single custom rule line into a Chrome MV3 DNR rule object.
 */
export function parseSingleRule(rawLine, id) {
  const line = rawLine.trim();
  if (!line || line.startsWith('!') || line.startsWith('#')) {
    return { skip: true };
  }

  if (
    line.includes('##') ||
    line.includes('#@#') ||
    line.includes('#?#') ||
    line.includes('#%#')
  ) {
    return { error: 'Filtros cosméticos (##) ou scriptlets inline não são suportados na v1.' };
  }

  if (!ASCII_RE.test(line)) {
    return { error: 'Regras DNR devem conter apenas caracteres ASCII.' };
  }

  let body = line;
  let isAllow = false;
  if (body.startsWith('@@')) {
    isAllow = true;
    body = body.slice(2).trim();
  }

  if (!body) {
    return { error: 'Regra vazia após @@.' };
  }

  let patternPart = body;
  let modifiersPart = '';
  const dollarIdx = body.lastIndexOf('$');
  if (dollarIdx > 0) {
    patternPart = body.slice(0, dollarIdx).trim();
    modifiersPart = body.slice(dollarIdx + 1).trim();
  }

  if (!patternPart) {
    return { error: 'Padrão de URL ausente antes de $.' };
  }

  // Allow plain hostname shorthand like "ads.example.com"
  let urlFilter = patternPart;
  if (
    !urlFilter.includes('/') &&
    !urlFilter.includes('*') &&
    !urlFilter.includes('|') &&
    !urlFilter.includes('^') &&
    HOSTNAME_RE.test(urlFilter.toLowerCase())
  ) {
    urlFilter = `||${urlFilter.toLowerCase()}^`;
  }

  const condition = { urlFilter };
  const resourceTypes = new Set();
  const excludedResourceTypes = new Set();
  const initiatorDomains = [];
  const excludedInitiatorDomains = [];

  if (modifiersPart) {
    const tokens = modifiersPart.split(',').map((t) => t.trim()).filter(Boolean);
    for (const token of tokens) {
      const lower = token.toLowerCase();

      if (lower === 'third-party' || lower === '3p') {
        condition.domainType = 'thirdParty';
        continue;
      }
      if (lower === '~third-party' || lower === 'first-party' || lower === '1p') {
        condition.domainType = 'firstParty';
        continue;
      }
      if (lower === 'match-case') {
        condition.isUrlFilterCaseSensitive = true;
        continue;
      }
      if (lower.startsWith('domain=')) {
        const domainSpec = lower.slice('domain='.length).split('|').filter(Boolean);
        if (domainSpec.length === 0) {
          return { error: 'Modificador domain= vazio.' };
        }
        for (const item of domainSpec) {
          const isNeg = item.startsWith('~');
          const d = normalizeDomain(isNeg ? item.slice(1) : item);
          if (!d) {
            return { error: `Domínio inválido em domain=: "${item}".` };
          }
          if (isNeg) excludedInitiatorDomains.push(d);
          else initiatorDomains.push(d);
        }
        continue;
      }

      const isNegType = lower.startsWith('~');
      const typeKey = isNegType ? lower.slice(1) : lower;
      const mapped = RESOURCE_TYPE_MAP[typeKey];
      if (mapped) {
        if (isNegType) excludedResourceTypes.add(mapped);
        else resourceTypes.add(mapped);
        continue;
      }

      return { error: `Modificador não suportado: "${token}".` };
    }
  }

  if (resourceTypes.size > 0 && excludedResourceTypes.size > 0) {
    return { error: 'Não combine tipos de recurso positivos e negativos (~) na mesma regra.' };
  }
  if (resourceTypes.size > 0) {
    condition.resourceTypes = [...resourceTypes];
  } else if (excludedResourceTypes.size > 0) {
    condition.excludedResourceTypes = [...excludedResourceTypes];
  }
  if (initiatorDomains.length > 0) {
    condition.initiatorDomains = [...new Set(initiatorDomains)];
  }
  if (excludedInitiatorDomains.length > 0) {
    condition.excludedInitiatorDomains = [...new Set(excludedInitiatorDomains)];
  }

  return {
    rule: {
      id,
      priority: isAllow ? PRIORITIES.CUSTOM_ALLOW : PRIORITIES.CUSTOM_BLOCK,
      action: { type: isAllow ? 'allow' : 'block' },
      condition,
    },
  };
}

/**
 * Parse multiline custom rules text into Chrome MV3 dynamic DNR rules.
 * Preserves all valid rules even if some lines contain syntax errors.
 */
export function parseCustomRules(text, { startId = 50000, maxRules = 25000 } = {}) {
  const rules = [];
  const errors = [];
  let truncated = false;

  if (typeof text !== 'string' || !text.trim()) {
    return { rules, errors, truncated };
  }

  const lines = text.split(/\r?\n/);
  let nextId = startId;

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const parsed = parseSingleRule(lines[i], nextId);
    if (parsed.skip) continue;

    if (parsed.error) {
      errors.push({ line: lineNum, text: lines[i].trim(), message: parsed.error });
      continue;
    }

    if (rules.length >= maxRules) {
      truncated = true;
      errors.push({
        line: lineNum,
        text: lines[i].trim(),
        message: `Limite máximo de ${maxRules} regras dinâmicas atingido.`,
      });
      break;
    }

    rules.push(parsed.rule);
    nextId++;
  }

  return { rules, errors, truncated };
}
