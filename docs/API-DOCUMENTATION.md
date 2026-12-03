# 5TRADE PRO V2.0 — Documentation API

Spécification OpenAPI active : [`api/http/openapi.json`](../api/http/openapi.json)

## Conventions

- **En-tête de corrélation** : `X-Request-ID` (UUID v4 généré automatiquement par `api/http/request-context.js`).
- **Format de réponse** : JSON `{ "success": true, ... }` ou `{ "success": false, "error": "..." }`.
- **Authentification** : Session sécurisée (`s5_session`) + protection d'origine sur les mutations.
- **Validation** : Centralisée via `api/http/validation.js` (`validateObject`, `validateUsername`, `validateEmail`, `passwordIssues`).

## Groupes de routes principaux (142 chemins / 161 opérations OpenAPI)

Routeurs modulaires extraits hors de `api/server.js` :
- `api/routes/v2.js` : `/api/preferences`, `/api/system/metrics`, `/api/macro/policy`, `/api/trades/quant-metrics`, `/api/signals/evaluate`, `/api/smc/analyze`, `/api/radar/rank`, `/api/notifications/evaluate`
- `api/routes/deriv.js` : `/api/deriv/*` (portefeuille démo OTP, ordres réels bloqués `403`)
- `api/routes/accounts.js` : `/api/accounts/*`
- `api/routes/exports.js` : `/api/export/pdf`, `/api/export/csv`, `/api/analyse`, `/api/export/analyse.csv`
- `api/routes/analytics.js` : 11 routes d'analyse technique (`XAUUSD` par défaut)
- `api/routes/instruments.js` : `/api/market/status`, `/api/market/symbols`, `/api/instruments/actifs/*`
- `api/routes/push.js` : `/api/push/config`, `/api/push/subscribe`
- `api/routes/documents.js` : `/api/forums`, `/api/knowledge` GET/DELETE, `/api/documents` GET/DELETE
- `api/routes/backup-scan.js` : `/api/sauvegarde`, `/api/scan`
- `api/routes/search.js` : `/api/trades/export`, `/api/search`
- **Compte & Auth** : `/api/account-exists`, `/api/signup`, `/api/login`, `/api/logout`, `/api/verify-otp` (`api/controllers/account.js`)
- **Journal de trading** : `/api/trades`, `/api/trades/stats`, `/api/trades/:id` (`api/controllers/trade-journal.js`, transactionnel)
- **OpenAPI** : `/api/openapi.json` (authentifié)
