CREATE OR REPLACE FUNCTION trail_import_legacy(snapshot jsonb) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
    pair record;
    prize jsonb;
    sign text;
    historic_day date := (snapshot#>>'{meta,day}')::date;
    version_id integer := (SELECT version FROM trail_config);
    imported integer := 0;
BEGIN
    PERFORM pg_advisory_xact_lock(37681073);
    -- Never let an old snapshot overwrite new rounds or award new prizes.
    IF EXISTS(SELECT 1 FROM trail_imports WHERE source='node-v1') OR EXISTS(SELECT 1 FROM trail_rounds)
        OR EXISTS(SELECT 1 FROM trail_draw) OR EXISTS(SELECT 1 FROM trail_visits) THEN
        RETURN 0;
    END IF;
    FOR pair IN SELECT * FROM jsonb_each(coalesce(snapshot->'sessions','{}')) LOOP
        IF (pair.value->>'version')::integer=version_id THEN
            PERFORM trail_store_round(pair.key,pair.value);
            imported := imported+1;
        END IF;
    END LOOP;
    FOR pair IN SELECT * FROM jsonb_each(coalesce(snapshot->'stallVisits','{}')) LOOP
        INSERT INTO trail_visits
        VALUES(pair.key,ARRAY(SELECT jsonb_array_elements_text(pair.value->'stalls')),
            to_timestamp((pair.value->>'at')::double precision/1000)+interval '36 hours');
    END LOOP;
    IF historic_day IS NOT NULL THEN
        INSERT INTO trail_draw(day,carry,awarded) VALUES(historic_day,
            coalesce((snapshot#>>'{meta,carry}')::bigint,0),coalesce((snapshot#>>'{meta,giftCount}')::integer,0));
        FOR pair IN SELECT * FROM jsonb_each(coalesce(snapshot->'visited','{}')) LOOP
            FOR sign IN SELECT jsonb_array_elements_text(pair.value) LOOP
                INSERT INTO trail_scans VALUES(historic_day,pair.key,sign) ON CONFLICT DO NOTHING;
            END LOOP;
        END LOOP;
        FOR pair IN SELECT * FROM jsonb_each(coalesce(snapshot->'gifts','{}')) LOOP
            FOR prize IN SELECT jsonb_array_elements(CASE jsonb_typeof(pair.value)
                WHEN 'array' THEN pair.value ELSE jsonb_build_array(pair.value) END) LOOP
                INSERT INTO trail_prizes(day,code,player) VALUES(historic_day,prize->>'code',pair.key) ON CONFLICT(code) DO NOTHING;
            END LOOP;
        END LOOP;
    END IF;
    INSERT INTO trail_imports VALUES('node-v1');
    RETURN imported;
END $$;
