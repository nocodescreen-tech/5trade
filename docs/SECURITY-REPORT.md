# 5TRADE PRO V2.0 — Rapport de Sécurité

Date : 2026-12-02  
Branche : `refactor/5trade-pro-v2`

## 1. Contrôles vérifiés

- **Protection des secrets** : `.env` et `data/alerts.json` sont exclus via `.gitignore`. Aucun secret n'est affiché ni versionné dans les commits V2.0.
- **Exécution réelle Deriv** : explicitement bloquée côté serveur (`1003a5a`).
- **Authentification & OTP** : défis OTP liés au navigateur, au compte, à l'usage et à l'expiration (`api/tests/auth-challenge.test.js`).
- **Origines & CSRF** : rejet des origines non autorisées sur les mutations navigateur (`api/tests/browser-security.test.js`).
- **Telegram** : webhook protégé par secret et contrôle d'expéditeur (`api/tests/telegram-access.test.js`).
- **Stockage production** : PostgreSQL obligatoire en production, aucun repli silencieux vers JSON (`api/tests/production-storage-policy.test.js`).

- **Dépendances production** : `npm --prefix api audit --omit=dev` → **0 vulnérabilité** (vérifié le 2026-12-02).

## 2. Pentest contrôlé sur environnement de test (Lot 22)

Exécuté via `api/tests/v2-security-pentest.test.js` sur serveur Express réel :
- **Contrôle d'accès (401)** : toutes les routes protégées (`/api/preferences`, `/api/system/metrics`, `/api/trades/quant-metrics`, `/api/deriv/trade`) rejettent les requêtes sans session.
- **Blocage ordres réels (403)** : `POST /api/deriv/trade` retourne systématiquement `403` avec `ordersEnabled: false`, même authentifié.
- **Fuzzing / XSS / Path Traversal / SQLi** : rejet `400` vérifié sur `../../../etc/passwd`, `<script>alert(1)</script>`, `dark; DROP TABLE trades;--`, `../../UTC` et dépassement de capacité (`secondaryMarkets > 20`).
- **Boutons interactifs** : rejet confirmé de `execute_real_order` et `bypass_risk`.
- **Quarantaine & IA** : rejet confirmé de `process.exit(1)`, `__proto__` et des tentatives d'exfiltration de clé API par injection de prompt.

## 3. Points restants pour staging

- Vérification finale des headers CSP / TLS / Reverse Proxy sur l'instance Hostless staging.
