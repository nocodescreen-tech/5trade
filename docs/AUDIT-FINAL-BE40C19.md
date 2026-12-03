# Audit Final & Durcissement (Suite au commit `be40c19`)

## 1. Régressions corrigées sur la branche `fix/audit-be40c19-final-hardening`
- **`frontend/index.html`** : suppression du préfixe corrompu `OMPLET JESPERE` devant `<!DOCTYPE html>`.
- **`frontend/src/components/v2-floating-bar.js`** : suppression du préfixe corrompu `PLET JESPERE` devant `'use strict';`.
- **Garde-fou CI syntaxe frontend** : ajout de `tools/check-frontend-syntax.cjs` (vérifie `<!DOCTYPE html>` + `node --check` sur 100 % des `.js` dans `frontend/src/` et `frontend/build/`), exécuté automatiquement dans `.github/workflows/container-integration.yml`.
- **Telegram — persistance, déduplication & exclusion mutuelle** (`api/delivery/telegram-polling.js`, `api/routes/alerts.js`) :
  - Persistance de `offset`, `mode` (`idle` | `polling` | `webhook`) et des 200 derniers `update_id` via `DB.kvLire`/`DB.kvEcrire` (`telegram_delivery_state_v2`).
  - Reprise propre après redémarrage sans rejeu.
  - Exclusion mutuelle stricte : activer le polling appelle `deleteWebhook` et bascule en `mode=polling` ; enregistrer ou recevoir un webhook coupe immédiatement le polling et verrouille `mode=webhook`.
- **Quant Lab & Provider Adapter** : tests unitaires ajoutés pour `equityCurve`/`drawdownCurve` sur trades clôturés valides (`computeQuantMetrics`) et conformité `Market.createMarketProviderAdapter` (`provider-interface.js`).
- **Sauvegarde PostgreSQL R2 durcie** (`.github/workflows/pg-backup-r2.yml`) :
  - `pg_dump` → vérification SHA-256 → test de restauration réel sur PostgreSQL 17 éphémère → chiffrement AES-256-CBC PBKDF2 (`PG_BACKUP_ENCRYPTION_KEY`) → upload R2 + rétention glissante 30 jours.

## 2. Blocage Deriv documenté (Cloudflare HTTP 520 local)
- En environnement local Windows, la connexion WebSocket vers `wss://ws.derivws.com/websockets/v3` échoue au handshake TLS/HTTP avec **Cloudflare HTTP 520** (rejet côté edge Cloudflare sur l'IP locale).
- Le verrouillage des ordres réels (`403`) reste strictement actif. La validation du compte Deriv démo doit être effectuée depuis l'IP serveur Hostless en staging.

## 3. Validations externes restantes avant mise en production
- Déploiement de la branche/PR sur staging Hostless (`TRUST_PROXY=1`, `COOKIE_SECURE=true`, secrets Telegram & R2).
- Exécution du smoke Playwright + test de charge prolongé (10–15 min) sur staging.
- Aucune mise en production ni activation d'ordre réel sans autorisation explicite.
