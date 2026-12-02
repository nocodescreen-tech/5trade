# 5TRADE PRO V2.0.0-RC1 — Release Candidate

- **Branche** : `refactor/5trade-pro-v2` (PR #31)
- **Production (`main`)** : intacte (aucune fusion ni déploiement sans autorisation explicite)
- **Ordres réels Deriv** : **DÉSACTIVÉS** (`POST /api/deriv/trade` → `403`, `ordersEnabled: false`)
- **Verdict actuel** : **`READY_WITH_EXTERNAL_BLOCKERS`**

## Matrice de traçabilité (V2.0.0-RC1)

| Fonctionnalité | Fichier(s) | Route(s) | Interface | Persistance | Test / Preuve | Statut |
|---|---|---|---|---|---|---|
| Migrations PostgreSQL versionnées | `api/db/migrator.js`, `001`, `002` | `DB.init()` | — | `schema_migrations` | `db-migrator.test.js` (3/3) | `TESTED` |
| File persistante & Worker fencing | `api/queues/job-queue.js`, `api/server.js` | `/api/system/metrics` | Operations Center | `background_jobs` | `job-queue.test.js` (6/6), `v2-server-boot.test.js` | `TESTED` |
| Préférences utilisateur | `api/controllers/preferences.js`, `api/routes/v2.js` | `GET/PUT /api/preferences` | `App` (hydratation + toggle thème) | `DB.kvLire`/`kvEcrire` | `v2-signal-preferences.test.js`, `v2-http-e2e.test.js` | `TESTED` |
| Signal Engine fail-closed | `api/engine/signal-lifecycle.js`, `api/routes/v2.js` | `POST /api/signals/evaluate` | Terminal / Signaux | `signals` | `v2-signal-preferences.test.js`, `v2-http-e2e.test.js` | `TESTED` |
| Module 05 SMC/ICT & MTF | `api/engine/smc-zones.js`, `api/engine/mtf-alignment.js` | `POST /api/smc/analyze` | Graphiques / Terminal | — | `v2-smc-mtf.test.js` (4/4), `v2-http-e2e.test.js` | `TESTED` |
| Risk Guard indépendant | `api/risk/risk-guard.js`, `api/services/trade-journal.js` | `POST/PATCH /api/trades` | Journal / Risk | Transactions PG | `v2-core-engines.test.js` (3/3) | `TESTED` |
| AI Model Registry & Circuit Breaker | `api/ai/model-registry.js`, `api/server.js` | `appelNvidia()`, `analyserIA()`, `/api/system/metrics` | Chat IA / Operations | — | `v2-ai-macro.test.js` (3/3), `knowledge-description.test.js` (10/10) | `TESTED` |
| Macro Engine Kinshasa | `api/market-intelligence/macro-policy.js`, `api/routes/v2.js` | `GET /api/macro/policy` | Macro / Terminal | `economic_events` | `v2-ai-macro.test.js`, `v2-http-e2e.test.js` | `TESTED` |
| Quant Lab & Journal Analytics | `api/engine/quant-metrics.js`, `api/services/journal-analytics.js` | `GET /api/trades/quant-metrics` | Quant Lab / Journal | `trades` | `v2-quant-metrics.test.js`, `v2-notifications-journal.test.js` | `TESTED` |
| Modularisation Backend (10 routeurs) | `api/routes/*.js`, `api/http/openapi.json` | 142 chemins / 161 opérations | Toutes | — | `api/verify.js` (**1 760/1 760 PASS**) | `TESTED` |
| Performance & Charge HTTP | `api/http/metrics.js`, `api/http/request-context.js` | `/api/system/metrics` | — | Mémoire bornée | `v2-load-benchmark.test.js` (100 req, 0 err, P95 ≤ 300 ms) | `TESTED` |
| Sécurité & Pentest contrôlé | `api/tests/v2-security-pentest.test.js` | Toutes routes protégées | — | — | `v2-security-pentest.test.js` PASS, `npm audit` 0 vuln | `TESTED` |
| Design System & Command Palette | `frontend/design-tokens.css`, `terminal.css`, `command-palette-ui.js` | — | Chrome Desktop 1440×900 & Mobile 390×844 | `PUT /api/preferences` | Chrome Visual QA **4/4 PASS**, `workstation-shell.test.js` (2/2) | `TESTED` |

## Contrôles externes restants avant fusion dans `main` (voir `docs/BLOCKERS.md`)
- [ ] Validation dump + restauration PostgreSQL complète sur base jetable en staging.
- [ ] Sondes réelles NVIDIA, Deriv démo, Telegram et Email avec secrets staging.
- [ ] Charge prolongée staging + revue humaine explicite avant fusion PR #31 et déploiement Hostless.

## Procédure de retour arrière (Rollback)
1. Conserver le SHA exact et l'image Docker du déploiement précédent.
2. Toutes les migrations V2.0 (`001`, `002`) étant strictement additives (`CREATE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`), revenir à l'image précédente ne nécessite aucune opération destructive sur PostgreSQL.
