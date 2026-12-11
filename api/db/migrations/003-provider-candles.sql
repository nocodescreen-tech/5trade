-- Archives cloisonnées par fournisseur, instrument et unité.
-- Une installation neuve doit pouvoir les lire avant toute ingestion.
CREATE TABLE IF NOT EXISTS provider_candles (
 provider text NOT NULL, symbol text NOT NULL, timeframe text NOT NULL,
 t bigint NOT NULL, o numeric NOT NULL, h numeric NOT NULL,
 l numeric NOT NULL, c numeric NOT NULL, v numeric,
 ingested_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (provider,symbol,timeframe,t),
 CHECK (t>=0 AND l>0 AND h>=l AND o BETWEEN l AND h AND c BETWEEN l AND h AND (v IS NULL OR v>=0))
);
