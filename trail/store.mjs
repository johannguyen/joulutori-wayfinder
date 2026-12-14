import {DatabaseSync} from 'node:sqlite';
import {chmodSync,existsSync,readFileSync} from 'node:fs';

const fields={sessions:'session',visited:'scans',gifts:'gifts',stallVisits:'stall-visits'};
const stateRow='state';
function read(db){
  const row=db.prepare("SELECT value FROM trail_data WHERE kind='meta' AND key=?").get(stateRow);
  if(!row)return undefined;
  const state={...JSON.parse(row.value),sessions:{},visited:{},gifts:{},stallVisits:{}};
  const kinds=Object.fromEntries(Object.entries(fields).map(([field,kind])=>[kind,field]));
  for(const entry of db.prepare("SELECT kind, key, value FROM trail_data WHERE kind<>'meta'").iterate()){
    const field=kinds[entry.kind];if(field)state[field][entry.key]=JSON.parse(entry.value);
  }
  return state;
}
export function readTrailStore(path){
  const db=new DatabaseSync(path,{readOnly:true});
  try{return read(db);}
  finally{db.close();}
}
export function openTrailStore(path,{legacyPath}={}){
  const db=new DatabaseSync(path);
  if(path!==':memory:')chmodSync(path,0o600);
  db.exec(`PRAGMA journal_mode=WAL;
    PRAGMA synchronous=NORMAL;
    PRAGMA busy_timeout=1000;
    CREATE TABLE IF NOT EXISTS trail_data(kind TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL,
      PRIMARY KEY (kind,key)) WITHOUT ROWID;`);
  const put=db.prepare('INSERT INTO trail_data (kind,key,value) VALUES (?,?,?) ON CONFLICT(kind,key) DO UPDATE SET value=excluded.value');
  const drop=db.prepare('DELETE FROM trail_data WHERE kind=? AND key=?');
  const clearDaily=db.prepare("DELETE FROM trail_data WHERE kind IN ('scans','gifts')");
  function row(kind,key,value){
    if(value===undefined)drop.run(kind,key);
    else put.run(kind,key,JSON.stringify(value));
  }
  function transaction(work){
    db.exec('BEGIN IMMEDIATE');
    try{work();db.exec('COMMIT');}
    catch(error){db.exec('ROLLBACK');throw error;}
  }
  function meta(s){
    row('meta',stateRow,{day:s.day,carry:s.carry??0,giftCount:s.giftCount??Object.values(s.gifts??{}).reduce((count,v)=>count+(Array.isArray(v)?v.length:v?1:0),0)});
  }
  if(!db.prepare("SELECT 1 FROM trail_data WHERE kind='meta' AND key=?").get(stateRow)&&legacyPath&&existsSync(legacyPath)){
    const old=JSON.parse(readFileSync(legacyPath,'utf8'));
    if(!old.stallVisits){
      const combined=new Map();
      const add=(player,sign,at)=>{
        if(typeof sign!=='string'||!/^stall-\d+$/.test(sign))return;
        const old=combined.get(player)??{at,stalls:new Set()};
        old.at=Math.max(old.at,at);old.stalls.add(sign);combined.set(player,old);
      };
      for(const token of Object.values(old.sessions??{})){
        const at=token.lastCheckInAt??token.created;
        add(token.player,token.start,at);
        for(const leg of token.legs.slice(0,token.index))add(token.player,leg.checkpoint,at);
      }
      const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Helsinki',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
      if(old.day===today)for(const [player,signs] of Object.entries(old.visited??{}))
        for(const sign of signs)add(player,sign,Date.now());
      old.stallVisits=Object.fromEntries([...combined].map(([player,v])=>[player,{at:v.at,stalls:[...v.stalls]}]));
    }
    transaction(()=>{
      for(const [field,kind] of Object.entries(fields))
        for(const [key,value] of Object.entries(old[field]??{}))row(kind,key,value);
      meta(old);
    });
  }
  return {
    load:()=>read(db),
    saveDelta(s,{sessions,players,rotated}){
      transaction(()=>{
        if(rotated)clearDaily.run();
        for(const token of sessions)row(fields.sessions,token,s.sessions[token]);
        for(const player of players)for(const field of ['visited','gifts','stallVisits'])row(fields[field],player,s[field][player]);
        meta(s);
      });
    },
    close:()=>db.close()
  };
}
