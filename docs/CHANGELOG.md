# Changelog — 5TRADE PRO V2.0

## [2.0.0-rc.1] — En cours (`refactor/5trade-pro-v2`)

### Corrigé
- `api/tests/knowledge-description.test.js` : normalisation des fins de ligne CRLF/LF pour exécution fiable sous Windows et Linux.
- `api/verify.js` : ajout de `connect_timeout: 5` sur la sonde PostgreSQL pour éviter un blocage indéfini lorsque la base distante est inaccessible.

### Documentation
- Création complète du référentiel `docs/` V2.0 (`AUDIT-REPORT.md`, `MASTER-ROADMAP.md`, `IMPLEMENTATION-STATUS.md`, `ARCHITECTURE.md`, `SECURITY-REPORT.md`, `TEST-REPORT.md`, `PERFORMANCE-REPORT.md`, `API-DOCUMENTATION.md`, `DEPLOYMENT-GUIDE.md`, `USER-MANUAL.md`, `CHANGELOG.md`).

### Hérité des commits précédents sur `refactor/5trade-pro-v2`
- `1003a5a` : contrôleur journal transactionnel et blocage explicite de l'exécution courtier.
- `f129b5c` : sérialisation des contrôles de risque et écritures journal dans les transactions PostgreSQL.
- `6e4a292` : câblage `account.js`, `lifecycle.js` et OpenAPI authentifié.
- `f5a8602` : validation centralisée, repository stratégies et traçage `X-Request-ID`.
