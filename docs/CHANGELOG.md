# Changelog — 5TRADE PRO V2.0

## [2.0.0-rc.1] — En cours (`refactor/5trade-pro-v2`)

### Ajouté
- `api/engine/market-radar.js` : classement d'opportunités Market Radar avec allowlist stricte, déduplication et fraîcheur.
- `frontend/src/features/command-palette.js` : Command Palette & recherche globale V2.0.
- `api/http/metrics.js` : télémétrie latence P50/P95/P99 bornée (SLO 300 ms) et snapshot RAM.
- `api/engine/signal-lifecycle.js` : états canoniques Signal Engine (`WAITING`/`BUY`/`SELL`/`BLOCKED`/`EXPIRED`/`INVALIDATED`), validation niveaux/R:R, déduplication et expiration.
- `api/controllers/preferences.js` : contrôleur préférences utilisateur (`XAUUSD`, marchés secondaires, profil MTF, thème, langue, Kinshasa).
- `frontend/design-tokens.css` : palette institutionnelle 5TRADE PRO V2.0 (Dark & Light symétriques, `#F97316`, `#0B0E12`, `#13171D`, `#10B981`, `#EF4444`, `#3B82F6`).
- `api/ai/model-registry.js` : registre de modèles IA par capacité, circuit breaker par modèle et détecteur d'injection de prompt.
- `api/market-intelligence/macro-policy.js` : filtrage macro `XAUUSD`, formatage heure de Kinshasa et fenêtre de restriction configurable.
- `api/data-engine/provider-interface.js` : interface fournisseur commune (XAUUSD défaut, cache borné, `isCached` vs `isRealtime`, latence et fraîcheur).
- `api/strategy-engine/quarantine.js` : machine à états stratégies (`DRAFT` → `ACTIVE` / `QUARANTINED`) et blocage du code exécutable arbitraire.
- `api/risk/risk-guard.js` : garde-fou Risk Engine indépendant de l'IA (kill switch, données périmées, contrat inconnu, plafonds de pertes, cooldown).
- `api/db/migrator.js` & `api/db/migrations/001-v2-core-tables.sql` : migrations PostgreSQL versionnées, idempotentes et protégées contre les opérations destructives (`schema_migrations`, `user_preferences`, `strategy_quarantine`, `background_jobs`, `economic_events`, `system_events`).
- `api/queues/job-queue.js` : file de tâches persistante avec idempotence, leases et backoff exponentiel.
- `api/http/openapi.json` : couverture des routes `/api/openapi.json`, `/api/strategies`, `/api/trades`, `/api/trades/stats`, `/api/trades/{id}`.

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
