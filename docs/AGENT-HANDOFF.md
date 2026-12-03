# 5TRADE PRO V2.0 — Agent Handoff (Release Candidate)

- **Branche active** : `refactor/5trade-pro-v2` (PR #31)
- **Production (`main`)** : **NON TOUCHÉE** (aucune fusion, aucun déploiement, `.env` préservé, ordres réels Deriv bloqués `403`).
- **Verdict Release Candidate** : **`NOT_READY_FOR_PRODUCTION`** (voir `docs/PRO-RELEASE-CANDIDATE.md`).
- **État des 3 pipelines CI** :
  - Sur `64ccd6a` : **3/3 AU VERT** (`verifier` `#47221056969`, `dependency-security` `#47221056923`, `container-integration` `#47221056893` incluant `pg_dump`/restore PostgreSQL 17 et Playwright Desktop `1440×900` + Mobile `390×844`). Tout nouveau commit poussé doit à nouveau passer ces 3 workflows.
- **Routeurs modulaires extraits hors de `api/server.js` (10 routeurs, `server.js` < 5 000 lignes)** :
  - `api/routes/v2.js`, `api/routes/deriv.js`, `api/routes/accounts.js`, `api/routes/exports.js`, `api/routes/analytics.js`, `api/routes/instruments.js`, `api/routes/push.js`, `api/routes/documents.js`, `api/routes/backup-scan.js`, `api/routes/search.js`.
- **Moteurs V2.0 câblés dans le runtime réel** :
  - Migrations PostgreSQL versionnées (`001` + `002`) dans `DB.init()`
  - File persistante + `createJobWorker` + `lease_token` fencing + `reapExpired` démarré post-`DB.init()` et arrêté dans `lifecycle.attach`
  - Signal Engine fail-closed (`POST /api/signals/evaluate` sans confiance aux flags client) + intégration directe dans `DecisionEngine.decider()`/`deciderStream()` (`canonicalSignal` + `canonicalState` dans le panneau Live)
  - Module 05 SMC/ICT consolidé (BOS/CHoCH, BSL/SSL sweeps, Order Blocks, FVG/Inverse FVG, OTE sans look-ahead) + intégration directe dans `DecisionEngine.decider()`/`deciderStream()` (`smcZones` + `smcSummary` dans le panneau Live)
  - Risk Guard (`manual_journal` vs `broker_execution` dans `trade-journal.js`, et garde-fou `evaluateRiskGuard` dans `DecisionEngine.decider()` sans contournement de `killSwitch` ou `risque.ok === false`)
  - AI Model Registry & Circuit Breaker câblés dans `appelNvidia()` et `analyserIA()`
  - Télémétrie P50/P95/P99 dans `request-context.js` + benchmark 100 requêtes concurrentes (0 erreur, P95 ≤ 300 ms)
  - Pentest contrôlé HTTP (`v2-security-pentest.test.js`) + test de démarrage réel (`v2-server-boot.test.js`) + test d'intégration décision (`v2-decision-integration.test.js`)
  - Frontend : Design System V2.0 Dark/Light, `V2FloatingBar` extrait dans `frontend/src/components/v2-floating-bar.js`, Command Palette `Ctrl+K` raccordée au `Dashboard`, toggle thème persistant (`PUT /api/preferences` + correctif `frontend/terminal.css`), 8 écrans authentifiés vérifiés dans Chrome (desktop maximisé PASS, `390×844` inconclusif).
- **Blocages et restants avant fusion dans `main`** : voir `docs/BLOCKERS.md` et `docs/PRO-RELEASE-CANDIDATE.md` (refonte complète des 27 pages, mobile `390×844`, CI sur nouveau HEAD, PostgreSQL distant/staging + restauration dump, sondes live NVIDIA/Deriv démo/Telegram/Email avec secrets staging, autorisation humaine de fusion PR #31).
