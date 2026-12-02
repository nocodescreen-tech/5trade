# 5TRADE PRO V2.0 — Rapport de Tests

Date : 2026-12-02  
Branche : `refactor/5trade-pro-v2`

## 1. Résultats de référence (Baseline)

- `node frontend/build.js` : **PASS** (`app.js` 548 Ko, `reactbits.js` 84 Ko)
- `node --test api/tests/*.test.js` : 147 PASS / 11 FAIL / 4 SKIP avant correctif CRLF Windows.

## 2. Correctifs appliqués

- `api/tests/knowledge-description.test.js` : normalisation `\r\n -> \n` pour compatibilité Windows.
- `api/verify.js` : ajout de `connect_timeout: 5` sur la sonde PostgreSQL pour éviter les blocages infinis.

## 3. Résultats après correctifs

- `node --test api/tests/*.test.js` : **158 PASS / 0 FAIL / 4 SKIP** (162 total, 15,8 s).
  - Les 4 tests ignorés correspondent aux sondes externes optionnelles (Deriv live / PostgreSQL distant).
- `node frontend/build.js` : **PASS** (`app.js` 548 Ko, `reactbits.js` 84 Ko).
