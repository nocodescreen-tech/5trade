# 5TRADE PRO V2.0.0-RC1 — Release Candidate

- **Branche** : `refactor/5trade-pro-v2` (PR #31)
- **Production (`main`)** : intacte (aucune fusion ni déploiement sans autorisation explicite)
- **Ordres réels Deriv** : **DÉSACTIVÉS** (`POST /api/deriv/trade` → `403`, `ordersEnabled: false`)
- **Verdict actuel** : **`NOT_READY_FOR_PRODUCTION`**

> [!IMPORTANT]
> Ce verdict reflète l'état réel vérifié localement : le câblage runtime de `DecisionEngine.decider()` / `deciderStream()`, les **17 pages navigables** (incluant `Market Radar`, `Signaux`, `Macro Kinshasa`, `Quant Lab`, `Risk Center` et l'onglet `Télémétrie V2`), la correction des routes `Ctrl+K` (`ROUTE_TO_TAB`) et le thème Clair/Sombre ont été testés, mais **l'homologation visuelle exhaustive des sous-écrans restants, le test mobile `390×844` hors fenêtre Chrome maximisée, les validations externes en staging (PostgreSQL distant avec dump/restauration, NVIDIA réel, Deriv démo, Telegram, Email, charge prolongée) et la CI sur le nouveau commit HEAD restent ouverts.**

## Matrice de traçabilité (V2.0.0-RC1)

| Fonctionnalité | Fichier(s) | Route(s) | Interface | Persistance | Test / Preuve | Statut |
|---|---|---|---|---|---|---|
| Migrations PostgreSQL versionnées | `api/db/migrator.js`, `001`, `002` | `DB.init()` | — | `schema_migrations` | `db-migrator.test.js` (3/3) | `TESTED` |
| File persistante & Worker fencing | `api/queues/job-queue.js`, `api/server.js` | `/api/system/metrics` | Operations Center (`Télémétrie V2`) | `background_jobs` | `job-queue.test.js` (6/6), `v2-server-boot.test.js`, Chrome QA | `TESTED` |
| Préférences utilisateur | `api/controllers/preferences.js`, `api/routes/v2.js` | `GET/PUT /api/preferences` | `App` (hydratation + toggle thème) | `DB.kvLire`/`kvEcrire` | `v2-signal-preferences.test.js`, `v2-http-e2e.test.js` | `TESTED` |
| Signal Engine fail-closed | `api/engine/signal-lifecycle.js`, `api/engine/DecisionEngine.js`, `api/routes/v2.js` | `POST /api/signals/evaluate`, `decider()`/`deciderStream()` | Page dédiée `Signaux` (`signals-center-page.js`) + Terminal (`canonicalState`) | `signals` | `v2-signal-preferences.test.js`, `v2-decision-integration.test.js`, Chrome QA | `TESTED` |
| Module 05 SMC/ICT & MTF | `api/engine/smc-zones.js`, `api/engine/mtf-alignment.js`, `api/engine/DecisionEngine.js` | `POST /api/smc/analyze`, `decider()`/`deciderStream()` | Graphiques / Terminal (`smcSummary`) | — | `v2-smc-mtf.test.js` (4/4), `v2-decision-integration.test.js`, `v2-http-e2e.test.js` | `TESTED` |
| Market Radar multi-marchés | `api/engine/market-radar.js`, `api/routes/v2.js`, `api/routes/backup-scan.js` | `POST /api/radar/rank`, `GET/POST /api/scan` | Page dédiée `Market Radar` (`market-radar-page.js`) | — | `v2-radar-telemetry.test.js` (3/3), Chrome QA | `TESTED` |
| Risk Guard indépendant | `api/risk/risk-guard.js`, `api/engine/DecisionEngine.js`, `api/services/trade-journal.js` | `POST/PATCH /api/trades`, `/api/risque`, `/api/dynamic-risk` | Page dédiée `Risk Center` (`risk-center-page.js`) + Journal | Transactions PG | `v2-core-engines.test.js` (3/3), `v2-decision-integration.test.js`, Chrome QA | `TESTED` |
| AI Model Registry & Circuit Breaker | `api/ai/model-registry.js`, `api/server.js` | `appelNvidia()`, `analyserIA()`, `/api/system/metrics` | Chat IA / Operations (`Télémétrie V2`) | — | `v2-ai-macro.test.js` (3/3), `knowledge-description.test.js` (10/10) | `TESTED` |
| Macro Engine Kinshasa | `api/market-intelligence/macro-policy.js`, `api/routes/v2.js`, `api/sources/news.js` | `GET /api/macro/policy`, `GET /api/cot` | Page dédiée `Macro Kinshasa` (`macro-center-page.js`) + Telegram `/macro`, `/news` | `economic_events` | `v2-ai-macro.test.js`, sonde live TradingView (**338 événements réels**, heure Kinshasa) | `TESTED` |
| Quant Lab & Journal Analytics | `api/engine/quant-metrics.js`, `api/services/journal-analytics.js` | `GET /api/trades/quant-metrics`, `GET /api/modele` | Page dédiée `Quant Lab` (`quant-lab-page.js`) + Journal + Telegram `/quant` | `trades` | `v2-quant-metrics.test.js`, `v2-notifications-journal.test.js`, Chrome QA | `TESTED` |
| Commandes Telegram V2 (lecture seule) | `api/delivery/telegram-commands.js`, `api/routes/alerts.js` | `POST /api/alerts/telegram/webhook`, `GET /api/alerts/telegram/commands`, `POST /api/alerts/telegram/sync-commands` | 22 commandes + clavier inline | — | `telegram-commands.test.js` + `telegram-access.test.js` (**10/10 PASS**) | `TESTED` |
| Modularisation Backend (10 routeurs) | `api/routes/*.js`, `api/http/openapi.json` | 142 chemins / 161 opérations | Toutes | — | `api/verify.js` (**1 762 réussis / 0 échoué / 1 non testé**) | `TESTED` |
| Performance & Charge HTTP | `api/http/metrics.js`, `api/http/request-context.js` | `/api/system/metrics` | — | Mémoire bornée | `v2-load-benchmark.test.js` (100 req, 0 err, P95 ≤ 300 ms) | `TESTED` |
| Sécurité & Pentest contrôlé | `api/tests/v2-security-pentest.test.js` | Toutes routes protégées | — | — | `v2-security-pentest.test.js` PASS, `npm audit` 0 vuln | `TESTED` |
| Design System & Command Palette | `frontend/design-tokens.css`, `terminal.css`, `command-palette-ui.js`, `v2-floating-bar.js`, `frontend/src/pages/*.js` | `17` onglets + `ROUTE_TO_TAB` | **17 pages navigables** Chrome (`Ctrl+K` corrigé, thème `Clair`/`Sombre` avec correctif `terminal.css`) | `PUT /api/preferences` (HTTP 200) | Chrome authentifié Desktop PASS (5 nouvelles pages V2 + `Ctrl+K` + `Télémétrie V2`, 0 erreur JS non gérée) ; Mobile `390×844` **INCONCLUSIVE** (fenêtre maximisée) ; `workstation-shell.test.js` (2/2) | `PARTIAL` |

## Sondes externes réelles vérifiées localement (lecture seule, 2026-12-03)
- [x] **PostgreSQL distant** : connexion OK (`db=5trade`, `schema_migrations = 2` migrations V2 appliquées).
- [x] **NVIDIA NIM** : sonde réelle HTTP **200 OK** sur `nvidia/nemotron-3-ultra-550b-a55b`.
- [x] **SMTP Email** : `transporter.verify()` **OK** sur `smtp.gmail.com`.
- [x] **Calendrier économique TradingView** : **338 événements réels** chargés en direct (heure Kinshasa).

## Contrôles externes et restants avant fusion dans `main` (voir `docs/BLOCKERS.md`)
- [ ] Cycle complet dump (`pg_dump`) + restauration PostgreSQL sur base jetable en staging.
- [ ] Sonde réelle **Deriv démo** (WebSocket `ws.derivws.com` en erreur Cloudflare HTTP 520 lors du test) et **Telegram** (`TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` / `TELEGRAM_WEBHOOK_SECRET` non configurés dans `.env`).
- [ ] Re-test du viewport mobile `390×844` hors fenêtre Chrome maximisée + polissage mineur des sous-bandes en thème clair.
- [ ] Charge prolongée staging + revue humaine explicite avant fusion PR #31 et déploiement Hostless.

## Procédure de retour arrière (Rollback)
1. Conserver le SHA exact et l'image Docker du déploiement précédent.
2. Toutes les migrations V2.0 (`001`, `002`) étant strictement additives (`CREATE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`), revenir à l'image précédente ne nécessite aucune opération destructive sur PostgreSQL.
