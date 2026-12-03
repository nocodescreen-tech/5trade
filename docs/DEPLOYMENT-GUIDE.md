# 5TRADE PRO V2.0 — Guide de Déploiement

Hébergement cible : **Hostless** (`hostless.yaml`, `Dockerfile`, `docker-entrypoint.sh`).

## 1. Prérequis

- Node.js 20+
- PostgreSQL (obligatoire en production : `DATABASE_URL`)
- Variables d'environnement définies dans `.env.deploy.example` et `api/.env.example` (ne jamais versionner `.env`)

## 2. Build et vérifications pré-déploiement

```bash
npm --prefix api ci --omit=dev
node frontend/build.js
npm test
node --test api/tests/*.test.js
```

## 3. Sécurité & Production

- Ne pas fusionner dans `main` ni déployer sans validation complète de la Release Candidate (`docs/PRO-RELEASE-CANDIDATE.md`) et autorisation explicite.
- Les ordres réels Deriv restent désactivés.
- Effectuer un dump PostgreSQL complet et tester la restauration sur une base jetable avant toute migration destructive.
