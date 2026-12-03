# 5TRADE PRO V2.0 — Master Roadmap

Branche de développement : `refactor/5trade-pro-v2`  
Production : `main` (gelée jusqu'à validation Release Candidate et autorisation explicite).

## Ordre d'exécution et lots

| Phase / Lot | Objectif principal | Statut |
|---|---|---|
| Phase 0 | Nettoyage profond (artefacts, tests cassés, code mort, hygiène) | IN_PROGRESS |
| Lot 01 | Architecture Backend modulaire, validation, OpenAPI, lifecycle | IN_PROGRESS |
| Lot 02 | PostgreSQL, transactions, migrations, sauvegardes | TODO |
| Lot 03 | Market Data Engine (XAUUSD défaut, fraîcheur, OHLC strict) | TODO |
| Lot 04 | Moteur SMC/ICT professionnel (déterministe, sans look-ahead) | TODO |
| Lot 05 | Analyse Multi-Timeframe (H1/M30/M5, chronologie stricte) | TODO |
| Lot 06 | Knowledge Engine & Strategy Studio (quarantaine, DSL strict) | TODO |
| Lot 07 | Signal Engine central (états distincts, déduplication) | TODO |
| Lot 08 | Risk Engine transactionnel indépendant de l'IA | TODO |
| Lot 09 | Cerveau IA central (NVIDIA NIM, model registry, circuit breaker) | TODO |
| Lot 10 | Chat IA et pilote du système | TODO |
| Lot 11 | Quant Lab & Backtesting (même moteur que live, walk-forward) | TODO |
| Lot 12 | Deriv Broker & Paper Trading (ordres réels désactivés) | TODO |
| Lot 13 | Market Radar & Scanner | TODO |
| Lot 14 | Macro Engine & Calendrier économique | TODO |
| Lot 15 | Notifications (Telegram, Email, Push, outbox) | TODO |
| Lot 16 | Journal de Trading (registres distincts, concurrence) | TODO |
| Lot 17 | Architecture Frontend modulaire | TODO |
| Lot 18 | Design System 5TRADE PRO (Dark/Light, terminal institutionnel) | TODO |
| Lot 19 | Refonte des pages | TODO |
| Lot 20 | Graphiques financiers (Lightweight Charts + couches moteur) | TODO |
| Lot 21 | Fonctionnalités avancées (Command Palette, i18n, Coach) | TODO |
| Lot 22 | Cybersécurité & audit | TODO |
| Lot 23 | Performance & optimisation | TODO |
| Lot 24 | QA & validation complète | TODO |
| Lot 25 | DevOps & Release Candidate V2.0 | TODO |
