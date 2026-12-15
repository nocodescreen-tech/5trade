# 5TRADE — Registre Commercial & Preuves V1.0 (`docs/COMMERCIAL-RELEASE-V1.0.md`)

**Référence temps** : 2026-12-15 (Matadi, UTC+01)  
**Dépôt** : `nocodescreen-tech/5trade`  
**Production** : `https://5trade.hostless.app`  
**Décision V1.0 commerciale** : **NO-GO** (socle technique restauré et fusionné, mais aucune stratégie P0 qualifiée rentable hors échantillon et aucune preuve de chaîne complète `signal confirmé → Journal → Telegram → Gmail` en production authentifiée).

---

## 1. Registre de progression (Phase 20)

| Chantier / Tâche | État | Description | Fichiers clés | Commit / PR | Tests & Résultats | Preuves production / Limites / Blocages |
|---|---|---|---|---|---|---|
| **P0-01** Traçabilité SHA déployé | **Déployée** | Exposition de `build: { commitSha, shortSha, source, builtAt }` sur `/api/system/health` et `/api/system/metrics` (auth requise) + `ARG GIT_SHA` / `build-meta.json` dans `Dockerfile` (`GET /healthz` inchangé). | `api/core/build-info.js`, `Dockerfile`, `api/server.js`, `api/routes/v2.js`, `api/tests/build-info.test.js` | `be911ab` → `6d94775` / **PR #104** | `build-info.test.js` + E2E/boot/pentest : **5/5** ; `npm test` : **1810 réussis, 0 échoué, 12 non testés** ; CI 4/4 verte | Déployée sur Hostless (`last-modified: 23:51:07 GMT` puis `23:58:23 GMT`) ; lecture authentifiée **Bloquée** (sans session propriétaire) |
| **P0-02** Parité variables Telegram & marqueur `[TEST]` | **Déployée** | Unification `TELEGRAM_TOKEN \|\| TELEGRAM_BOT_TOKEN` et `TELEGRAM_CHAT \|\| TELEGRAM_CHAT_ID` + marqueur `[TEST]` / `hors signal réel` / `testOnly: true, signalRecorded: false` sur `POST /api/alerts/test`. | `api/delivery/alerts.js`, `api/chat-crud/commandes/audit-copilote.js`, `api/chat-crud/index.js`, `api/routes/alerts.js`, `api/tests/alerts-env-and-test-channel.test.js` | `9ac024a` → `39d2b3c` / **PR #105** | **18/18** tests ciblés Telegram/notifications ; `npm test` : **1811 réussis, 0 échoué, 12 non testés** ; CI 4/4 verte | Déployée (`last-modified: 23:58:23 GMT`) ; test réel sur bot/email prod **Bloqué** (requiert accord & session propriétaire) |
| **P0-03** Matrice de pannes & parité Quant Lab | **Déployée** | Tests de pannes (`degraded`, `stale`, `market_closed`), refus niveaux/synthétiques/brouillon, déduplication + `uncertain`, parité `Performance` / `Quant Lab` / `Monte-Carlo` sur 12 trades clôturés + dossier V1.0. | `api/tests/v1-failure-matrix.test.js`, `docs/V1-0-RELEASE-DOSSIER.md` | `ec44c62` → `22b6033` / **PR #106** | `v1-failure-matrix` + `quant-lab-performance-sync` : **6/6** ; `check-frontend-syntax.cjs` : **18 JS** ; `npm test` : **1812 réussis, 0 échoué, 12 non testés** ; CI 4/4 verte | Déployée (`last-modified: 00:12:06 GMT`) ; recette browser prod **Bloquée** (sans session) |
| **P0-04** Intégration `fix/v1-publication-evidence` | **Fusionnée** | Reprise de `fdc685d` (`publication_key` dans `SignalPublications.recent()`) et `0c080a6` (distinction UI acceptation service vs réception destinataire, `publication_key`, `evaluation_id`, `Délai registre`). | `api/delivery/signal-publications.js`, `frontend/src/pages/signals-center-page.js`, `api/tests/publication-evidence.test.js` | `ab8b357`, `d3968c8`, `327de68` → `c71256b` / **PR #107** | `publication-evidence.test.js` : **2/2** ; `check-frontend-syntax.cjs` : **18 JS** ; CI 4/4 verte (`smoke` 1m50s, `tests` 46s, `audit` 9s) | Fusionnée dans `main`, rebuild Hostless à observer après `00:19Z` |
| **P0-05** Sauvegarde chiffrée PostgreSQL R2 | **Vérifiée en production** | Workflow `pg-backup-r2.yml` : `pg_dump` prod Hostless → restauration sur PostgreSQL 17 éphémère (avec contrôle `Journal`) → chiffrement AES-256-CBC PBKDF2 → upload R2 + rétention 30j. | `.github/workflows/pg-backup-r2.yml` | `921708d` / **PR #101** | Run Actions **`49372590587`** (`2026-12-14T19:26:38Z`) : `completed / success` | Vérifiée en réel ; aucune perte de donnée |
| **P0-06** Audits P0 & qualification OOS stratégies | **Testée (NO-GO)** | Exécution lecture seule des 3 scripts P0 Deriv + simulation OOS des 6 stratégies de recherche (`strategies-research.js`) avec coûts explicites. | `api/tools/audit-ema-structure-exits.cjs`, `audit-fractal-r75.cjs`, `audit-ob5-r75.cjs`, `api/engine/strategies-research.js` | `39d2b3c` / `c71256b` | Deriv public joignable : EMA `0/7` positifs ; OB 5★ `0/1728` confirmations ; 6 stratégies OOS `netR` négatif ou `n <= 2` | **NO-GO publication** : aucune stratégie ne satisfait les critères P0 ; aucun seuil abaissé |
| **P0-07** Chaîne réelle prod (Signal → Journal → Telegram → Gmail) & recette mobile/bureau | **Bloquée** | Preuve d'un vrai signal qualifié suivi jusqu'au Journal, Telegram et Gmail + recette authentifiée Android/desktop sur `https://5trade.hostless.app`. | — | — | Non exécutable localement | **Double blocage** : (1) 0 stratégie P0 qualifiée OOS ; (2) absence de session authentifiée propriétaire sur `5trade.hostless.app` |

---

## 2. Registre des anomalies identifiées et traitées

| ID | Module | Fichier | Cause | Impact | Priorité | Correctif | Test associé | Preuve |
|---|---|---|---|---|---|---|---|---|
| **ANOM-01** | Ops / Build | `api/server.js`, `Dockerfile` | `.dockerignore` exclut `.git` et aucun champ `build` n'était exposé par `/api/system/health` ou `/api/system/metrics`. | Impossible de vérifier le SHA exact servi par Hostless. | P0 | `api/core/build-info.js` + `ARG GIT_SHA` + `build` dans `/api/system/health` & `/metrics`. | `api/tests/build-info.test.js` | PR #104 (`6d94775`), 5/5 + CI verte |
| **ANOM-02** | Alertes / Env | `api/delivery/alerts.js`, `api/chat-crud/*` | `alerts.js` lisait `TELEGRAM_TOKEN`/`TELEGRAM_CHAT` alors que `audit-copilote.js` lisait `TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID`. | Diagnostic Telegram incohérent selon le nom de variable sur Hostless. | P0 | Lecture des deux conventions + `Alerts.diagnostic().telegram`. | `api/tests/alerts-env-and-test-channel.test.js` | PR #105 (`39d2b3c`), 18/18 + CI verte |
| **ANOM-03** | Alertes / Test | `api/routes/alerts.js` | `POST /api/alerts/test` ne marquait pas explicitement `[TEST]` (hors signal réel) ni `testOnly: true`. | Risque de confusion entre test technique et vrai signal. | P0 | Préfixe `[TEST]` + `hors signal réel` + `testOnly: true, signalRecorded: false`. | `api/tests/alerts-env-and-test-channel.test.js` | PR #105 (`39d2b3c`), CI verte |
| **ANOM-04** | Livraison / UI | `api/delivery/signal-publications.js`, `signals-center-page.js` | `fix/v1-publication-evidence` non fusionnée : `publication_key` absent de `recent()`, pas de distinction UI acceptation vs réception. | Traçabilité incomplète des publications dans Centre des signaux. | P0 | Reprise des commits `fdc685d` et `0c080a6` via PR #107. | `api/tests/publication-evidence.test.js` | PR #107 (`c71256b`), 2/2 + CI verte |
| **ANOM-05** | Tests NTFS | `api/tests/signal-journal-rollout.test.js:23` | `fs.statSync(cache).mode & 0o777` renvoie `0o666` (`438`) sous Windows NTFS au lieu de `0o600` (`384`) POSIX. | 1 échec sous Windows lors de `node --test api/tests/*.test.js` ; vert sous Linux CI. | P2 | Conservé intact (assertion POSIX valide pour `ubuntu-latest` / Docker Linux). | `.github/workflows/verifier.yml` (`ubuntu-latest`) | CI `tests` verte sur PR #104-#107 |

---

## 3. Qualification des stratégies (données réelles Deriv, lecture seule, 2026-12-15)

- **EMA 9/21 + Structure (`frxEURUSD` M15)** (`node api/tools/audit-ema-structure-exits.cjs`) :
  - `2026-12-07` → `2026-12-12` (`hash: 3e4c76ae...`) : `409` clôtures prêtes, `4` cas, `0` positif, `grossPriceDelta = -0.0019`.
  - `2026-11-30` → `2026-12-05` (`hash: 2a76e2c2...`) : `409` clôtures prêtes, `3` cas, `0` positif, `grossPriceDelta = -0.00044`.
  - **Verdict : NO-GO** (`0/7` positifs avant coûts).
- **Fractal Trend (`R_75` M5/M15)** (`node api/tools/audit-fractal-r75.cjs`) :
  - 3 fenêtres × 864 bougies M5 (`1839f400...`, `8df81100...`, `9cb3794f...`) : `15`, `3` et `4` cassures alignées EMA+M15, sans règle de sortie ni coûts qualifiés. **Verdict : NO-GO** (recherche).
- **Order Block 5★ (`R_75` H4/H1/M15/M5)** (`node api/tools/audit-ob5-r75.cjs`) :
  - 2 fenêtres × 864 bougies M5 (`50306dbe...`, `2fc49bde...`) : **0 confirmation** sur 1 728 clôtures (`H4` sans biais : 672 ; aucune zone H1 touchée : 1 056). **Verdict : NO-GO**.
- **6 stratégies Quant Lab (`strategies-research.js`) en holdout OOS (40 % récents)** :
  - `frxXAUUSD` M5 (`186` bougies OOS, `coutPrix = 0.50`, `sha: 2b9d9eab745b`) : `ema-9-21` `n=2, netR=-1.13`, `donchian-20` `n=4, netR=-4.00`, `bollinger-20` `n=2, netR=+2.16` (échantillon insuffisant `n=2`), `rsi-pullback-50` `n=2, netR=-0.84`, `inside-bar` `n=6, netR=-6.00`, `sweep-10` `n=3, netR=-1.84`.
  - `frxEURUSD` M15 (`234` bougies OOS, `coutPrix = 0.00025`, `sha: e2f0c14a5423`) : `ema-9-21` `n=3, netR=0.00`, `donchian-20` `n=5, netR=-0.35`, `bollinger-20` `n=7, netR=-4.00`, `rsi-pullback-50` `n=1, netR=+2.00` (échantillon insuffisant `n=1`), `inside-bar` `n=2, netR=-2.00`, `sweep-10` `n=9, netR=-7.29`.
  - **Verdict : NO-GO** (aucune stratégie ne présente un échantillon suffisant et rentable net de coûts).

---

## 4. Triage des anciennes PR ouvertes sur GitHub

Les 11 PR ouvertes restantes (`#2, #5, #6, #9, #16, #29, #43, #51, #70, #90, #91`) datent du 28 novembre au 14 décembre 2026 et sont antérieures à l'intégration actuelle de `main` (`c71256b`) ; elles n'ont pas été fermées automatiquement sans accord propriétaire, et **aucune** n'a été fusionnée sans CI.

---

## 5. Procédure de retour arrière (Rollback)

1. Point de retour stable documenté : `bd95fcb03cad24ee4d444fdeb2e43d85d05ad96c` (PR #103) ou `c71256b73fa15ba8fbca672c404eb29efce7b852` (PR #107).
2. En cas de régression en production : redéployer l'image/commit du point de retour sur Hostless (les tables PostgreSQL `account`, `strategies`, `strategy_versions`, `evaluations`, `signal_publications`, `journal_signaux` sont conservées sans migration destructive).
3. En cas de perte logique : restaurer depuis la dernière archive chiffrée vérifiée sur R2 (`schoolflow/5trade/postgres/`, dernier run vert **`49372590587`**).
