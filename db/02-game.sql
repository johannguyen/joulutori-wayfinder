CREATE OR REPLACE FUNCTION trail_reply(status integer, body jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$ SELECT jsonb_build_object('status', status, 'body', body) $$;
CREATE OR REPLACE FUNCTION trail_error(status integer, message text) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$ SELECT trail_reply(status, jsonb_build_object('error', message)) $$;
CREATE OR REPLACE FUNCTION trail_today() RETURNS date
LANGUAGE sql STABLE AS $$ SELECT (now() AT TIME ZONE 'Europe/Helsinki')::date $$;
CREATE OR REPLACE FUNCTION trail_millis() RETURNS bigint
LANGUAGE sql STABLE AS $$ SELECT floor(extract(epoch FROM now()) * 1000)::bigint $$;
CREATE OR REPLACE FUNCTION trail_sign(node text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN node LIKE 'front-%' THEN 'stall-' || substr(node, 7) ELSE node END $$;

CREATE OR REPLACE FUNCTION trail_visit_list(browser text) RETURNS text[]
LANGUAGE sql STABLE AS $$
    SELECT coalesce((SELECT stalls FROM trail_visits WHERE player=browser AND expires_at>now()), ARRAY[]::text[])
$$;
CREATE OR REPLACE FUNCTION trail_visit(browser text, sign text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE past text[] := trail_visit_list(browser);
BEGIN
    IF NOT EXISTS (SELECT 1 FROM trail_nodes WHERE id=sign AND kind='stall') THEN RETURN; END IF;
    IF NOT sign=ANY(past) THEN past := array_append(past, sign); END IF;
    INSERT INTO trail_visits VALUES(browser,past,now()+interval '36 hours')
    ON CONFLICT(player) DO UPDATE SET stalls=excluded.stalls, expires_at=excluded.expires_at;
END $$;

CREATE OR REPLACE FUNCTION trail_leg_edges(leg jsonb) RETURNS text[]
LANGUAGE sql STABLE AS $$
    SELECT coalesce(array_agg(DISTINCT m.id), ARRAY[]::text[])
    FROM jsonb_array_elements_text(leg->'points') WITH ORDINALITY AS a(node, n)
    JOIN jsonb_array_elements_text(leg->'points') WITH ORDINALITY AS b(node, n) ON b.n=a.n+1
    JOIN trail_edges m ON m.a=a.node AND m.b=b.node
$$;
CREATE OR REPLACE FUNCTION trail_context(browser text) RETURNS jsonb
LANGUAGE sql STABLE AS $$
    WITH live AS MATERIALIZED (
        SELECT destination,reserved_edges FROM trail_rounds
        WHERE reserved_until>now() AND expires_at>now() AND player<>browser
    ), lanes AS (
        SELECT edge,count(*) AS demand FROM live CROSS JOIN LATERAL unnest(reserved_edges) edge GROUP BY edge
    ), destinations AS (
        SELECT destination,count(*) AS demand FROM live GROUP BY destination
    )
    SELECT jsonb_build_object('visited',trail_visit_list(browser),
        'assigned',coalesce((SELECT jsonb_object_agg(edge,demand) FROM lanes),'{}'::jsonb),
        'destinations',coalesce((SELECT jsonb_object_agg(destination,demand) FROM destinations),'{}'::jsonb))
$$;
CREATE OR REPLACE FUNCTION trail_can_reserve(browser text, leg jsonb, limits jsonb) RETURNS boolean
LANGUAGE sql STABLE AS $$
    SELECT jsonb_typeof(limits)='object' AND NOT EXISTS (
        SELECT 1 FROM unnest(trail_leg_edges(leg)) lane
        WHERE coalesce((limits->>lane)::integer,0) <= (
            SELECT count(*) FROM trail_rounds
            WHERE player<>browser AND reserved_until>now() AND expires_at>now() AND lane=ANY(reserved_edges)
        )
    )
$$;

CREATE OR REPLACE FUNCTION trail_valid_path(path jsonb, origin text, target text) RETURNS boolean
LANGUAGE plpgsql STABLE AS $$
DECLARE n integer;
BEGIN
    IF jsonb_typeof(path) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
    n := jsonb_array_length(path);
    IF n<2 OR n>(SELECT count(*) FROM trail_nodes) OR path->>0 IS DISTINCT FROM origin
        OR path->>-1 IS DISTINCT FROM target THEN RETURN false; END IF;
    RETURN (SELECT count(DISTINCT id)=n FROM jsonb_array_elements_text(path) id)
        AND (SELECT count(*)=n-1 FROM jsonb_array_elements_text(path) WITH ORDINALITY AS a(node,i)
            JOIN jsonb_array_elements_text(path) WITH ORDINALITY AS b(node,i) ON b.i=a.i+1
            JOIN trail_edges e ON (e.a,e.b)=(a.node,b.node));
END $$;

CREATE OR REPLACE FUNCTION trail_legs(path jsonb, excluded text[], past text[], first_leg boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
    last integer := jsonb_array_length(path)-1;
    ignored text[] := array_append(array_append(excluded,trail_sign(path->>0)),path->>-1);
    candidates integer[] := ARRAY[]::integer[];
    selected integer[] := ARRAY[]::integer[];
    chosen integer; n integer; amount integer; jitter integer; i integer; bucket integer;
    sign text; first integer := 0; meters double precision := 0; steps jsonb; legs jsonb := '[]';
BEGIN
    FOR i IN 1..last-1 LOOP
        sign := trail_sign(path->>i);
        IF NOT sign=ANY(ignored) AND EXISTS(SELECT 1 FROM trail_nodes WHERE id=sign AND kind IN ('stall','gate')) THEN
            candidates := array_append(candidates,i);
            ignored := array_append(ignored,sign);
        END IF;
    END LOOP;
    n := cardinality(candidates);
    jitter := CASE WHEN n>=7 THEN floor(random()*6)::integer ELSE 0 END;
    amount := greatest(CASE WHEN first_leg AND n>=2 THEN 1 ELSE 0 END,
        least(n,3*n/10+CASE WHEN random()*10<(3*n)%10 THEN 1 ELSE 0 END+
            CASE jitter WHEN 1 THEN 1 WHEN 2 THEN -1 ELSE 0 END));
    FOR bucket IN 0..amount-1 LOOP
        SELECT candidate INTO chosen
        FROM unnest(candidates) WITH ORDINALITY AS t(candidate,ord)
        JOIN trail_nodes x ON x.id=trail_sign(path->>candidate)
        WHERE ord>bucket*n/amount AND ord<=(bucket+1)*n/amount
        ORDER BY (x.kind='stall' AND NOT x.id=ANY(past)) DESC, random() LIMIT 1;
        selected := array_append(selected,chosen);
    END LOOP;
    FOR i IN 1..last LOOP
        meters := meters + (SELECT e.meters FROM trail_edges e WHERE e.a=path->>(i-1) AND e.b=path->>i);
        IF i=last OR i=ANY(selected) THEN
            SELECT jsonb_agg(path->idx ORDER BY idx) INTO steps FROM generate_series(first,i) idx;
            legs := legs || jsonb_build_array(jsonb_build_object('from',path->>first,
                'checkpoint',trail_sign(path->>i),'anchor',path->>i,'points',steps,'meters',meters));
            first := i;
            meters := 0;
        END IF;
    END LOOP;
    RETURN legs;
END $$;

CREATE OR REPLACE FUNCTION trail_store_round(round_token text, walk jsonb) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
    leg jsonb := (walk->'legs')->((walk->>'index')::integer);
    checked timestamptz := to_timestamp(coalesce((walk->>'lastCheckInAt')::double precision,
        (walk->>'assignedAt')::double precision, (walk->>'created')::double precision)/1000);
    planned timestamptz := to_timestamp(coalesce((walk->>'assignedAt')::double precision,
        (walk->>'created')::double precision)/1000);
    intent timestamptz := CASE WHEN leg IS NULL THEN '-infinity'::timestamptz ELSE planned
        + make_interval(secs=>greatest(45,least(180,30+(leg->>'meters')::double precision/1.1))) END;
BEGIN
    INSERT INTO trail_rounds(token,player,destination,expires_at,reserved_until,reserved_edges,state)
    VALUES(round_token,walk->>'player',walk->>'to',checked+interval '3 hours',intent,trail_leg_edges(leg),walk)
    ON CONFLICT(player) DO UPDATE SET token=excluded.token,destination=excluded.destination,
        expires_at=excluded.expires_at,reserved_until=excluded.reserved_until,
        reserved_edges=excluded.reserved_edges,state=excluded.state;
END $$;

CREATE OR REPLACE FUNCTION trail_view(round_token text, walk jsonb, replayed boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE
    idx integer := (walk->>'index')::integer;
    prior jsonb := CASE WHEN idx>0 THEN (walk->'legs')->(idx-1) END;
    leg jsonb := (walk->'legs')->idx;
    next_leg jsonb;
    earned jsonb;
BEGIN
    IF leg IS NOT NULL THEN
        SELECT jsonb_build_object('checkpoint',leg->>'checkpoint','meters',leg->'meters',
            'points',jsonb_agg(jsonb_build_object('x',n.x,'y',n.y) ORDER BY q.ord))
        INTO next_leg
        FROM jsonb_array_elements_text(leg->'points') WITH ORDINALITY AS q(node,ord) JOIN trail_nodes n ON n.id=q.node;
    END IF;
    SELECT jsonb_agg(jsonb_build_object('name','Secret snowflake badge','code',p.code,'receipt',p.receipt,'day',p.day) ORDER BY p.award_id)
        INTO earned FROM trail_prizes p WHERE p.day=trail_today() AND p.player=walk->>'player';
    RETURN jsonb_build_object('token',round_token,'marker',coalesce(prior->>'checkpoint',walk->>'start'),
        'position',coalesce(prior->>'anchor',walk->>'start'),'index',idx,'next',next_leg,
        'cameraAt',walk->'cameraAt','stamp',CASE WHEN idx>0 THEN (walk->'history')->(idx-1) END,
        'complete',leg IS NULL,'backend',walk->>'backend','replayed',replayed)
        || CASE WHEN earned IS NOT NULL THEN jsonb_build_object('earned',earned) ELSE '{}'::jsonb END;
END $$;

CREATE OR REPLACE FUNCTION trail_prepare(cmd text, browser text, input jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE
    w trail_rounds%ROWTYPE;
    idx integer;
    start_id text := input->>'start';
    sign text := input->>'checkpoint';
    leg jsonb;
BEGIN
    IF browser IS NULL OR browser !~ '^[a-f0-9]{32}$' OR jsonb_typeof(input) IS DISTINCT FROM 'object' THEN
        RETURN trail_error(400,'Invalid trail request.');
    END IF;
    IF cmd='start' THEN
        IF NOT EXISTS(SELECT 1 FROM trail_nodes WHERE id=start_id AND kind IN ('stall','gate')) THEN
            RETURN trail_error(400,'Unrecognized market sign.');
        END IF;
        SELECT * INTO w FROM trail_rounds WHERE player=browser AND expires_at>now();
        IF FOUND AND coalesce(input->'force','false'::jsonb)<>'true'::jsonb AND w.state->>'start'=start_id
            AND (w.state->'legs')->((w.state->>'index')::integer) IS NOT NULL THEN
            RETURN trail_reply(200,trail_view(w.token,w.state));
        END IF;
        RETURN jsonb_build_object('status',0,'context',trail_context(browser));
    END IF;
    IF cmd NOT IN ('resume','leave','scan') THEN RETURN trail_error(404,'Unknown trail endpoint'); END IF;
    IF coalesce(input->>'token','') !~ '^[a-f0-9]{48}$' THEN
        RETURN CASE WHEN cmd='leave' THEN trail_error(400,'Invalid trail.')
            ELSE trail_error(404,'This trail ended. Scan a sign to start again.') END;
    END IF;
    SELECT * INTO w FROM trail_rounds WHERE token=input->>'token' AND expires_at>now();
    IF NOT FOUND AND cmd='leave' THEN RETURN trail_reply(200,'{"left":true}'); END IF;
    IF w.player IS DISTINCT FROM browser THEN RETURN trail_error(404,'This trail ended. Scan a sign to start again.'); END IF;
    IF cmd='resume' THEN RETURN trail_reply(200,trail_view(w.token,w.state)); END IF;
    IF cmd='leave' THEN RETURN '{"status":0}'; END IF;
    IF jsonb_typeof(input->'index') IS DISTINCT FROM 'number' OR coalesce(input->>'index','') !~ '^-?[0-9]{1,6}$'
        OR sign IS NULL OR sign !~ '^[a-z0-9-]{1,48}$' THEN
        RETURN trail_error(400,'Invalid checkpoint scan.');
    END IF;
    idx := (input->>'index')::integer;
    IF idx<0 THEN RETURN trail_error(409,'That isn’t the next checkpoint. Follow the revealed footsteps.'); END IF;
    leg := (w.state->'legs')->idx;
    IF idx<(w.state->>'index')::integer AND leg->>'checkpoint'=sign THEN
        RETURN trail_reply(200,trail_view(w.token,w.state,true));
    END IF;
    IF idx<>(w.state->>'index')::integer OR leg->>'checkpoint' IS DISTINCT FROM sign THEN
        RETURN trail_error(409,'That isn’t the next checkpoint. Follow the revealed footsteps.');
    END IF;
    IF idx=jsonb_array_length(w.state->'legs')-1 THEN RETURN '{"status":0}'; END IF;
    RETURN jsonb_build_object('status',0,'context',trail_context(browser),
        'point',jsonb_build_object('start',leg->>'anchor','to',w.destination));
END $$;

CREATE OR REPLACE FUNCTION trail_apply(cmd text, browser text, input jsonb, plan jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
    prep jsonb;
    w trail_rounds%ROWTYPE;
    cfg trail_config%ROWTYPE;
    draw trail_draw%ROWTYPE;
    round_token text := input->>'token';
    start_id text := input->>'start';
    sign text := input->>'checkpoint';
    path jsonb := plan->'path';
    target text := plan->>'to';
    engine text := plan->>'backend';
    legs jsonb; updated jsonb; history jsonb; excluded text[];
    idx integer;
    at_ms bigint := trail_millis();
    today date := trail_today();
    accepted boolean := false;
    won boolean := false;
    new_scan boolean;
    remaining integer;
BEGIN
    -- Recheck after planning: only this transaction may advance a round or
    -- allocate aisle slots and gifts, regardless of which API it entered.
    IF NOT pg_try_advisory_xact_lock(37681073) THEN
        RETURN trail_error(503,'Trail is busy. Please try again later.');
    END IF;
    prep := trail_prepare(cmd,browser,input);
    IF prep->>'status'<>'0' THEN RETURN prep; END IF;
    IF cmd='leave' THEN
        DELETE FROM trail_rounds WHERE token=round_token AND player=browser;
        RETURN trail_reply(200,'{"left":true}');
    END IF;
    SELECT * INTO STRICT cfg FROM trail_config;
    IF cmd='start' THEN
        IF engine IS NULL OR engine NOT IN ('rust','dotnet') OR NOT trail_valid_path(path,start_id,target)
            OR NOT EXISTS(SELECT 1 FROM trail_nodes WHERE id=target AND kind='stall') THEN
            RETURN trail_error(503,'The route engine is unavailable. Try scanning again shortly.');
        END IF;
        IF NOT EXISTS(SELECT 1 FROM trail_rounds WHERE player=browser)
            AND (SELECT count(*) FROM trail_rounds WHERE expires_at>now())>=80000 THEN
            RETURN trail_error(503,'Trail is busy. Please try again later.');
        END IF;
        legs := trail_legs(path,ARRAY[]::text[],trail_visit_list(browser),true);
        IF trail_can_reserve(browser,legs->0,plan->'limits') IS NOT TRUE THEN
            RETURN trail_error(429,'Paths are busy. Try again shortly.');
        END IF;
        round_token := replace(gen_random_uuid()::text,'-','') || substr(replace(gen_random_uuid()::text,'-',''),1,16);
        updated := jsonb_build_object('player',browser,'start',start_id,'to',target,'legs',legs,
            'backend',engine,'cameraAt',plan->'cameraAt','index',0,'history','[]'::jsonb,'created',at_ms,
            'lastCheckInAt',at_ms,'assignedAt',at_ms,'version',cfg.version);
        PERFORM trail_visit(browser,start_id);
        PERFORM trail_store_round(round_token,updated);
        RETURN trail_reply(200,trail_view(round_token,updated));
    END IF;

    SELECT * INTO STRICT w FROM trail_rounds WHERE token=round_token AND player=browser;
    idx := (input->>'index')::integer;
    updated := w.state;
    IF prep ? 'point' THEN
        IF engine IS NULL OR engine NOT IN ('rust','dotnet')
            OR target IS DISTINCT FROM w.destination OR NOT trail_valid_path(path,prep#>>'{point,start}',w.destination) THEN
            RETURN trail_error(503,'The route engine is unavailable. Try scanning again shortly.');
        END IF;
        SELECT array_agg(value->>'checkpoint') INTO excluded
            FROM jsonb_array_elements(w.state->'legs') WITH ORDINALITY WHERE ordinality<=idx+1;
        legs := trail_legs(path,array_append(excluded,w.state->>'start'),trail_visit_list(browser),false);
        IF trail_can_reserve(browser,legs->0,plan->'limits') IS NOT TRUE THEN
            RETURN trail_error(429,'Paths are busy. Try again shortly.');
        END IF;
        SELECT jsonb_agg(value ORDER BY ordinality) INTO history
            FROM jsonb_array_elements(w.state->'legs') WITH ORDINALITY WHERE ordinality<=idx+1;
        updated := updated || jsonb_build_object('legs',history||legs,'backend',engine,'cameraAt',plan->'cameraAt');
        accepted := true;
    END IF;
    SELECT * INTO draw FROM trail_draw;
    IF NOT FOUND THEN
        INSERT INTO trail_draw(day,carry,awarded) VALUES(today,0,0) RETURNING * INTO draw;
    ELSIF draw.day<today THEN
        UPDATE trail_draw SET day=today, carry=greatest(0,draw.carry+(today-draw.day)*cfg.gift_cap-draw.awarded), awarded=0
        RETURNING * INTO draw;
    END IF;
    INSERT INTO trail_scans VALUES(today,browser,sign) ON CONFLICT DO NOTHING;
    new_scan := FOUND;
    remaining := cfg.gift_cap-draw.awarded;
    IF new_scan AND remaining>0 THEN
        won := random()*40000 < least(40000, cfg.gift_odds*(draw.carry+remaining)::numeric/cfg.gift_cap);
        IF won THEN
            INSERT INTO trail_prizes(day,code,player) VALUES(today,upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),browser);
            UPDATE trail_draw SET awarded=awarded+1;
        END IF;
    END IF;
    PERFORM trail_visit(browser,sign);
    updated := updated || jsonb_build_object('index',idx+1,'lastCheckInAt',at_ms,'assignedAt',at_ms,
        'history',(w.state->'history')||jsonb_build_array(jsonb_build_object('checkpoint',sign,'won',won,'routeRefreshed',accepted)));
    PERFORM trail_store_round(round_token,updated);
    RETURN trail_reply(200,trail_view(round_token,updated));
END $$;

CREATE OR REPLACE FUNCTION trail_sweep() RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE removed integer;
BEGIN
    IF NOT pg_try_advisory_xact_lock(37681073) THEN RETURN 0; END IF;
    DELETE FROM trail_rounds WHERE expires_at<=now();
    GET DIAGNOSTICS removed=ROW_COUNT;
    DELETE FROM trail_visits WHERE expires_at<=now();
    DELETE FROM trail_scans WHERE day<trail_today()-7;
    RETURN removed;
END $$;
