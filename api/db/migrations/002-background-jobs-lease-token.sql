-- 5TRADE PRO V2.0 — Migration 002 : jeton de bail (fencing) pour la file persistante.
-- ADDITIVE & IDEMPOTENTE. Un worker dont le bail a expiré et a été repris par un
-- autre worker ne peut plus écrire : complete/fail exigent le jeton courant.
ALTER TABLE background_jobs ADD COLUMN IF NOT EXISTS lease_token text;
ALTER TABLE background_jobs ADD COLUMN IF NOT EXISTS locked_by text;
CREATE INDEX IF NOT EXISTS idx_background_jobs_expired_leases
  ON background_jobs (queue, locked_until) WHERE status = 'running';
