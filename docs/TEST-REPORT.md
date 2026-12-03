# 5TRADE PRO V2.0 — Rapport de Tests

Date : 2026-12-03  
Branche : `refactor/5trade-pro-v2`

## 1. Résultats de référence (Baseline)

- `node frontend/build.js` : **PASS** (`app.js` 548 Ko, `reactbits.js` 84 Ko)
- `node --test api/tests/*.test.js` : 147 PASS / 11 FAIL / 4 SKIP avant correctif CRLF Windows.

## 2. Correctifs appliqués

- `api/tests/knowledge-description.test.js` : normalisation `\r\n -> \n` pour compatibilité Windows.
- `api/verify.js` : ajout de `connect_timeout: 5` sur la sonde PostgreSQL pour éviter les blocages infinis.

## 3. Résultats après correctifs et ajouts V2.0

- `node --test api/tests/*.test.js` : **193+ PASS / 0 FAIL / 1 SKIP en CI** (0 régression ; les tests ignorés correspondent uniquement aux sondes externes optionnelles).
  - Nouvelles suites V2.0 intégrées et validées :
    - `v2-server-boot.test.js` (démarrage réel `api/server.js` + `/health` + `SIGTERM`)
    - `v2-http-e2e.test.js` (serveur Express réel, 401 auth, `X-Request-ID`, latences 2–6 ms)
    - `v2-security-pentest.test.js` (pentest contrôlé : 401, 403 ordres réels, XSS/SQLi/Path Traversal, injection de prompt)
    - `db-migrator.test.js` (3/3)
    - `job-queue.test.js` (6/6 : fencing `lease_token`, `reapExpired`, `createJobWorker`)
    - `v2-core-engines.test.js` (3/3)
    - `v2-ai-macro.test.js` (3/3)
    - `v2-signal-preferences.test.js` (3/3)
    - `v2-quant-metrics.test.js` (2/2)
    - `v2-smc-mtf.test.js` (4/4 : BOS/CHoCH, BSL/SSL sweeps, Order Blocks, FVG/Inverse FVG, OTE, MTF zéro look-ahead)
    - `v2-notifications-journal.test.js` (2/2)
    - `v2-frontend-modules.test.js` (2/2)
    - `v2-radar-telemetry.test.js` (3/3)
    - `v2-live-wiring.test.js` (1/1)
    - `v2-decision-integration.test.js` (1/1 : `DecisionEngine.decider()` / `deciderStream()` avec `smcZones`, `canonicalSignal`, et blocage `killSwitch: true` → `NO_TRADE` + `BLOCKED`)
- `node frontend/build.js` : **PASS** (`app.js` 550 Ko, `reactbits.js` 84 Ko).
- `npm --prefix api audit --omit=dev` : **0 vulnérabilité**.
- `node api/verify.js` (`DATABASE_URL` factice JSON-mode) : **1 762 réussis / 0 échoué / 1 non testé** (dépendance externe absente).
- **Validation visuelle authentifiée dans Chrome (serveur isolé JSON-mode)** :
  - **8 écrans authentifiés (Terminal, Analyse, Ajouter, Stratégies, News, Pilote IA, Journal, Système)** : **PASS** (aucun écran blanc, aucun débordement horizontal en desktop maximisé).
  - **Command Palette (`Ctrl+K`)** : **PASS** (recherche `Quant` → navigation vers `Quant Lab & Backtest`).
  - **Thème `Clair` / `Sombre` + `PUT /api/preferences`** : **PASS** (HTTP 200 ; après suppression des surcharges sombres dans `frontend/terminal.css`, barre latérale, en-tête, cartes KPI, `DÉCISION DU MOTEUR` et `Liquidity Radar` basculent en thème clair ; reste un polissage mineur sur la bande `INSTRUMENTS ACTIFS (1)`, la barre `UT` et le contraste du prix courant).
  - **Console navigateur** : **PASS** (0 erreur JS non gérée).
  - **Viewport Mobile `390×844`** : **INCONCLUSIVE** (fenêtre Chrome restée maximisée sous Windows ; à re-valider hors mode maximisé).
