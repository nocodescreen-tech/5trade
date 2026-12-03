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
- `node frontend/build.js` : **PASS** (`app.js` 553 Ko, `reactbits.js` 84 Ko).
- `npm --prefix api audit --omit=dev` : **0 vulnérabilité**.
- `node api/verify.js` (`DATABASE_URL` factice JSON-mode) : **1 764 réussis / 0 échoué / 1 non testé** (dépendance externe absente).
- **Commandes Telegram V2 & Sécurité** (`telegram-commands.test.js`, `telegram-access.test.js`, `scheduled-telegram.test.js`, `v2-security-pentest.test.js`) : **10/10 PASS** (22 commandes lecture seule + `setMyCommands` + blocage mutations).
- **Sondes externes réelles (lecture seule, sans écriture ni ordre)** :
  - **PostgreSQL distant** : **PASS** (`db=5trade`, `schema_migrations = 2`).
  - **NVIDIA NIM** : **PASS** (`HTTP 200 OK` sur `nvidia/nemotron-3-ultra-550b-a55b`).
  - **SMTP Email** : **PASS** (`transporter.verify()` OK sur `smtp.gmail.com`).
  - **Calendrier économique TradingView** : **PASS** (`338` événements réels chargés via `loadMacroEvents`, heure `Africa/Kinshasa`).
  - **Deriv démo** : **BLOQUÉ temporairement** (`ws.derivws.com` HTTP 520 Cloudflare).
  - **Telegram live** : **NON CONFIGURÉ** (`TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` absents de `.env`).
- **Validation flux réel & charge soutenue (2026-12-03)** :
  - **Stratégie / Moteur sur flux réel `frxXAUUSD` (5m)** : **PASS** (`150` bougies réelles REST `offline: false`, `lastPrice: 3733.4`, `DecisionEngine.decider()` exécuté : `NO_TRADE` / `BLOCKED`, `executionPermission: false`, `15` OB, `43` FVG, OTE calculés).
  - **Charge HTTP soutenue (500 requêtes, 10 vagues × 50 concurrentes)** : **500/500 PASS** (`0` erreur, `900 ms`, `556 req/s`, `P50 = 1 ms`, `P95 = 1 ms`, `P99 = 1 ms`, delta RSS `+26.32 Mo`).
  - **CI Docker (`container-integration.yml`)** : étendu pour valider automatiquement `pg_dump` + restauration complète sur base jetable PostgreSQL 17 (`rc_restore`) et le smoke Playwright authentifié Desktop `1440×900` + Mobile `390×844` sur les **11 écrans clés** (dont `Market Radar`, `Signaux`, `Macro Kinshasa`, `Quant Lab`, `Risk Center`).
- **Validation visuelle authentifiée dans Chrome (serveur isolé JSON-mode)** :
  - **17 pages navigables (Terminal, Analyse, Ajouter, Stratégies, News, Pilote IA, Journal, Système + les 5 nouvelles pages V2 `Market Radar`, `Signaux`, `Macro Kinshasa`, `Quant Lab`, `Risk Center` + `Télémétrie V2`)** : **PASS** (aucun écran blanc, `GET /api/dynamic-risk?symbol=frxXAUUSD&tf=1h` HTTP 200, `POST /api/signals/evaluate` HTTP 200 avec `État : BLOCKED`, `R:R théorique niveaux : 2.00` et motifs `blocks`, `GET /api/system/metrics` HTTP 200).
  - **Command Palette (`Ctrl+K`)** : **PASS** (routes réparées et vérifiées : `Market Radar`, `Strategy Studio`, `Chat IA Pilote`, `Quant Lab & Backtest`).
  - **Thème `Clair` / `Sombre` + `PUT /api/preferences`** : **PASS** (HTTP 200 ; après suppression des surcharges sombres dans `frontend/terminal.css`, barre latérale, en-tête, cartes KPI, `DÉCISION DU MOTEUR` et `Liquidity Radar` basculent en thème clair ; reste un polissage mineur sur la bande `INSTRUMENTS ACTIFS (1)`, la barre `UT` et le contraste du prix courant).
  - **Console navigateur** : **PASS** (`0` erreur JS non gérée, `0` erreur HTTP 500 après correctif `frxXAUUSD`).
  - **Viewport Mobile `390×844`** : **INCONCLUSIVE** (fenêtre Chrome restée maximisée sous Windows ; à re-valider hors mode maximisé).
