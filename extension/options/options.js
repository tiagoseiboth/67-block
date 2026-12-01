import { normalizeDomain } from '../background/rule-parser.js';

const elGlobal = document.getElementById('opt-global-enabled');
const elGlobalLabel = document.getElementById('global-label');
const elAds = document.getElementById('opt-rs-ads');
const elPrivacy = document.getElementById('opt-rs-privacy');
const elPopups = document.getElementById('opt-rs-popups');
const elStreaming = document.getElementById('opt-rs-streaming');
const elScriptlets = document.getElementById('opt-scriptlets');

const whitelistForm = document.getElementById('whitelist-form');
const whitelistInput = document.getElementById('whitelist-input');
const whitelistError = document.getElementById('whitelist-error');
const whitelistList = document.getElementById('whitelist-list');

const customTextarea = document.getElementById('custom-rules-textarea');
const saveCustomBtn = document.getElementById('save-custom-btn');
const customCountBadge = document.getElementById('custom-count-badge');
const customErrorsBox = document.getElementById('custom-errors-box');

const metaSummary = document.getElementById('metadata-summary');
const toastEl = document.getElementById('toast');

let currentState = null;
let toastTimer = null;

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 2400);
}

function renderWhitelist(list) {
  whitelistList.innerHTML = '';
  if (!list.length) {
    const li = document.createElement('li');
    li.className = 'empty-state';
    li.textContent = 'Nenhum site na whitelist.';
    whitelistList.appendChild(li);
    return;
  }

  for (const domain of list) {
    const li = document.createElement('li');
    li.className = 'chip';
    const span = document.createElement('span');
    span.textContent = domain;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.title = `Remover ${domain}`;
    btn.textContent = '×';
    btn.addEventListener('click', () => removeWhitelistDomain(domain));
    li.append(span, btn);
    whitelistList.appendChild(li);
  }
}

function renderCustomErrors(errors, count) {
  customCountBadge.textContent = `${count} ${count === 1 ? 'regra ativa' : 'regras ativas'}`;
  if (!errors || errors.length === 0) {
    customErrorsBox.classList.add('hidden');
    customErrorsBox.innerHTML = '';
    return;
  }

  customErrorsBox.classList.remove('hidden');
  customErrorsBox.innerHTML = '';
  const title = document.createElement('strong');
  title.textContent = `${errors.length} linha(s) ignorada(s) por erro de sintaxe (as regras válidas foram aplicadas):`;
  const ul = document.createElement('ul');
  for (const err of errors.slice(0, 20)) {
    const li = document.createElement('li');
    li.textContent = `Linha ${err.line}: ${err.message} (${err.text})`;
    ul.appendChild(li);
  }
  customErrorsBox.append(title, ul);
}

function renderMetadata(metadata) {
  metaSummary.innerHTML = '';
  if (!metadata) {
    metaSummary.innerHTML =
      '<div class="meta-tile"><span class="k">Status</span><span class="v">Sem metadados</span></div>';
    return;
  }

  for (const rs of metadata.rulesets || []) {
    const el = document.getElementById(`meta-${rs.id}`);
    if (el) {
      el.textContent = `${rs.total.toLocaleString('pt-BR')} regras (${rs.regexCount} regex)`;
    }
  }

  const updatedDate = metadata.updatedAt
    ? new Date(metadata.updatedAt).toLocaleString('pt-BR')
    : '—';

  const tiles = [
    {
      k: 'Total de Regras Estáticas',
      v: `${metadata.totals.rules.toLocaleString('pt-BR')} / ${metadata.totals.maxStaticRules.toLocaleString('pt-BR')}`,
    },
    {
      k: 'Regras Regex (RE2)',
      v: `${metadata.totals.regexRules.toLocaleString('pt-BR')} / ${metadata.totals.maxRegexRules.toLocaleString('pt-BR')}`,
    },
    {
      k: 'Último Build das Listas',
      v: updatedDate,
    },
  ];

  for (const t of tiles) {
    const div = document.createElement('div');
    div.className = 'meta-tile';
    const k = document.createElement('span');
    k.className = 'k';
    k.textContent = t.k;
    const v = document.createElement('span');
    v.className = 'v';
    v.textContent = t.v;
    div.append(k, v);
    metaSummary.appendChild(div);
  }
}

function renderState(state) {
  currentState = state;
  elGlobal.checked = state.enabled;
  elGlobalLabel.textContent = state.enabled ? 'Ativo' : 'Pausado';
  elAds.checked = state.rulesets.ads;
  elPrivacy.checked = state.rulesets.privacy;
  elPopups.checked = state.rulesets.popups;
  elStreaming.checked = state.rulesets.streaming !== false;
  elScriptlets.checked = state.scriptletsEnabled;
  customTextarea.value = state.customRulesText || '';
  renderWhitelist(state.whitelist || []);
}

async function patchSettings(patch, toastMsg) {
  const res = await chrome.runtime.sendMessage({
    type: 'UPDATE_SETTINGS',
    patch,
  });
  if (res?.ok) {
    renderState(res.state);
    renderCustomErrors(res.customRuleErrors, res.customRulesCount);
    if (toastMsg) showToast(toastMsg);
  }
}

async function removeWhitelistDomain(domain) {
  const next = (currentState?.whitelist || []).filter((d) => d !== domain);
  await patchSettings({ whitelist: next }, `${domain} removido da whitelist`);
}

elGlobal.addEventListener('change', () =>
  patchSettings(
    { enabled: elGlobal.checked },
    elGlobal.checked ? '67-block ativado' : '67-block pausado globalmente',
  ),
);

for (const [el, key] of [
  [elAds, 'ads'],
  [elPrivacy, 'privacy'],
  [elPopups, 'popups'],
  [elStreaming, 'streaming'],
]) {
  el.addEventListener('change', () =>
    patchSettings({ rulesets: { [key]: el.checked } }, 'Camada de rede atualizada'),
  );
}

elScriptlets.addEventListener('change', () =>
  patchSettings(
    { scriptletsEnabled: elScriptlets.checked },
    elScriptlets.checked
      ? 'Defesa anti-adblock / pop-under ativada'
      : 'Defesa anti-adblock / pop-under desativada',
  ),
);

whitelistForm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const normalized = normalizeDomain(whitelistInput.value);
  if (!normalized) {
    whitelistError.textContent = 'Informe um domínio ou URL válida (ex.: exemplo.com).';
    whitelistError.classList.remove('hidden');
    return;
  }
  whitelistError.classList.add('hidden');
  whitelistInput.value = '';
  const next = [...new Set([...(currentState?.whitelist || []), normalized])];
  await patchSettings({ whitelist: next }, `${normalized} adicionado à whitelist`);
});

saveCustomBtn.addEventListener('click', () =>
  patchSettings(
    { customRulesText: customTextarea.value },
    'Regras personalizadas aplicadas',
  ),
);

async function init() {
  const res = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
  if (res?.ok) {
    renderState(res.state);
    renderCustomErrors(res.customRuleErrors, res.customRulesCount);
    renderMetadata(res.metadata);
  }
}

init();
