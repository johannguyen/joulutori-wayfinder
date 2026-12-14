CREATE OR REPLACE FUNCTION trail_gift_receipt(ticket text, redeem boolean) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE p trail_prizes%ROWTYPE;
BEGIN
    IF ticket IS NULL OR ticket !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
        RETURN jsonb_build_object('status','invalid');
    END IF;
    IF redeem THEN
        -- One UPDATE wins across both backends and all staff devices.
        UPDATE trail_prizes SET redeemed_at=clock_timestamp()
        WHERE receipt=ticket::uuid AND redeemed_at IS NULL RETURNING * INTO p;
        IF FOUND THEN
            RETURN jsonb_build_object('status','redeemed','name','Secret snowflake badge',
                'day',p.day,'redeemedAt',p.redeemed_at);
        END IF;
    END IF;
    SELECT * INTO p FROM trail_prizes WHERE receipt=ticket::uuid;
    IF NOT FOUND THEN RETURN jsonb_build_object('status','invalid'); END IF;
    RETURN jsonb_build_object('status',CASE WHEN p.redeemed_at IS NULL THEN 'ready' ELSE 'already-redeemed' END,
        'name','Secret snowflake badge','day',p.day,'redeemedAt',p.redeemed_at);
END;
$$;
