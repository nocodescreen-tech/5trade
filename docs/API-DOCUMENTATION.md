# 5TRADE PRO V2.0 — Documentation API

Spécification OpenAPI active : [`api/http/openapi.json`](../api/http/openapi.json)

## Conventions

- **En-tête de corrélation** : `X-Request-ID` (UUID v4 généré automatiquement par `api/http/request-context.js`).
- **Format de réponse** : JSON `{ "success": true, ... }` ou `{ "success": false, "error": "..." }`.
- **Authentification** : Session sécurisée (`s5_session`) + protection d'origine sur les mutations.
- **Validation** : Centralisée via `api/http/validation.js` (`validateObject`, `validateUsername`, `validateEmail`, `passwordIssues`).

## Groupes de routes principaux

- **Compte & Auth** : `/api/account-exists`, `/api/register`, `/api/login`, `/api/logout`, `/api/verify-otp` (`api/controllers/account.js`)
- **Journal de trading** : `/api/trades`, `/api/trades/stats`, `/api/trades/:id` (`api/controllers/trade-journal.js`, transactionnel)
- **Stratégies & Knowledge** : `/api/strategies`, `/api/knowledge/*`
- **Marchés, Signaux & Scanner** : `/api/market/*`, `/api/signals/*`, `/api/scan/*`, SSE live
- **Quant Lab & Backtest** : `/api/backtest/*`, `/api/walk-forward/*`, `/api/replay/*`
- **Deriv (Démo / Lecture seule)** : `/api/deriv/*` (ordres réels bloqués)
- **OpenAPI** : `/api/openapi.json` (authentifié)
