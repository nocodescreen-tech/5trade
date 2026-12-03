# 5TRADE PRO V2.0 — Blocages Externes

Dernière mise à jour : 2026-12-04

Ce fichier recense uniquement les validations externes ou autorisations humaines encore ouvertes avant le déploiement production sur Hostless.

## Déjà validés
- **PR #31 fusionnée dans `main`** (`db2a4a38606de25dbb0f4bc63af056f4f4557957`) + correctifs finaux sur la **PR #32** (`fix/audit-be40c19-final-hardening` : `smoke`, `audit`, `tests`, `GitGuardian Security Checks` verts).
- **18 pages navigables** vérifiées en Playwright Desktop `1440×900` + Mobile `390×844` (0 débordement horizontal, 0 erreur JS) + garde-fou syntaxique `tools/check-frontend-syntax.cjs`.
- **PostgreSQL distant (`db=5trade`)** : connexion vérifiée en lecture seule, `schema_migrations = 2` (migrations V2 `001` et `002` appliquées).
- **Sauvegarde & restauration PostgreSQL (`pg_dump` / `psql`)** : cycle complet validé automatiquement sur `postgres:17-alpine` dans le workflow CI `container-integration`.
- **NVIDIA NIM** : sonde réelle **HTTP 200 OK** sur `nvidia/nemotron-3-ultra-550b-a55b`.
- **SMTP Email** : `transporter.verify()` **OK** + envoi réel confirmé sur `smtp.gmail.com` (`accepted=1`).
- **Calendrier économique TradingView** : **338 événements réels** chargés en direct (heure `Africa/Kinshasa`).

## Blocages externes restants (hors dépôt)
1. **Deriv démo (WebSocket)** : `ws.derivws.com` renvoie une erreur Cloudflare **HTTP 520** depuis l'IP locale Windows. Les ordres réels Deriv restent explicitement verrouillés (`403`). À retester depuis l'IP serveur Hostless en staging.
2. **Telegram live** : `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` et `TELEGRAM_WEBHOOK_SECRET` doivent être renseignés sur Hostless, puis valider **« Enregistrer le Webhook Telegram »** + **« Synchroniser les 22 commandes »** et tester les commandes sur le bot réel.
3. **Sauvegardes Cloudflare R2 chiffrées** : renseigner `ENABLE_PG_BACKUP_R2=true` et les secrets `PROD_DATABASE_URL`, `PG_BACKUP_ENCRYPTION_KEY`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ENDPOINT_URL`, `R2_BACKUP_BUCKET` sur GitHub Actions puis exécuter un workflow `pg-backup-r2.yml` réel et tester le déchiffrement/restauration.
4. **Staging & Production Hostless** : déployer `main` sur Hostless (`TRUST_PROXY=1`, `COOKIE_SECURE=true`), exécuter le test de charge prolongée (10–15 min) et vérifier toutes les interfaces après déploiement.
