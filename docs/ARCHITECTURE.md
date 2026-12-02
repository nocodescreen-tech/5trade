# 5TRADE PRO V2.0 — Architecture Système

## 1. Vue d'ensemble

5TRADE PRO V2.0 est une plateforme d'analyse quantitative, de gestion de stratégies SMC/ICT multi-timeframe et d'assistance IA au trading.

- **Backend** : Node.js / Express 5 (`api/`)
- **Base de données** : PostgreSQL (`api/core/db.js`, `api/db/schema-phase2.sql`)
- **Frontend** : React + Lightweight Charts (`frontend/src/app.jsx` compilé vers `frontend/build/`)
- **Marché principal** : `XAUUSD` (sélectionné par défaut)
- **Marchés secondaires** : Indices synthétiques Deriv sélectionnés explicitement par l'utilisateur
- **IA textuelle** : NVIDIA NIM (chaîne de modèles avec budget et fallback contrôlé)

## 2. Architecture Backend (`api/`)

Modules déjà extraits et actifs sur `refactor/5trade-pro-v2` :
- `api/http/validation.js` : validation centralisée (`validateUsername`, `validateEmail`, `passwordIssues`, `validateObject`)
- `api/http/request-context.js` : traçage structuré avec `X-Request-ID` et durée HTTP
- `api/http/openapi.json` : spécification OpenAPI des routes actives
- `api/core/lifecycle.js` : arrêt propre (`SIGTERM`/`SIGINT`), drainage des connexions et fermeture du pool PostgreSQL
- `api/controllers/account.js` : contrôleur de gestion de compte
- `api/controllers/trade-journal.js` & `api/services/trade-journal.js` : journal de trading transactionnel avec vérification de risque sérialisée
- `api/repositories/strategies.js` : accès normalisé aux stratégies
- `api/engine/` : moteur de structure SMC/ICT, signaux, backtest, walk-forward, market replay, observations paper
- `api/risk/` : contrôle du risque portefeuille et drawdown indépendant de l'IA
- `api/deriv/client.js` : intégration Deriv (lecture portefeuille démo OTP, ordres réels bloqués)
