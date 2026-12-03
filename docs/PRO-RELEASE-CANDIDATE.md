# 5TRADE PRO V2.0.0-RC1 — Release Candidate

- **Branche** : `main` (PR #31 fusionnée `db2a4a3` + PR #32 `fix/audit-be40c19-final-hardening`)
- **Ordres réels Deriv** : **DÉSACTIVÉS** (`POST /api/deriv/trade` → `403`, `ordersEnabled: false`)
- **Verdict actuel** : **`NOT_READY_FOR_PRODUCTION`** (en attente des validations externes post-déploiement Hostless : Deriv démo hors incident Cloudflare 520, secrets Telegram, envoi email réel et charge prolongée staging)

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
| Modularisation Backend (10 routeurs) | `api/routes/*.js`, `api/http/openapi.json` | 142 chemins / 161 opérations | Toutes | — | `api/verify.js` (**1 764 réussis / 0 échoué / 1 non testé**) | `TESTED` |
| Performance & Charge HTTP | `api/http/metrics.js`, `api/http/request-context.js` | `/api/system/metrics` | Operations (`Télémétrie V2`) | Mémoire bornée | `v2-load-benchmark.test.js` (100 req, P95 ≤ 300 ms) + test soutenu 500 req (556 req/s, 0 err) | `TESTED` |
| Sécurité & Pentest contrôlé | `api/tests/v2-security-pentest.test.js` | Toutes routes protégées | — | — | `v2-security-pentest.test.js` PASS, `npm audit` 0 vuln | `TESTED` |
| Design System & Command Palette | `frontend/design-tokens.css`, `terminal.css`, `command-palette-ui.js`, `v2-floating-bar.js`, `frontend/src/pages/*.js` | `17` onglets + `SPA_WORKSPACE_ROUTES` | **17 pages navigables** (`Ctrl+K` + `Entrée`, thème `Clair`/`Sombre` poli) | `PUT /api/preferences` (HTTP 200) | Playwright CI Desktop `1440×900` + Mobile `390×844` (0 débordement, 0 erreur JS) ; `workstation-shell.test.js` (2/2) | `TESTED` |

## Sondes externes réelles vérifiées (lecture seule, 2026-12-03)
- [x] **PostgreSQL distant** : connexion OK (`db=5trade`, `schema_migrations = 2` migrations V2 appliquées).
- [x] **Sauvegarde & restauration PostgreSQL** : `pg_dump` + restauration `rc_restore` vérifiés sur `postgres:17-alpine` en CI (`container-integration`).
- [x] **NVIDIA NIM** : sonde réelle HTTP **200 OK** sur `nvidia/nemotron-3-ultra-550b-a55b`.
- [x] **SMTP Email** : `transporter.verify()` **OK** sur `smtp.gmail.com`.
- [x] **Calendrier économique TradingView** : **338 événements réels** chargés en direct (heure Kinshasa).

## Contrôles externes et restants avant fusion dans `main` (voir `docs/BLOCKERS.md`)
- [ ] Résoudre la sonde **Deriv démo** (WebSocket `ws.derivws.com` en erreur Cloudflare HTTP 520 lors du test) et valider **Telegram live** dès que `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` / `TELEGRAM_WEBHOOK_SECRET` seront configurés.
- [ ] Validation de charge prolongée en staging + envoi réel d'email de bout en bout.
- [x] Revue et fusion PR #31 dans `main` ; PR #32 ouverte et validée par les 4 checks CI (`smoke`, `audit`, `tests`, `GitGuardian Security Checks`).
- [ ] Validation staging & déploiement production Hostless (`docs/BLOCKERS.md`).

## Correspondance des 27 écrans métier demandés (17 pages principales + 10 sous-vues/modales intégrées)

| # | Écran / Vue métier | Implémentation réelle |
|---|---|---|
| 1–6 | Terminal Trading, Graphique Pro SMC/ICT, Liquidity Radar, Opportunités, Gestion positions, Briefing du jour | Page `Terminal` (`/terminal`, onglet `live`) |
| 7 | Market Radar multi-marchés | Page dédiée `Market Radar` (`/radar`, `market-radar-page.js`) |
| 8 | Centre des signaux canoniques & Évaluateur fail-closed | Page dédiée `Signaux` (`/signals`, `signals-center-page.js`) |
| 9 | Macro Center (Kinshasa) & COT | Page dédiée `Macro Kinshasa` (`/macro`, `macro-center-page.js`) |
| 10 | Analyseur IA / multi-critères | Page `Analyse` (`analyze`) |
| 11 | Fil News & Calendrier économique | Page `News` (`/news`, `news`) |
| 12 | Strategy Studio (Bibliothèque stratégies) | Page `Stratégies` (`/strategies`, `strategies`) |
| 13 | Quant Lab & Backtest | Page dédiée `Quant Lab` (`/quant`, `quant-lab-page.js`) |
| 14 | Ajout / Import stratégies (Upload, Web, Forums) | Page `Ajouter` (`add`) |
| 15 | Historique des analyses | Page `Historique` (`history`) |
| 16 | Glossaire & Termes vérifiés | Page `Termes` (`termes`) |
| 17 | Chat IA Pilote autonome | Page `Pilote IA` (`/ai`, `pilote`) |
| 18 | Risk Center & Calculateur de taille | Page dédiée `Risk Center` (`/risk`, `risk-center-page.js`) |
| 19 | Journal de trading | Page `Journal` (`/journal`, `journal`) |
| 20 | Centre d'alertes, Email & Telegram (sync 22 commandes) | Page `Alertes` (`/alerts`, `alerts` + `OperationsCenter notificationsOnly`) |
| 21–24 | Modules d'analyse, Réglages mesurés, Multi-comptes, Exports PDF/CSV | Page `Outils` (`/tools`, 4 sous-onglets) |
| 25–26 | Centre opérationnel (`État système`, `Télémétrie V2`, `Mémoire`, `Compétences`, `Apprentissage`, `Notifications`) & Modèle/Risque | Page `Système` (`/system`, `OperationsCenter` + `Systeme`) |
| 27 | Authentification (Connexion/Inscription), Command Palette `Ctrl+K`, Modale Broker Deriv & Raccourcis Clavier | `Auth`, `CommandPaletteOverlay`, `DerivModal`, `RaccourcisModal` |

## Procédure de retour arrière (Rollback)
1. Conserver le SHA exact et l'image Docker du déploiement précédent.
2. Toutes les migrations V2.0 (`001`, `002`) étant strictement additives (`CREATE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`), revenir à l'image précédente ne nécessite aucune opération destructive sur PostgreSQL.
