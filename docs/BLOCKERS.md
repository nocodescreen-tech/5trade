# 5TRADE PRO V2.0 — Blocages Externes

Dernière mise à jour : 2026-12-03

Ce fichier recense uniquement les validations externes ou autorisations humaines encore ouvertes avant la fusion de la PR #31 dans `main` et le déploiement Hostless.

## Déjà validés (2026-12-03)
- **PostgreSQL distant (`db=5trade`)** : connexion vérifiée en lecture seule, `schema_migrations = 2` (migrations V2 `001` et `002` appliquées).
- **Sauvegarde & restauration PostgreSQL (`pg_dump` / `psql`)** : cycle complet validé automatiquement sur `postgres:17-alpine` dans le workflow CI `container-integration` (base jetable `rc_restore`, parité `schema_migrations` et `kv`).
- **NVIDIA NIM** : sonde réelle **HTTP 200 OK** sur `nvidia/nemotron-3-ultra-550b-a55b`.
- **SMTP Email** : `transporter.verify()` **OK** + envoi réel confirmé sur `smtp.gmail.com` (`accepted=1`).
- **Calendrier économique TradingView** : **338 événements réels** chargés en direct (heure `Africa/Kinshasa`).

## Blocages externes restants
1. **Deriv démo (WebSocket)** : `ws.derivws.com` renvoie temporairement une erreur Cloudflare **HTTP 520** lors de la sonde lecture seule. Les ordres réels Deriv restent explicitement verrouillés (`403`).
2. **Telegram live** : `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` et `TELEGRAM_WEBHOOK_SECRET` ne sont pas encore renseignés dans `.env` (les 22 commandes en lecture seule sont implémentées et testées localement ; il reste la validation sur le bot réel + `POST /api/alerts/telegram/sync-commands`).
3. **Charge prolongée en staging** : un benchmark local de 500 requêtes (556 req/s, 0 erreur, P95 = 1 ms) a réussi, mais la tenue en charge prolongée sur l'infrastructure staging reste à mesurer.
4. **Fusion dans `main` & déploiement Hostless production** : interdits sans revue finale et autorisation humaine explicite de la PR #31.
