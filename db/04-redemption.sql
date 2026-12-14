DROP FUNCTION IF EXISTS trail_gift_receipt(text, boolean);

-- Draw carry represents previous allocations that never became prizes.
-- Winning reserves a unit; handing it over consumes it from physical stock.
CREATE OR REPLACE FUNCTION trail_gift_stock(today date) RETURNS jsonb
LANGUAGE sql STABLE AS $$
    WITH inventory AS (
        SELECT greatest(0, c.gift_cap + coalesce(d.carry, 0)
                   + greatest(0, coalesce(today - d.day, 0)) * c.gift_cap
                   - coalesce(d.awarded, 0)) AS unreserved
        FROM trail_config c LEFT JOIN trail_draw d ON d.singleton
        WHERE c.singleton
    ), receipts AS (
        SELECT count(*) FILTER (WHERE redeemed_at IS NULL) AS reserved,
               count(*) FILTER (WHERE redeemed_at IS NOT NULL) AS event_redeemed,
               count(*) FILTER (WHERE (redeemed_at AT TIME ZONE 'Europe/Helsinki')::date = today) AS today_redeemed
        FROM trail_prizes
    )
    SELECT jsonb_build_object('day', today,
        'remaining', inventory.unreserved + receipts.reserved,
        'reserved', receipts.reserved,
        'redeemedToday', receipts.today_redeemed,
        'redeemedEvent', receipts.event_redeemed)
    FROM inventory CROSS JOIN receipts;
$$;

CREATE OR REPLACE FUNCTION trail_gift_receipt(ticket text, redeem boolean, staff_key text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
    p trail_prizes%ROWTYPE;
    expected bytea;
    supplied bytea;
    mismatch integer;
    outcome text;
    used_at timestamptz;
BEGIN
    SELECT staff_key_hash INTO expected FROM trail_config WHERE singleton;
    IF expected IS NULL OR octet_length(expected) <> 32 THEN
        RETURN jsonb_build_object('status','disabled');
    END IF;
    IF staff_key IS NULL OR staff_key !~ '^[a-f0-9]{32,128}$' THEN
        RETURN jsonb_build_object('status','unauthorized');
    END IF;
    supplied := sha256(convert_to(staff_key,'UTF8'));
    SELECT bit_or(get_byte(supplied, i) # get_byte(expected, i)) INTO mismatch FROM generate_series(0,31) i;
    IF mismatch <> 0 THEN RETURN jsonb_build_object('status','unauthorized'); END IF;
    IF ticket IS NULL OR ticket !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
        RETURN jsonb_build_object('status','invalid','stock',trail_gift_stock(trail_today()));
    END IF;
    IF redeem THEN
        -- One UPDATE wins across both backends and all staff devices.
        used_at := clock_timestamp();
        UPDATE trail_prizes SET redeemed_at=used_at
        WHERE receipt=ticket::uuid AND redeemed_at IS NULL RETURNING * INTO p;
        IF FOUND THEN outcome := 'redeemed'; END IF;
    END IF;
    IF outcome IS NULL THEN
        SELECT * INTO p FROM trail_prizes WHERE receipt=ticket::uuid;
        IF NOT FOUND THEN
            RETURN jsonb_build_object('status','invalid','stock',trail_gift_stock(trail_today()));
        END IF;
        outcome := CASE WHEN p.redeemed_at IS NULL THEN 'ready' ELSE 'already-redeemed' END;
    END IF;
    RETURN jsonb_build_object('status',outcome,'name','Secret snowflake badge',
        'day',p.day,'redeemedAt',p.redeemed_at,
        'stock',trail_gift_stock(coalesce((used_at AT TIME ZONE 'Europe/Helsinki')::date,trail_today())));
END;
$$;
