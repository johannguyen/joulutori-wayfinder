CREATE TABLE IF NOT EXISTS trail_config (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    version integer NOT NULL,
    gift_cap integer NOT NULL CHECK (gift_cap BETWEEN 0 AND 100),
    gift_odds numeric NOT NULL CHECK (gift_odds BETWEEN 0 AND 40000)
);

ALTER TABLE trail_config ADD COLUMN IF NOT EXISTS staff_key_hash bytea;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='trail_config'::regclass
        AND attname='gift_odds' AND atttypid='integer'::regtype) THEN
        ALTER TABLE trail_config ALTER COLUMN gift_odds TYPE numeric;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS trail_nodes (
    id text PRIMARY KEY, kind text NOT NULL, x double precision NOT NULL, y double precision NOT NULL
);
CREATE TABLE IF NOT EXISTS trail_edges (
    a text NOT NULL, b text NOT NULL, id text NOT NULL, meters double precision NOT NULL,
    PRIMARY KEY (a, b)
);

CREATE TABLE IF NOT EXISTS trail_rounds (
    token text PRIMARY KEY,
    player text UNIQUE NOT NULL,
    destination text NOT NULL,
    expires_at timestamptz NOT NULL,
    reserved_until timestamptz NOT NULL,
    reserved_edges text[] NOT NULL,
    state jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS trail_round_expiry ON trail_rounds(expires_at);
CREATE INDEX IF NOT EXISTS trail_intent_expiry ON trail_rounds(reserved_until);

CREATE TABLE IF NOT EXISTS trail_visits (
    player text PRIMARY KEY, stalls text[] NOT NULL, expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS trail_visit_expiry ON trail_visits(expires_at);

CREATE TABLE IF NOT EXISTS trail_draw (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    day date NOT NULL, carry bigint NOT NULL, awarded integer NOT NULL
);
CREATE TABLE IF NOT EXISTS trail_scans (
    day date NOT NULL, player text NOT NULL, checkpoint text NOT NULL,
    PRIMARY KEY (day, player, checkpoint)
);
CREATE TABLE IF NOT EXISTS trail_prizes (
    day date NOT NULL, code text PRIMARY KEY, player text NOT NULL,
    award_id bigint GENERATED ALWAYS AS IDENTITY
);
-- The old display code is not an authentication credential.
ALTER TABLE trail_prizes ADD COLUMN IF NOT EXISTS receipt uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE trail_prizes ADD COLUMN IF NOT EXISTS redeemed_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS trail_prize_receipt ON trail_prizes(receipt);
CREATE INDEX IF NOT EXISTS trail_prize_player ON trail_prizes(day, player);
CREATE TABLE IF NOT EXISTS trail_imports (source text PRIMARY KEY);

-- Import exactly the graph version loaded by both native planners.
DROP FUNCTION IF EXISTS trail_configure(jsonb, integer, integer);
CREATE OR REPLACE FUNCTION trail_configure(graph jsonb, cap integer, odds numeric) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE ver integer := coalesce((graph->>'layoutVersion')::integer, 2);
BEGIN
    PERFORM pg_advisory_xact_lock(37681073);
    INSERT INTO trail_config(version, gift_cap, gift_odds) VALUES(ver, cap, odds)
        ON CONFLICT(singleton) DO UPDATE SET version=excluded.version, gift_cap=excluded.gift_cap, gift_odds=excluded.gift_odds;
    DELETE FROM trail_rounds WHERE (state->>'version')::integer IS DISTINCT FROM ver;
    DELETE FROM trail_nodes;
    DELETE FROM trail_edges;
    INSERT INTO trail_nodes SELECT n.id, n.kind, n.x, n.y
    FROM jsonb_to_recordset(graph->'nodes') AS n(id text, kind text, x double precision, y double precision);
    INSERT INTO trail_edges SELECT e.a,e.b,e.id,e.meters
    FROM jsonb_to_recordset(graph->'edges') AS e(a text,b text,id text,meters double precision)
    UNION ALL SELECT e.b,e.a,e.id,e.meters
    FROM jsonb_to_recordset(graph->'edges') AS e(a text,b text,id text,meters double precision);
END $$;
