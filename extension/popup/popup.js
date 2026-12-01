const globalToggle = document.getElementById('global-toggle');
const globalStatusText = document.getElementById('global-status-text');
const siteDomainEl = document.getElementById('site-domain');
const siteToggleBtn = document.getElementById('site-toggle-btn');
const siteToggleLabel = document.getElementById('site-toggle-label');
const reloadBtn = document.getElementById('reload-btn');
const statNetworkEl = document.getElementById('stat-network');
const statPopundersEl = document.getElementById('stat-popunders');
const scriptletBadge = document.getElementById('scriptlet-badge');
const openOptionsBtn = document.getElementById('open-options-btn');

let activeTab = null;
let currentStats = null;

function render(stats) {
  currentStats = stats;
  globalToggle.checked = Boolean(stats.enabled);
  globalStatusText.textContent = stats.enabled ? 'Proteção ativa' : 'Pausado globalmente';
  globalStatusText.classList.toggle('paused', !stats.enabled);

  if (stats.isSpecialPage) {
    siteDomainEl.textContent = 'Página protegida do Chrome';
    siteToggleBtn.disabled = true;
    siteToggleBtn.className = 'power-btn';
    siteToggleLabel.textContent = 'Indisponível nesta página';
  } else {
    siteDomainEl.textContent = stats.domain || '—';
    siteToggleBtn.disabled = !stats.enabled;
    if (!stats.enabled) {
      siteToggleBtn.className = 'power-btn';
      siteToggleLabel.textContent = 'Bloqueador pausado';
    } else if (stats.isWhitelisted) {
      siteToggleBtn.className = 'power-btn whitelisted';
      siteToggleLabel.textContent = 'Pausado neste site (Whitelist)';
    } else {
      siteToggleBtn.className = 'power-btn active';
      siteToggleLabel.textContent = 'Protegido neste site';
    }
  }

  statNetworkEl.textContent =
    stats.networkBlocked === null ? '—' : String(stats.networkBlocked);
  statPopundersEl.textContent = String(stats.popundersBlocked || 0);

  const defenseOn = Boolean(stats.enabled && stats.scriptletsEnabled && !stats.isWhitelisted);
  scriptletBadge.textContent = defenseOn ? 'Anti-adblock ativo' : 'Anti-adblock pausado';
  scriptletBadge.classList.toggle('on', defenseOn);
}

async function refresh() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tab || null;

  const stats = await chrome.runtime.sendMessage({
    type: 'GET_TAB_STATS',
    tabId: activeTab?.id ?? -1,
    url: activeTab?.url || '',
  });
  if (stats?.ok) {
    render(stats);
  }
}

globalToggle.addEventListener('change', async () => {
  await chrome.runtime.sendMessage({
    type: 'TOGGLE_GLOBAL',
    enabled: globalToggle.checked,
  });
  if (activeTab && !currentStats?.isSpecialPage) {
    reloadBtn.classList.remove('hidden');
  }
  await refresh();
});

siteToggleBtn.addEventListener('click', async () => {
  if (!currentStats?.domain) return;
  await chrome.runtime.sendMessage({
    type: 'TOGGLE_SITE',
    domain: currentStats.domain,
  });
  reloadBtn.classList.remove('hidden');
  await refresh();
});

reloadBtn.addEventListener('click', async () => {
  if (activeTab?.id) {
    await chrome.tabs.reload(activeTab.id);
    window.close();
  }
});

openOptionsBtn.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

refresh();
