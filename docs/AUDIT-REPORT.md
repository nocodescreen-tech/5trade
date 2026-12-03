# 5TRADE PRO V2.0 — Rapport d'Audit Initial

Date : 2026-12-02  
Branche : `refactor/5trade-pro-v2`  
Commit de référence : `1003a5a42c285456e290910050673b3ad0483855`

## 1. Synthèse de l'existant

Le dépôt 5TRADE dispose déjà d'une base avancée issue des PR #14 à #31 :
- **Backend** : Express 5 (`api/server.js`, ~5000+ lignes) avec premiers modules extraits (`api/http/validation.js`, `api/http/request-context.js`, `api/http/openapi.json`, `api/core/lifecycle.js`, `api/controllers/account.js`, `api/controllers/trade-journal.js`, `api/services/trade-journal.js`, `api/repositories/strategies.js`).
- **Persistance** : `api/core/db.js` (PostgreSQL `postgres` 3.4.9 + schéma `api/db/schema-phase2.sql`), transactions sérialisées pour le journal de trading (`withTradeTransaction`).
- **Moteurs** : `api/engine/` (SMC/structure, signals, backtest, walk-forward, market-replay, paper-observations), `api/data-engine/`, `api/market-intelligence/`, `api/risk/`, `api/deriv/client.js`, `api/delivery/` (Telegram, alerts, backup, exportPDF, macro-alerts).
- **Frontend** : `frontend/src/app.jsx` (monolithique, 488 Ko compilé en `frontend/build/app.js` 548 Ko via `frontend/build.js`), Lightweight Charts, `design-tokens.css`, `terminal.css`, `motion.css`.

## 2. Métriques de référence (Baseline)

| Vérification | Résultat initial | Observations |
|---|---|---|
| `node frontend/build.js` | **OK** | `app.js` (548 Ko), `reactbits.js` (84 Ko) |
| `node --test api/tests/*.test.js` | **147 pass / 11 fail / 4 skip** (162 total) | 7 échecs CRLF dans `knowledge-description.test.js` ; 4 timeouts CPU dans `production-storage-policy.test.js` |
| `npm test` (`api/verify.js`) | **Bloqué sur PG** | `admin = postgres(adminUrl)` sans `connect_timeout` sur `DATABASE_URL` distant |

## 3. Matrice des anomalies détectées

| ID | Gravité | Zone | Anomalie | Action prévue |
|---|---|---|---|---|
| AUD-01 | Moyenne | `api/tests/knowledge-description.test.js` | Extraction de `server.js` échoue sous Windows (CRLF `\r\n` vs `\n`) | Normaliser les fins de ligne dans le test |
| AUD-02 | Moyenne | `api/verify.js` | Connexion PostgreSQL sans `connect_timeout` bloque indéfiniment si la base distante est inaccessible | Ajouter `connect_timeout: 5` |
| AUD-03 | Basse | Racine / Frontend | Fichiers de prototype et captures versionnés (`capture-graphique-zones.png`, `frontend/prototype-redesign.html`) | Nettoyer en Phase 0 |
| AUD-04 | Haute | Backend | `api/server.js` reste monolithique pour de nombreuses routes et services | Modulariser progressivement (Lot 01) |
| AUD-05 | Haute | PostgreSQL | Utilisation de blobs JSON pour certains états, migrations et sauvegardes à durcir | Durcir en Lot 02 |
| AUD-06 | Haute | Frontend | `frontend/src/app.jsx` monolithique (488 Ko), thème clair non validé | Modulariser et auditer le design system (Lots 17-19) |
| AUD-07 | Haute | Documentation | Documentation V2.0 incomplète (`docs/` manque les 11 documents cibles) | Créer et maintenir tous les documents |
