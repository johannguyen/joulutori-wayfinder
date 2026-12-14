BEGIN;
-- Shadow persistent tables in our own connection. Never change live gift data.
CREATE TEMP TABLE trail_config (LIKE public.trail_config INCLUDING ALL);
CREATE TEMP TABLE trail_draw (LIKE public.trail_draw INCLUDING ALL);
CREATE TEMP TABLE trail_prizes (LIKE public.trail_prizes INCLUDING ALL);
DO $$
DECLARE
    today date := trail_today();
    key text := repeat('a',64);
    receipt text;
    response jsonb;
BEGIN
    INSERT INTO trail_config(singleton,version,gift_cap,gift_odds,staff_key_hash)
        VALUES(true,3,10,20,sha256(convert_to(key,'UTF8')));
    INSERT INTO trail_draw VALUES(true,today-1,4,3);
    INSERT INTO trail_prizes(day,code,player) VALUES(today-1,'yesterday-winner','a')
        RETURNING trail_prizes.receipt::text INTO receipt;
    INSERT INTO trail_prizes(day,code,player) VALUES(today-1,'other-reservation','b');
    INSERT INTO trail_prizes(day,code,player,redeemed_at)
        VALUES(today-1,'old-redemption','c', ((today-1) + time '12:00') AT TIME ZONE 'Europe/Helsinki');
    response := trail_gift_receipt(receipt,true,repeat('b',64));
    IF response IS DISTINCT FROM '{"status":"unauthorized"}'::jsonb THEN
        RAISE EXCEPTION 'Wrong key could read or redeem a gift: %', response;
    END IF;
    response := trail_gift_receipt(receipt,false,key);
    IF response->>'status' IS DISTINCT FROM 'ready'
        OR response->'stock' IS DISTINCT FROM jsonb_build_object('day',today,'remaining',23,'reserved',2,'redeemedToday',0,'redeemedEvent',1) THEN
        RAISE EXCEPTION 'Unexpected rollover stock: %', response;
    END IF;
    response := trail_gift_receipt(receipt,true,key);
    IF response->>'status' IS DISTINCT FROM 'redeemed'
        OR response->'stock' IS DISTINCT FROM jsonb_build_object('day',today,'remaining',22,'reserved',1,'redeemedToday',1,'redeemedEvent',2) THEN
        RAISE EXCEPTION 'An earlier win must count on the handover date: %', response;
    END IF;
    response := trail_gift_receipt(receipt,true,key);
    IF response->>'status' IS DISTINCT FROM 'already-redeemed'
        OR response->'stock' IS DISTINCT FROM jsonb_build_object('day',today,'remaining',22,'reserved',1,'redeemedToday',1,'redeemedEvent',2) THEN
        RAISE EXCEPTION 'Replaying a QR changed stock: %', response;
    END IF;
    UPDATE trail_config SET staff_key_hash=NULL;
    IF trail_gift_receipt(receipt,false,key) IS DISTINCT FROM '{"status":"disabled"}'::jsonb THEN
        RAISE EXCEPTION 'Blank key did not disable redemption';
    END IF;
END $$;
ROLLBACK;
