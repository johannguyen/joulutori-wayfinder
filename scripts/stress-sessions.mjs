import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';

const amount=Number(process.argv[2]??40000);
assert(Number.isSafeInteger(amount)&&amount>0&&amount<=80000);
// Local operator test. Roll back so synthetic sessions never enter the demo.
const sql=`
BEGIN;
CREATE TEMP TABLE stress_rounds ON COMMIT DROP AS
SELECT repeat('1',40)||lpad(to_hex(n),8,'0') token, repeat('2',24)||lpad(to_hex(n),8,'0') player
FROM generate_series(1,${amount}) n;
INSERT INTO trail_rounds(token,player,destination,expires_at,reserved_until,reserved_edges,state)
SELECT token,player,'stall-1',now()+interval '3 hours','-infinity','{}',
    jsonb_build_object('player',player,'start','gate-north','to','stall-1','index',0,'backend','rust','legs','[]'::jsonb)
FROM stress_rounds;
SELECT jsonb_build_object('rows',count(*),'owners',count(DISTINCT r.player),
    'foreign_denials',count(*) FILTER(WHERE trail_prepare('resume',repeat('3',32),jsonb_build_object('token',r.token))->>'status'='404'))
FROM trail_rounds r JOIN stress_rounds s USING(token);
ROLLBACK;
`;
const result=execFileSync('docker',['compose','exec','-T','db','psql','-XAtq','-v','ON_ERROR_STOP=1','-U','wayfinder','-d','wayfinder'],
  {input:sql,encoding:'utf8'}).trim();
assert.deepEqual(JSON.parse(result),{rows:amount,owners:amount,foreign_denials:amount});
console.log(amount.toLocaleString('en')+' concurrent persisted round records; all foreign-cookie reads denied.');
