-- 5TRADE PRO V2.0 — Migration 001 : Tables cœur V2 (ADDITIVE & IDEMPOTENTE)
-- Aucun DROP, aucun TRUNCATE, aucune modification destructive des tables existantes.

CREATE TABLE IF NOT EXISTS schema_migrations (
  version       text PRIMARY KEY,
  checksum      text NOT NULL,
  applied_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id             text PRIMARY KEY,
  default_instrument  text NOT NULL DEFAULT 'XAUUSD',
  secondary_markets   text[] NOT NULL DEFAULT '{}',
  timeframe_profile   jsonb NOT NULL DEFAULT '{"bias":"1h","structure":"30m","entry":"5m"}'::jsonb,
  theme               text NOT NULL DEFAULT 'dark' CHECK (theme IN ('dark','light','system')),
  locale              text NOT NULL DEFAULT 'fr' CHECK (locale IN ('fr','en')),
  timezone            text NOT NULL DEFAULT 'Africa/Kinshasa',
  notifications       jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS strategy_quarantine (
  id             bigserial PRIMARY KEY,
  strategy_id    text NOT NULL,
  version        text,
  reason         text NOT NULL,
  details        jsonb NOT NULL DEFAULT '{}'::jsonb,
  quarantined_at timestamptz NOT NULL DEFAULT now(),
  resolved_at    timestamptz,
  resolved_by    text
);
CREATE INDEX IF NOT EXISTS idx_strategy_quarantine_active
  ON strategy_quarantine (strategy_id) WHERE resolved_at IS NULL;

CREATE TABLE IF NOT EXISTS background_jobs (
  id             text PRIMARY KEY,
  queue          text NOT NULL,
  job_type       text NOT NULL,
  idempotency_key text UNIQUE,
  payload        jsonb NOT NULL DEFAULT '{}'::jsonb,
  status         text NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending','running','completed','failed','cancelled')),
  attempts       integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts   integer NOT NULL DEFAULT 3 CHECK (max_attempts >= 1),
  run_after      timestamptz NOT NULL DEFAULT now(),
  locked_until   timestamptz,
  last_error     text,
  result         jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_background_jobs_runnable
  ON background_jobs (queue, status, run_after);

CREATE TABLE IF NOT EXISTS economic_events (
  id             text PRIMARY KEY,
  source         text NOT NULL,
  title          text NOT NULL,
  currency       text NOT NULL,
  impact         text NOT NULL CHECK (impact IN ('low','medium','high')),
  scheduled_at   timestamptz NOT NULL,
  previous_val   text,
  forecast_val   text,
  actual_val     text,
  affects_gold   boolean NOT NULL DEFAULT false,
  raw            jsonb NOT NULL DEFAULT '{}'::jsonb,
  fetched_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_economic_events_schedule
  ON economic_events (scheduled_at DESC, impact);

CREATE TABLE IF NOT EXISTS system_events (
  id             bigserial PRIMARY KEY,
  request_id     text,
  category       text NOT NULL,
  severity       text NOT NULL DEFAULT 'info' CHECK (severity IN ('debug','info','warn','error','critical')),
  message        text NOT NULL,
  metadata       jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_system_events_recent
  ON system_events (category, created_at DESC);
