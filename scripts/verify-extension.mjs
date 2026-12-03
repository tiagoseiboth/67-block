import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const EXT_DIR = path.join(ROOT_DIR, 'extension');
const ASCII_RE = /^[\x00-\x7F]*$/;
const ALLOWED_ACTIONS = new Set([
  'block',
  'allow',
  'allowAllRequests',
  'upgradeScheme',
  'modifyHeaders',
  'redirect',
]);

function fail(msg) {
  console.error(`[VERIFY FAIL] ${msg}`);
  process.exit(1);
}

function collectJsFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectJsFiles(full));
    } else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) {
      out.push(full);
    }
  }
  return out;
}

// 1. Validate manifest.json
const manifestPath = path.join(EXT_DIR, 'manifest.json');
if (!fs.existsSync(manifestPath)) fail('extension/manifest.json ausente');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

if (manifest.manifest_version !== 3) fail('manifest_version deve ser 3');
if (!manifest.name) fail('manifest.name ausente');

const requiredFiles = [
  manifest.background?.service_worker,
  manifest.action?.default_popup,
  manifest.options_page,
  ...Object.values(manifest.icons || {}),
  ...Object.values(manifest.action?.default_icon || {}),
  ...(manifest.declarative_net_request?.rule_resources || []).map((r) => r.path),
  'content/popup-rules-data.js',
  'content/popunder-guard.js',
  'content/anti-adblock.js',
  'content/youtube-shield.js',
  'content/streaming-shield.js',
  'content/twitch-shield.js',
  'content/bridge.js',
  'rulesets/popup-rules.json',
  'rulesets/streaming.json',
  'rulesets/surrogates.json',
  'rulesets/metadata.json',
  'resources/noop.js',
  'resources/noop.mp3',
  'resources/vast.xml',
  'resources/adsbygoogle.js',
  'resources/gpt.js',
  'resources/ima3.js',
  'resources/analytics.js',
  'resources/fuckadblock.js',
  'resources/apstag.js',
].filter(Boolean);

const hasWebAccessibleResources = (manifest.web_accessible_resources || []).some(
  (entry) =>
    Array.isArray(entry.resources) &&
    entry.resources.includes('resources/*') &&
    Array.isArray(entry.matches) &&
    entry.matches.includes('<all_urls>'),
);
if (!hasWebAccessibleResources) {
  fail('manifest.web_accessible_resources deve expor "resources/*" para "<all_urls>"');
}

for (const rel of requiredFiles) {
  const abs = path.join(EXT_DIR, rel);
  if (!fs.existsSync(abs)) {
    fail(`Arquivo referenciado ausente: extension/${rel}`);
  }
}

// 2. Syntax-check every JS/MJS file in extension/ and scripts/
const jsFiles = [
  ...collectJsFiles(EXT_DIR),
  ...collectJsFiles(path.join(ROOT_DIR, 'scripts')),
];
for (const file of jsFiles) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (err) {
    fail(`Erro de sintaxe em ${path.relative(ROOT_DIR, file)}: ${err.stderr?.toString()}`);
  }
}

// 3. Validate compiled DNR rulesets against Chrome MV3 hard limits
let totalStaticRules = 0;
let totalRegexRules = 0;

for (const resource of manifest.declarative_net_request.rule_resources) {
  const abs = path.join(EXT_DIR, resource.path);
  const rules = JSON.parse(fs.readFileSync(abs, 'utf8'));
  if (!Array.isArray(rules) || rules.length === 0) {
    fail(`Ruleset ${resource.id} (${resource.path}) está vazio ou inválido`);
  }

  const ids = new Set();
  let rsRegex = 0;

  for (const rule of rules) {
    if (!Number.isInteger(rule.id) || rule.id < 1) {
      fail(`Ruleset ${resource.id}: ID inválido (${rule.id})`);
    }
    if (ids.has(rule.id)) {
      fail(`Ruleset ${resource.id}: ID duplicado (${rule.id})`);
    }
    ids.add(rule.id);

    if (!ALLOWED_ACTIONS.has(rule.action?.type)) {
      fail(`Ruleset ${resource.id}, regra ${rule.id}: action.type inválido (${rule.action?.type})`);
    }
    if (rule.action.type === 'redirect') {
      const extPath = rule.action.redirect?.extensionPath;
      const qt = rule.action.redirect?.transform?.queryTransform;
      if (typeof extPath === 'string') {
        if (!extPath.startsWith('/')) {
          fail(`Ruleset ${resource.id}, regra ${rule.id}: redirect.extensionPath inválido (${extPath})`);
        }
        const targetAbs = path.join(EXT_DIR, extPath.slice(1));
        if (!fs.existsSync(targetAbs)) {
          fail(`Ruleset ${resource.id}, regra ${rule.id}: recurso de redirect ausente (extension${extPath})`);
        }
      } else if (
        qt &&
        typeof qt === 'object' &&
        ((Array.isArray(qt.removeParams) && qt.removeParams.length > 0) ||
          (Array.isArray(qt.addOrReplaceParams) && qt.addOrReplaceParams.length > 0))
      ) {
        // Safe MV3 $removeparam queryTransform redirect
      } else {
        fail(`Ruleset ${resource.id}, regra ${rule.id}: redirect inválido`);
      }
    }

    const cond = rule.condition || {};
    if (cond.urlFilter && cond.regexFilter) {
      fail(`Ruleset ${resource.id}, regra ${rule.id}: possui urlFilter e regexFilter simultaneamente`);
    }
    if (cond.urlFilter && !ASCII_RE.test(cond.urlFilter)) {
      fail(`Ruleset ${resource.id}, regra ${rule.id}: urlFilter não-ASCII`);
    }
    if (cond.regexFilter) {
      if (!ASCII_RE.test(cond.regexFilter)) {
        fail(`Ruleset ${resource.id}, regra ${rule.id}: regexFilter não-ASCII`);
      }
      rsRegex++;
    }
  }

  totalStaticRules += rules.length;
  totalRegexRules += rsRegex;
  console.log(
    `[VERIFY OK] ruleset "${resource.id}": ${rules.length.toLocaleString('pt-BR')} regras (${rsRegex} regex)`,
  );
}

if (totalStaticRules > 300000) {
  fail(`Total de regras estáticas (${totalStaticRules}) excede o teto seguro de 300.000`);
}
if (totalRegexRules > 1000) {
  fail(`Total de regras regex (${totalRegexRules}) excede o limite do Chrome de 1.000`);
}

// 4. Ensure Service Worker never closes user tabs post-creation
const swSource = fs.readFileSync(path.join(EXT_DIR, 'background', 'sw.js'), 'utf8');
if (/\btabs\.remove\b/.test(swSource)) {
  fail('extension/background/sw.js não deve chamar chrome.tabs.remove (previne fechamento indevido de abas)');
}

console.log(
  `[VERIFY OK] ${jsFiles.length} arquivos JS verificados | Total: ${totalStaticRules.toLocaleString('pt-BR')} regras estáticas, ${totalRegexRules} regex | Manifest V3 válido.`,
);
