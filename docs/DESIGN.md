# 67-block — Documento de Design (v1)

> **Status:** Design validado via `/brainstorming`  
> **Data:** 2026-12-01  
> **Plataforma:** Google Chrome (Manifest V3) — uso pessoal via Modo Desenvolvedor  
> **Stack:** Node.js (build/compilação de listas e testes) + JavaScript puro ES Modules (extensão)

---

## 1. Resumo do Entendimento

- **O que será construído:** Extensão de bloqueio de anúncios potente para Google Chrome (Manifest V3), chamada **67-block**, combinando bloqueio de rede em larga escala com defesa ativa contra scripts anti-adblock e pop-unders.
- **Por que existe:** Entregar proteção agressiva contra anúncios, rastreadores, pop-ups, pop-unders e avisos de "desative seu adblock", com controle total sobre listas e regras personalizadas.
- **Para quem é:** Uso pessoal e local, instalada no Chrome via Modo Desenvolvedor (`Carregar sem compactação`).
- **Funcionalidades centrais (v1):**
  - Bloqueio de rede nativo usando listas consolidadas (**EasyList**, **EasyPrivacy**, **Peter Lowe** e **uBlock Popups/Badware/Unbreak**) compiladas para rulesets estáticos MV3.
  - Defesa ativa contra anti-adblock e pop-unders/click-hijacking executada no `MAIN` world.
  - Popup limpo em PT-BR (toggle global, toggle por site, contador da aba atual) e Página de Opções (whitelist, toggle por ruleset/scriptlets, editor de regras personalizadas e metadados do último build).
  - Script local Node.js (`npm run update-lists`) para baixar, compilar e validar listas sob demanda.
- **Restrições-chave:** 100% compatível com Chrome Manifest V3, respeitando os limites do `declarativeNetRequest`, sem tráfego de rede em segundo plano em tempo de execução.
- **Não-objetivos explícitos (fora da v1):**
  - Adequação ou publicação na Chrome Web Store.
  - Bypass dedicado a players de streaming/YouTube.
  - Filtros cosméticos extensos, remoção de avisos de cookies ou Seletor Visual de Elementos (Element Picker).
  - Logger/inspetor de rede em tempo real por aba.

---

## 2. Premissas e Requisitos Não-Funcionais

| Dimensão | Premissa / Requisito |
|---|---|
| **Desempenho** | Bloqueio de rede executado em C++ pelo motor `declarativeNetRequest` do Chrome; Service Worker orientado a eventos (sem polling contínuo); scriptlets leves e sem impacto perceptível na renderização. |
| **Escala** | 1 usuário (uso pessoal); orçamento seguro de até **300.000 regras estáticas** somadas (teto do Chrome: 330.000) + até **30.000 regras dinâmicas** para whitelist e filtros personalizados. |
| **Segurança e Privacidade** | 100% offline/local em tempo de execução — zero telemetria, zero analytics e zero requisições externas pela extensão. Downloads ocorrem exclusivamente no script local `npm run update-lists`. |
| **Confiabilidade / Compatibilidade** | Equilíbrio entre potência de bloqueio e estabilidade de navegação (preservando logins/OAuth/checkouts), com desativação por domínio em 1 clique no Popup. |
| **Manutenção** | Repositório local em `e:\projetos\67-block`; atualização de listas sob demanda executando `npm run update-lists` e recarregando a extensão em `chrome://extensions`. |
| **Idioma** | Interface do usuário em Português (PT-BR). |

---

## 3. Registro de Decisões (Decision Log)

| ID | Decisão | Alternativas consideradas | Justificativa |
|---|---|---|---|
| **D1** | Nome do projeto e extensão: `67-block` | Nomes genéricos | Definido pelo usuário |
| **D2** | Distribuição local via Modo Desenvolvedor | Chrome Web Store / Open-source | Máxima flexibilidade de permissões (incluindo `declarativeNetRequestFeedback` para contagem exata por aba) e manutenção simples |
| **D3** | Escopo v1 focado em Rede + Anti-adblock/Pop-unders + Popup/Opções | Incluir YouTube, filtros cosméticos, Element Picker, Logger | Manter v1 potente, focada e sem complexidade prematura (YAGNI) |
| **D4** | Build local sob demanda em Node.js (`update-lists`) | Atualização em background via Alarms / Manual | Aproveita o limite completo de regras estáticas MV3 (~300k+) mantendo a extensão 100% offline em runtime |
| **D5** | Opção A: Compilador ABP consolidado no build (`@adguard/tsurlfilter`) + Extensão em JS puro ES Modules | Full TypeScript + bundler / Conversor próprio sem dependências | Combina fidelidade industrial na conversão EasyList/EasyPrivacy (incluindo `$third-party`, `$domain`, `$script`, `@@`) com ciclo de edição imediato na extensão |
| **D6** | Separação em 3 rulesets estáticos (`ads`, `privacy`, `popups`) | Ruleset monolítico único | Permite ligar/desligar categorias individualmente nas Opções e facilita depuração |
| **D7** | Hierarquia explícita de prioridades DNR (`1–99` estáticas, `1000` custom block, `2000` custom allow, `10000` whitelist) | Prioridade plana | Evita conflitos entre exceções das listas, filtros do usuário e liberação total por site |
| **D8** | Injeção dinâmica de scriptlets via `chrome.scripting.registerContentScripts` (`world: "MAIN"`, `document_start`) com `excludeMatches` | `content_scripts` estáticos no `manifest.json` | Garante zero código injetado em sites na whitelist ou quando pausado globalmente, antes de qualquer script anti-adblock da página |
| **D9** | Badge via `displayActionCountAsBadgeText` + contagem no Popup via `getMatchedRules` + contador de pop-unders | Contagem manual via listeners pesados | Custo quase nulo de CPU no badge e precisão exata por aba no Popup aproveitando o Modo Desenvolvedor |

---

## 4. Design Final

### 4.1 Estrutura de Diretórios

```text
e:\projetos\67-block\
├── package.json                  # Scripts (update-lists, test) e dependências de build
├── docs/
│   └── DESIGN.md                 # Este documento de design
├── scripts/
│   ├── sources.json              # Definição das fontes de listas e orçamentos de regras
│   └── update-lists.mjs          # Pipeline de download, conversão ABP→DNR e validação MV3
├── tests/                        # Suíte automatizada (node:test)
└── extension/                    # Pasta carregada diretamente em chrome://extensions
    ├── manifest.json             # Manifest V3
    ├── icons/                    # Ícones 16, 32, 48, 128px
    ├── rulesets/                 # Gerados pelo build (ads.json, privacy.json, popups.json, metadata.json)
    ├── background/
    │   ├── sw.js                 # Service Worker principal (eventos, sincronização, mensagens)
    │   ├── dnr-manager.js        # Regras dinâmicas (whitelist + custom rules) e rulesets estáticos
    │   ├── rule-parser.js        # Parser leve para regras personalizadas do usuário
    │   └── scriptlet-manager.js  # Registro dinâmico de scriptlets MAIN world + excludeMatches
    ├── content/
    │   ├── popunder-guard.js     # Proteção contra window.open abusivo, pop-unders e click-hijacking (MAIN)
    │   ├── anti-adblock.js       # Stubs benignos e defuse seletivo de detectores anti-adblock (MAIN)
    │   └── bridge.js             # Ponte mínima ISOLATED world para reportar pop-unders bloqueados ao SW
    ├── popup/
    │   ├── popup.html
    │   ├── popup.css
    │   └── popup.js
    └── options/
        ├── options.html
        ├── options.css
        └── options.js
```

### 4.2 Permissões do `manifest.json`

- `declarativeNetRequest`: motor de bloqueio de rede estático e dinâmico.
- `declarativeNetRequestFeedback`: disponível em extensões carregadas sem compactação (Modo Desenvolvedor) para consulta exata `getMatchedRules({ tabId })`.
- `storage`: persistência de configurações, whitelist e regras personalizadas em `chrome.storage.local`.
- `scripting`: registro dinâmico dos scriptlets em `world: "MAIN"` com `excludeMatches`.
- `tabs`: identificação do domínio da aba ativa no Popup.
- `host_permissions`: `["<all_urls>"]`.

### 4.3 Pipeline de Listas (`scripts/update-lists.mjs`)

1. **Fontes (`scripts/sources.json`):**
   - **`ads`**: EasyList.
   - **`privacy`**: EasyPrivacy + Peter Lowe's Ad and Tracking Server List.
   - **`popups`**: uBlock Filters (Popups, Badware Risks e Unbreak).
2. **Download e Resiliência:** baixa cada lista via `fetch` (Node 18+ nativo), salvando cache local em `.cache/lists/` para permitir rebuild offline ou fallback em caso de falha temporária de rede.
3. **Conversão e Sanitização:**
   - Filtra apenas regras de rede compatíveis com DNR via `@adguard/tsurlfilter` (`DeclarativeFilterConverter`), ignorando regras puramente cosméticas (`##`, `#@#`).
   - Aplica deduplicação e renumeração determinística de IDs.
   - **Guarda de Limites MV3:**
     - Orçamento total somado ≤ **300.000 regras estáticas** (limite Chrome: 330.000).
     - Orçamento de `regexFilter` ≤ **950 por ruleset** (limite Chrome: 1.000) e descarte de regexes inválidas/muito complexas para RE2.
     - Validação estrutural básica de cada regra antes de gravar o JSON (evitando que uma regra malformada invalide o ruleset inteiro no Chrome).
4. **Metadados (`extension/rulesets/metadata.json`):** grava timestamp ISO, contagem de regras por ruleset, total geral e quantidade de regras descartadas/ignoradas.

### 4.4 Hierarquia de Prioridades DNR

| Prioridade | Origem | Tipo | Ação |
|---|---|---|---|
| `1–99` | Rulesets estáticos (`ads`, `privacy`, `popups`) | Estática | `block` / `allow` (exceções `@@` preservadas) |
| `1000` | Regras personalizadas do usuário | Dinâmica | `block` |
| `2000` | Exceções personalizadas (`@@`) do usuário | Dinâmica | `allow` |
| `10000` | Whitelist por domínio (`example.com`) | Dinâmica | `allowAllRequests` (`main_frame`, `sub_frame`) |

Quando o interruptor global está **desativado**, o `dnr-manager.js` desativa todos os rulesets estáticos via `updateEnabledRulesets`, remove as regras dinâmicas de bloqueio e o `scriptlet-manager.js` desregistra os scriptlets.

### 4.5 Defesa Ativa contra Anti-Adblock e Pop-unders (`MAIN` World)

- **Registro:** `chrome.scripting.registerContentScripts` com `id: "67block-main-defense"`, `matches: ["http://*/*", "https://*/*"]`, `excludeMatches` derivado da whitelist (`*://domain/*` e `*://*.domain/*`), `runAt: "document_start"`, `world: "MAIN"`, `allFrames: true`.
- **`popunder-guard.js`:**
  - Envolve `window.open` com rastreamento de gesto legítimo do usuário e análise do destino/comportamento: bloqueia aberturas sem interação recente, bloqueia técnicas de pop-under (`.blur()` na janela aberta / `.focus()` na janela mãe, `about:blank` seguido de navegação externa suspeita) e neutraliza redirecionamentos de anúncios, preservando fluxos legítimos (mesma origem, OAuth/SSO conhecidos, cliques reais em links `<a>`).
  - Envolve `EventTarget.prototype.addEventListener` em `window`/`document` para neutralizar *click-hijacking* associado a overlays invisíveis (`position: fixed`, cobertura quase total da viewport, `opacity: 0`, `z-index` extremo).
  - Dispara um evento interno (`CustomEvent` / `postMessage` com token não previsível) capturado pelo `bridge.js` (`ISOLATED` world) apenas para incrementar o contador de pop-unders neutralizados na aba.
- **`anti-adblock.js`:**
  - Define stubs seguros e não intrusivos esperados por detectores comuns (`canRunAds = true`, `isAdBlockActive = false`, stub de `adsbygoogle`, stubs de `blockAdBlock` / `fuckAdBlock` executando callbacks de "não detectado" e neutralizando callbacks de detecção).
  - Envolve `setTimeout` e `setInterval` para *defuse* cirúrgico apenas quando o callback contém assinaturas explícitas de detectores conhecidos (`fuckAdBlock`, `blockAdBlock`, `detectAdBlock`, `admiral`), preservando 100% dos timers normais.
- **Segurança de Execução:** cada módulo roda em IIFE fechada, usa `Object.defineProperty` com `try/catch` e não polui o escopo global com marcas detectáveis.

### 4.6 Fluxo de Dados, UI e Edge Cases

- **Estado persistente (`chrome.storage.local`):**
  ```json
  {
    "enabled": true,
    "rulesets": { "ads": true, "privacy": true, "popups": true },
    "scriptletsEnabled": true,
    "whitelist": [],
    "customRulesText": ""
  }
  ```
- **Sincronização:** toda mutação passa pelo Service Worker (`sw.js`), que aplica mudanças atomicamente no DNR e no `chrome.scripting` e retorna o novo estado para a UI.
- **Popup (`popup/`):**
  - Domínio da aba ativa + botão grande "Ativo / Pausado neste site" (atualiza whitelist e exibe botão opcional "Recarregar aba").
  - Interruptor global do 67-block.
  - Contadores da aba atual: bloqueios de rede (`getMatchedRules`) + pop-unders neutralizados.
  - Botão para abrir a Página de Opções.
- **Opções (`options/`):**
  - Toggles dos 3 rulesets (`ads`, `privacy`, `popups`) e da proteção anti-adblock/pop-under.
  - Lista interativa de domínios na whitelist (adicionar/remover).
  - Editor de regras personalizadas com sintaxe amigável (`||dominio.com^`, `@@||site.com^`, `/ads/banner*`, comentários `!`) e relatório de erros por linha sem perder regras válidas.
  - Card de status das listas (`metadata.json`: última atualização e total de regras por categoria).
- **Edge Cases tratados:**
  - Service Worker adormecido: nenhuma regra ou configuração depende de memória volátil; inicialização segura via `onInstalled`, `onStartup` e leitura sob demanda de `chrome.storage.local`.
  - Páginas protegidas (`chrome://`, `edge://`, `about:`, Chrome Web Store): Popup desativa o botão "neste site" e exibe aviso informativo.
  - Limite de 30.000 regras dinâmicas: o `dnr-manager.js` valida o teto antes de chamar `updateDynamicRules` e reporta erro amigável na UI se ultrapassado.
  - Normalização de domínios na whitelist: aceita `https://www.exemplo.com/teste`, normaliza para `exemplo.com` e evita duplicatas.

### 4.7 Estratégia de Testes

1. **Testes Automatizados (`npm test` com `node:test` nativo):**
   - `rule-parser.test.mjs`: sintaxe válida/inválida de regras personalizadas, prioridades, exceções `@@`, comentários e limites.
   - `dnr-manager.test.mjs`: cálculo de prioridades, geração de regras de whitelist (`allowAllRequests`) e normalização de domínios.
   - `update-lists.test.mjs`: verificação de orçamentos MV3 (regras totais e `regexFilter`), integridade do JSON gerado e `metadata.json`.
   - `scriptlets.test.mjs`: testes unitários em sandbox simulando `window.open` (legítimo vs pop-under), stubs anti-adblock e defuse seletivo de `setTimeout`.
2. **Validação Manual no Chrome:**
   - Carregar `e:\projetos\67-block\extension` em `chrome://extensions` (Modo Desenvolvedor).
   - Confirmar zero erros no console do Service Worker e rulesets carregados.
   - Testar pontuação em `adblock-tester.com` e `d3ward.github.io/toolz/adblock`.
   - Testar whitelist 1 clique, regras personalizadas, toggle global, bloqueio de pop-under e preservação de popups legítimos.

---

## 5. Riscos Conhecidos e Mitigações

| Risco | Impacto | Mitigação |
|---|---|---|
| **Quebra de popups legítimos** (ex.: login Google/OAuth, bancos, pagamentos) | Alto na usabilidade | Heurística conservadora no `popunder-guard.js` (permite cliques diretos e origens legítimas) + whitelist em 1 clique no Popup + toggle separado de scriptlets nas Opções. |
| **Chrome rejeitar um ruleset inteiro por 1 regra inválida** | Alto (zera a proteção daquele ruleset) | Conversor maduro (`@adguard/tsurlfilter`) + validação pós-conversão no `update-lists.mjs` (checando teto de regras, teto de regex e campos obrigatórios) + testes automatizados antes de carregar. |
| **Anti-adblocks ofuscados ou específicos de um domínio** | Médio | Cobertura ampla dos detectores mais comuns na v1 + arquitetura modular em `extension/content/` permitindo adicionar novos defusers facilmente em versões futuras. |
| **Falha de rede ao atualizar listas no `update-lists`** | Baixo | Cache local das listas baixadas anteriormente em `.cache/lists/` para fallback seguro sem sobrescrever rulesets válidos em caso de erro. |
| **Limitação de `getMatchedRules` fora do Modo Desenvolvedor** | Baixo (uso pessoal é Modo Desenvolvedor) | Fallback automático: se `getMatchedRules` não estiver disponível, o badge nativo (`displayActionCountAsBadgeText`) continua funcionando sem erro e o Popup degrada graciosamente. |
