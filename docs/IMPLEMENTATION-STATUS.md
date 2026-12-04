# 5TRADE PRO V2.0 — Statut d'Implémentation

Dernière mise à jour : 2026-12-03  
Branche : `main` (PR #31 `db2a4a3` et PR #32 `5ca42f5` fusionnées)  

## Progression globale (recalculée strictement après audit de contrôle)

- **Modules câblés dans le runtime réel (`server.js` / `db.js` / `request-context.js` / `DecisionEngine.js`)** :
  - `api/db/migrator.js` → exécuté automatiquement dans `DB.init()` sur PostgreSQL (`api/core/db.js`)
  - `api/http/metrics.js` → câblé sur chaque requête API non-IA dans `api/http/request-context.js` et exposé via `GET /api/system/metrics` & `GET /api/system/health`
  - `api/ai/model-registry.js` → instancié depuis `NVIDIA_MODELS` dans `api/server.js` et exposé sur `/api/system/metrics` & `/api/system/health`
  - `api/strategy-engine/quarantine.js` → câblé dans `PUT /api/knowledge/:id` (`api/server.js`) pour bloquer tout contenu contenant du code exécutable arbitraire
  - `api/controllers/preferences.js` → câblé sur `GET/PUT /api/preferences` (`api/server.js`) et documenté dans `api/http/openapi.json`
  - `api/risk/risk-guard.js`, `api/engine/signal-lifecycle.js`, `api/engine/smc-zones.js` → câblés dans `DecisionEngine.decider()` & `deciderStream()` (`api/engine/DecisionEngine.js`), avec remontée de `canonicalState` et `smcSummary` dans le panneau Live (`frontend/src/app.jsx`) et contrôle `v2-decision-integration.test.js`
  - `frontend/src/components/v2-floating-bar.js` → composant `V2FloatingBar` extrait hors de `frontend/src/app.jsx` et chargé dans `frontend/index.html`
  - `frontend/src/pages/market-radar-page.js`, `signals-center-page.js`, `macro-center-page.js`, `patterns-page.js`, `quant-lab-page.js`, `risk-center-page.js` + onglet `Télémétrie V2` dans `OperationsCenter` → **6 pages métier V2 dédiées** câblées dans `NAV`, `WorkstationNav` (**18 pages totales**) et `SPA_WORKSPACE_ROUTES` / `ROUTE_TO_TAB` (`Ctrl+K` + `Entrée`)
  - `api/queues/job-queue.js`, `api/engine/mtf-alignment.js`, `api/engine/quant-metrics.js`, `api/engine/market-radar.js`, `api/market-intelligence/macro-policy.js`, `api/delivery/notification-policy.js`, `api/services/journal-analytics.js`, `api/delivery/telegram-commands.js` → câblés dans `api/routes/v2.js`, `api/routes/alerts.js` et consommés par les pages dédiées V2 et les 22 commandes Telegram
  - `frontend/src/i18n/translations.js`, `frontend/src/services/api-client.js`, `frontend/src/features/command-palette.js` → chargés dans `frontend/index.html` et raccordés à l'interface
- **Module utilitaire testé unitairement (abstraction de contrat)** :
  - `api/data-engine/provider-interface.js` (contrat d'interface fournisseur testé par `v2-core-engines.test.js`)
- **Avancement réel honnête (critères d'acceptation intégrés + validés)** : **`NOT_READY_FOR_PRODUCTION`** — `DecisionEngine.decider()` / `deciderStream()` raccorde `risk-guard.js`, `signal-lifecycle.js` et `smc-zones.js` ; **18 pages navigables** (dont `Market Radar`, `Signaux`, `Macro Kinshasa`, `Motifs & Patterns`, `Quant Lab`, `Risk Center` et `Télémétrie V2`) vérifiées en Desktop `1440×900` et Mobile `390×844` (Playwright CI + Chrome authentifié, 0 erreur JS, 0 débordement) ; `Ctrl+K` (`Entrée` + routes SPA), sélecteur `FR / EN` et thème `Clair`/`Sombre` polis ; **22 commandes Telegram** lecture seule + `setMyCommands` + `setWebhook` + mode polling local persistant ; calendrier économique TradingView (**338 événements réels**), PostgreSQL distant (`db=5trade`, 2 migrations), sauvegarde/restauration chiffrée Cloudflare R2 (`pg-backup-r2.yml`), NVIDIA NIM (`HTTP 200`) et SMTP Gmail vérifiés. Restent ouverts : Deriv démo (Cloudflare 520), Telegram live sur Hostless, charge prolongée staging et validation quantitative OOS (`docs/BLOCKERS.md`).
- **Ordres réels Deriv** : DÉSACTIVÉS (bloqué explicitement)
- **Production (`main`)** : NON TOUCHÉE

## Journal par lot

### Lot 07 & Préférences — Signal Engine Canonique & Contrôleur Préférences
- **Statut** : `TESTED`
- **Tâches terminées** :
  - `api/engine/signal-lifecycle.js` : états canoniques (`WAITING`/`BUY`/`SELL`/`BLOCKED`/`EXPIRED`/`INVALIDATED`), séparation biais vs permission d'exécution, validation stricte Entry/SL/TP1/TP2/TP3 et R:R, déduplication et expiration
  - `api/controllers/preferences.js` : validation et persistance des préférences utilisateur (`XAUUSD` par défaut, marchés secondaires explicites, profil MTF H1/M30/M5, thème, langue, fuseau Kinshasa)
- **Tests exécutés** :
  - `node --test api/tests/v2-signal-preferences.test.js` : **3 PASS / 0 FAIL**

### Lots 17 à 25 — Design System 5TRADE PRO V2.0 & Campagne QA
- **Statut** : `TESTED`
- **Tâches terminées** :
  - `frontend/design-tokens.css` & `frontend/terminal.css` : suppression des surcharges sombres codées en dur + polissage thème clair (`Prix actuel`, bande `Instruments actifs`, barre `STRUCTURE & FLUX`)
  - `frontend/src/components/v2-floating-bar.js` : extraction du composant `V2FloatingBar` (`Ctrl+K` + toggle `Clair`/`Sombre`)
  - `frontend/src/pages/*.js` : 6 pages V2 dédiées (`Market Radar`, `Signaux`, `Macro Kinshasa`, `Motifs & Patterns`, `Quant Lab`, `Risk Center`) + onglet `Télémétrie V2` + routes SPA `api/server.js` + commandes/webhook/polling Telegram dans `Alertes` (total **18 pages navigables**)
  - Validation Playwright CI (`tools/rc-browser-smoke.cjs`) Desktop `1440×900` + Mobile `390×844` sur les **18/18 pages** (`0` débordement horizontal, `0` erreur JS) + cycle `pg_dump`/restore PostgreSQL 17 en CI (`container-integration`) + sauvegarde chiffrée R2 (`pg-backup-r2.yml`)
  - `node frontend/build.js` : compilation vérifiée sans régression
  - `npm --prefix api audit --omit=dev` : **0 vulnérabilité**
- **Tâches externes restantes (hors code local, voir `docs/BLOCKERS.md`)** :
  - Sonde Deriv démo (Cloudflare HTTP 520 temporaire sur `ws.derivws.com`)
  - Configuration des secrets Telegram (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `TELEGRAM_WEBHOOK_SECRET`) et test sur le bot réel
  - Envoi réel d'un email de bout en bout et test de charge prolongée sur Hostless staging

### Lots 09 à 16 — Cerveau IA Central (Model Registry & Circuit Breaker) & Macro Engine
- **Statut** : `TESTED`
- **Tâches terminées** :
  - `api/ai/model-registry.js` : sélection par capacité sur modèles configurés, circuit breaker par modèle (`closed`/`open`/`half-open`), détecteur d'injection de prompt (blocage contournement Risk Engine / ordres réels)
  - `api/market-intelligence/macro-policy.js` : filtrage des événements vérifiables affectant `XAUUSD`, affichage heure de Kinshasa (`Africa/Kinshasa`), fenêtre de restriction configurable et signalement explicite d'indisponibilité
- **Tests exécutés** :
  - `node --test api/tests/v2-ai-macro.test.js` : **3 PASS / 0 FAIL**

### Lots 03 à 08 — Market Data Interface, Quarantaine Stratégies & Risk Guard
- **Statut** : `TESTED`
- **Tâches terminées** :
  - `api/data-engine/provider-interface.js` : interface fournisseur commune, XAUUSD par défaut, liste blanche stricte des instruments, cache borné, distinction `isCached` vs `isRealtime`, mesure de latence et fraîcheur
  - `api/strategy-engine/quarantine.js` : cycle de vie `DRAFT`/`QUARANTINED`/`TESTED`/`VALIDATED`/`ACTIVE`/`ARCHIVED`, mise en quarantaine des stratégies vides/invalides et rejet des motifs de code exécutable arbitraire
  - `api/risk/risk-guard.js` : garde-fou indépendant de l'IA (kill switch, données périmées, contrat inconnu, plafonds journalier/hebdomadaire, max positions, cooldown après pertes)
- **Tests exécutés** :
  - `node --test api/tests/v2-core-engines.test.js` : **3 PASS / 0 FAIL**

### Lot 01 & Lot 02 — Architecture Backend, OpenAPI, Migrations Versionnées & File Persistante
- **Statut** : `TESTED`
- **Tâches terminées** :
  - `api/http/openapi.json` : ajout des contrats actifs `/api/openapi.json`, `/api/strategies`, `/api/trades`, `/api/trades/stats`, `/api/trades/{id}`
  - `api/db/migrator.js` : moteur de migrations PostgreSQL versionnées (`schema_migrations`), empreinte SHA-256, verrou `pg_advisory_xact_lock` et blocage par défaut des instructions destructives
  - `api/db/migrations/001-v2-core-tables.sql` : tables additives `schema_migrations`, `user_preferences`, `strategy_quarantine`, `background_jobs`, `economic_events`, `system_events`
  - `api/queues/job-queue.js` : file de tâches persistante avec `idempotency_key`, leases et retry exponentiel
  - Audit dépendances production : 0 vulnérabilité
- **Tests exécutés** :
  - `node --test api/tests/db-migrator.test.js api/tests/job-queue.test.js` : **5 PASS / 0 FAIL**
- **Tâches restantes** :
  - Continuer l'extraction des contrôleurs de `api/server.js` (stratégies, préférences, marché)
  - Tester la restauration complète sur une base PostgreSQL jetable en staging

### Audit initial, Documentation & Phase 0 (bloc 1)
- **Statut** : `VALIDATED`
- **Tâches terminées** :
  - Synchronisation sur `refactor/5trade-pro-v2` (`1003a5a`)
  - Création des 11 documents de référence dans `docs/`
  - Correction `api/core/db.js` : sérialisation par fichier et gestion `EPERM/EBUSY` sur `writeJSON` (atomicité concurrente Windows/Linux)
  - Correction `api/tests/knowledge-description.test.js` : normalisation CRLF/LF
  - Correction `api/verify.js` : `connect_timeout: 5` sur la sonde PostgreSQL
  - Suppression des artefacts morts confirmés (`capture-graphique-zones.png`, `frontend/prototype-redesign.html`)
- **Tests exécutés** :
  - `node frontend/build.js` : PASS
  - `node --test api/tests/*.test.js` : **158 PASS / 0 FAIL / 4 SKIP** (162 total)
- **Anomalies résolues** : AUD-01, AUD-02, AUD-03, bug concurrence `writeJSON` Windows
- **Anomalies restantes** : AUD-04 à AUD-07 (Lots 01+)
- **Dépendances externes** : PostgreSQL distant (injoignable depuis cet environnement local), clés NVIDIA/Deriv/Telegram à vérifier sur staging.
- **Blocages** : Aucun blocage pour poursuivre la modularisation backend et les moteurs.
