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

## 2. Points à auditer / durcir (Lot 22)

- Vérification CSP, headers HTTP et rate limiting sur toutes les routes coûteuses (IA, backtest, uploads).
- Pentest contrôlé sur environnement de test (SQLi, XSS, SSRF, Path Traversal).
