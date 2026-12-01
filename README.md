# 67-block

Bloqueador potente de anúncios, rastreadores, pop-unders e anti-adblock para **Google Chrome (Manifest V3)**, construído para uso pessoal via Modo Desenvolvedor.

## Recursos

- **Bloqueio de rede nativo MV3 (`declarativeNetRequest`):**
  - `ads.json`: EasyList + uBlock Filters (Ads)
  - `privacy.json`: EasyPrivacy + Peter Lowe's List + uBlock Privacy
  - `popups.json`: uBlock Badware/QuickFixes/Unbreak + curadoria 67-block contra redes de pop-under e scripts anti-adblock
- **Defesa ativa no `MAIN` world (`chrome.scripting.registerContentScripts`):**
  - Bloqueio inteligente de `window.open` abusivo, pop-unders e overlays transparentes de *click-hijacking* (preservando logins OAuth/pagamentos e cliques legítimos).
  - Neutralização de detectores anti-adblock comuns (`BlockAdBlock`, `FuckAdBlock`, `Admiral`, stubs `canRunAds`/`adsbygoogle` e *defuse* seletivo de timers).
  - Exclusão automática de sites na whitelist via `excludeMatches` (zero código injetado em sites liberados).
- **Interface limpa em PT-BR:**
  - **Popup:** interruptor global, pausa/whitelist em 1 clique por site, contador da aba atual (rede + pop-unders) e botão de recarregar aba.
  - **Página de Opções:** toggles independentes por camada, gerenciamento de whitelist, editor de regras personalizadas (DNR dinâmico com validação por linha) e status das listas compiladas.
- **100% offline em tempo de execução:** zero telemetria e zero chamadas externas pela extensão.

## Como instalar no Google Chrome

1. Abra `chrome://extensions` no Google Chrome.
2. Ative o **Modo do desenvolvedor** (canto superior direito).
3. Clique em **Carregar sem compactação** (*Load unpacked*).
4. Selecione a pasta:
   `e:\projetos\67-block\extension`

## Como atualizar as listas de filtros

No PowerShell (na pasta `e:\projetos\67-block`):

```powershell
npm.cmd run update-lists
```

Depois, clique no ícone de **Recarregar** da extensão **67-block** em `chrome://extensions`.

## Testes e Verificação

```powershell
npm.cmd run verify
```

Executa toda a suíte de testes unitários (`node:test`) e a validação estrutural da extensão (`manifest.json`, sintaxe JS e limites do Chrome MV3 nos rulesets compilados).
