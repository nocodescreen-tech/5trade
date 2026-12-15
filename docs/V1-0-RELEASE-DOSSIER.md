# 5TRADE PRO V1.0 — Dossier de Livraison & Preuves de Sortie

**Référence temps** : 2026-12-15 (Matadi, UTC+01)  
**Dépôt** : `nocodescreen-tech/5trade`  
**URL de production observée** : `https://5trade.hostless.app`  
**Point de retour autorisé** : `bd95fcb03cad24ee4d444fdeb2e43d85d05ad96c` (PR #103)

---

## Décision de sortie : **NO-GO V1.0 commerciale**

Le socle technique (sécurité, persistance PostgreSQL, sauvegardes chiffrées R2, traçabilité SHA, parité Telegram `[TEST]`, matrice de pannes, Quant Lab) est fonctionnel et vérifié par CI, mais **la sortie V1.0 commerciale reste NO-GO** pour deux critères P0 non atteints :
1. **Aucune stratégie P0 ne satisfait les critères sur données réelles Deriv** (`0/7` positifs pour `EMA 9/21 + Structure`, `0` confirmation sur 1 728 bougies M5 pour `OB 5★ R_75`, sorties/coûts/pullback non qualifiés pour `Fractal R_75`).
2. **Aucune preuve en production d'une chaîne complète signal réel → Journal → Telegram → Gmail** avec session authentifiée sur `https://5trade.hostless.app`.

---

## 1. VÉRIFIÉ EN PRODUCTION (`https://5trade.hostless.app`)

| Élément | SHA / Run | Preuve anonymisée | Heure (Matadi UTC+01) | Résultat | Risque | Prochaine action |
|---|---|---|---|---|---|---|
| Santé DB & HTTP (`GET /healthz`) | `6d94775` (build `23:51:07 GMT`) | HTTP `200`, corps strict `{"ok":true}`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` | 2026-12-15 00:57 | PASS | Nul | Continuer la surveillance `/healthz` après PR #106 |
| Shell SPA & garde origines (`GET /`, `/api/account-exists`) | `6d94775` | HTTP `200`, `{"exists":true}`, `CSP: frame-ancestors 'none'`, `X-Frame-Options: DENY`, `last-modified: Mon, 14 Dec 2026 23:51:07 GMT` | 2026-12-15 00:57 | PASS | Faible (recheck post-rebuild PR #105/#106) | Vérifier `last-modified` après fusion de PR #106 |
| Sauvegarde chiffrée R2 & restauration PG17 | Run `49372590587` (`921708d`) | Workflow `pg-backup-r2.yml` vert (`2026-12-14T19:26:38Z`), vérifie schéma/Journal + chiffrement AES-256-CBC avant R2 | 2026-12-14 20:26 | PASS | Faible | Tester manuellement le workflow sur le SHA final V1.0 |
| Flux public Deriv lecture seule (`audit-ema-structure-exits.cjs`, `audit-fractal-r75.cjs`, `audit-ob5-r75.cjs`) | `39d2b3c` | EMA `frxEURUSD` M15 (`hash: 3e4c76ae...` & `2a76e2c2...`): **0/7** positifs (`grossPriceDelta: -0.00190` / `-0.00044`) ; Fractal `R_75`: 3 fenêtres × 864 M5 ; OB 5★ `R_75`: **0/1728** confirmations (`publication:false`, `ordres:false`) | 2026-12-15 00:58–00:59 | PASS technique / **NO-GO stratégie** | Élevé pour la V1.0 commerciale | Formuler et valider OOS une stratégie complète avec coûts avant publication |

---

## 2. DÉPLOYÉ NON RECETTÉ

| Élément | SHA | Preuve anonymisée | Heure (Matadi UTC+01) | Résultat | Risque | Prochaine action |
|---|---|---|---|---|---|---|
| Exposition SHA sur `/api/system/health` et `/api/system/metrics` (PR #104) | `6d94775` | Code fusionné dans `main` ; endpoints protégés `401` sans session | 2026-12-15 00:50 | DÉPLOYÉ, non appelé authentifié | Moyen (SHA non lu en prod sans session) | Lire `GET /api/system/health` avec session propriétaire |
| Parité variables Telegram & marqueur `[TEST]` (PR #105) | `39d2b3c` | Fusionnée dans `main` (`23:57:20Z`), rebuild Hostless en attente d'observation | 2026-12-15 00:57 | EN ATTENTE REBUILD / NON RECETTÉ | Moyen | Re-sonder `/` puis tester `POST /api/alerts/test` (avec accord propriétaire) |

---

## 3. TESTÉ EN LOCAL / CI (sur fixtures & worktree isolé `fix/5trade-v1-NN`)

| Élément | SHA / PR | Preuve anonymisée | Heure (Matadi UTC+01) | Résultat | Risque | Prochaine action |
|---|---|---|---|---|---|---|
| PR #102 & #103 (alertes planifiées & Journal niveaux) | `9c2c6bd`, `bd95fcb` | Tous checks CI (`verifier`, `container-integration`, `dependency-security`, `GitGuardian`) `SUCCESS` | 2026-12-14 20:48–21:02 | PASS | Nul | Fusionnées dans `main` |
| Tranche 1 : traçabilité build SHA (PR #104) | `be911ab` → `6d94775` | 5/5 tests ciblés (`build-info.test.js`, `v2-http-e2e`, `v2-server-boot`, `v2-security-pentest`) ; `npm test`: **1810 réussis, 0 échoué, 12 non testés** ; 4 checks CI verts | 2026-12-15 00:49 | PASS (12 ignorés hors env) | Faible | Lire `build.commitSha` en prod |
| Tranche 2 : parité Telegram env + `[TEST]` canaux (PR #105) | `9ac024a` → `39d2b3c` | 18/18 tests ciblés (`alerts-env-and-test-channel.test.js`, `telegram-*`, `v2-notifications-journal`) ; `npm test`: **1811 réussis, 0 échoué, 12 non testés** ; 4 checks CI verts | 2026-12-15 00:56 | PASS (12 ignorés hors env) | Faible | Recetter canal `[TEST]` en prod |
| Suite complète `node --test api/tests/*.test.js` sur Windows NTFS | `39d2b3c` | **435 tests** : **429 réussis**, **5 ignorés** (Deriv live auth / PostgreSQL CI sans `TEST_DATABASE_URL`), **1 échec NTFS préexistant** (`signal-journal-rollout.test.js:23`: `mode & 0o777` vaut `438`/`0o666` sous Windows au lieu de `384`/`0o600` POSIX testé sous `ubuntu-latest` CI) | 2026-12-15 00:59 | PARTIEL Windows (POSIX vert en CI Linux) | Nul en prod Linux | Surveiller `verifier.yml` (`ubuntu-latest`) |
| Tranche 3 : matrice pannes & cohérence Quant Lab | `fix/5trade-v1-03` | `api/tests/v1-failure-matrix.test.js` : pannes flux/périmé/marché fermé, refus niveaux/synthétiques, déduplication + état `uncertain`, parité Profit Factor / Drawdown / Monte-Carlo sur 12 trades clôturés | 2026-12-15 01:02 | PASS | Faible | Maintenir `ordersEnabled: false` et séparation simulé/réel |

---

## 4. BLOQUÉ (actions nécessitant accès propriétaire ou qualification P0)

| Élément bloqué | Intérêt du contrôle | Raison exacte | Minimum nécessaire pour débloquer |
|---|---|---|---|
| `GET /api/alerts/diagnostic`, couverture Radar live & `GET /api/system/health` en prod | Confirmer `build.commitSha`, l'état exact du Radar et les manques Telegram/Gmail sur l'instance réelle | Aucune session propriétaire authentifiée sur `https://5trade.hostless.app` | Session authentifiée propriétaire (ou capture/export JSON anonymisé par le propriétaire) |
| Chaîne réelle `signal confirmé → Journal → Telegram → Gmail` + recette Android/Bureau | Preuve P0 exigée avant V1.0 commerciale | Double blocage : aucune stratégie P0 qualifiée en `validee` + absence de session/destinataire autorisé en prod | 1) Qualifier au moins 1 stratégie P0 OOS profitable ; 2) Exécuter `[TEST]` Telegram/Gmail sur le destinataire vérifié puis observer un vrai setup confirmé |
| Qualification OOS rentable d'une stratégie P0 (`EMA 9/21`, `OB 5★` ou `Fractal`) | Sans stratégie rentable prouvée hors échantillon avec coûts, la V1.0 reste `NO-GO` | Audits réels Deriv concluent `0/7` positifs (EMA) et `0` confirmation (OB 5★) | Définir les règles de sortie/coûts manquantes en recherche et valider hors échantillon avant toute activation |

---

## Tableau de sortie V1.0

| Critère V1.0 | Statut actuel | Verdict |
|---|---|---|
| Intégrité CI (`verifier`, `container-integration`, `dependency-security`, `GitGuardian`) | Vert sur `main` | OK |
| Sauvegardes chiffrées PostgreSQL R2 + test restauration | Run `49372590587` vert | OK |
| Traçabilité SHA déployé & garde-fous sécurité (`403` réel, `[TEST]` canaux) | Implémentés (PR #104, #105) | OK code / Attente lecture SHA prod |
| Matrice pannes & parité Quant Lab (`Profit Factor`, `Drawdown`, `Monte-Carlo`) | `v1-failure-matrix.test.js` vert | OK local/CI |
| Recette mobile Android + bureau en production | Non exécutée sur `5trade.hostless.app` | **BLOQUÉ (session requise)** |
| Au moins 1 stratégie P0 qualifiée OOS avec coûts & glissement | `0/7` EMA, `0` OB 5★ | **NO-GO** |
| Preuve complète signal réel → Journal → Telegram → Gmail | Non observée en production | **NO-GO / BLOQUÉ** |
