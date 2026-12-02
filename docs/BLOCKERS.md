# 5TRADE PRO V2.0 — Blocages Externes

Ce fichier recense uniquement les opérations exigeant un accès externe ou une autorisation humaine, sans bloquer le reste du développement autonome.

1. **PostgreSQL distant / staging** : `DATABASE_URL` distant est injoignable depuis cet environnement local (timeout réseau). La validation complète d'un dump + restauration sur base jetable PostgreSQL doit être exécutée sur l'environnement CI (`container-integration`) ou staging.
2. **Sondes externes réelles (NVIDIA, Deriv démo, Telegram, Email)** : nécessitent les secrets de staging configurés dans l'environnement cible. Les ordres réels Deriv restent explicitement bloqués (`403`).
3. **Fusion dans `main` & déploiement Hostless production** : interdits sans autorisation humaine explicite après revue de la PR #31.
