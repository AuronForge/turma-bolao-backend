import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import mariadb,{type Pool,type PoolConnection} from 'mariadb';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {MysqlApportionmentsRepository} from '../src/apportionments.js';
import type {Auth} from '../src/pools.js';
import {digestToken} from '../src/repository.js';
import {loadConfig} from '../src/config.js';
import {buildApp} from './support/contract-app.js';

// Pause only scheduling, after the real session reads and before the real pool lock.
// All authorization, SQL, transactions and concurrent public writes remain real.
class ScheduledRepository extends MysqlApportionmentsRepository {
  beforeOwned:(()=>Promise<void>)|null=null;
  accountQueryReached:(()=>void)|null=null;
  protected override async transaction<T>(fn:(c:PoolConnection)=>Promise<T>):Promise<T>{
    return super.transaction(async c=>{
      const traced=new Proxy(c,{get:(target,key)=>{
        if(key==='query')return (sql:string,values?:unknown[])=>{
          const pending=target.query(sql,values);
          if(sql.startsWith('SELECT ')&&sql.includes('FROM organizer_accounts')&&sql.endsWith('FOR UPDATE')){
            const reached=this.accountQueryReached;this.accountQueryReached=null;reached?.();
          }
          return pending;
        };
        const value=Reflect.get(target,key) as unknown;
        return typeof value==='function'?value.bind(target):value;
      }});
      return fn(traced);
    });
  }
  protected override async owned(c:PoolConnection,owner:string,id:string,i:Auth){
    const pause=this.beforeOwned;this.beforeOwned=null;
    if(pause)await pause();
    return super.owned(c,owner,id,i);
  }
}
const suite=process.env.RUN_DB_TESTS==='1'?describe:describe.skip;
suite('committed aggregate visibility on MariaDB',()=>{
  let admin:Pool,repository:ScheduledRepository,app:Awaited<ReturnType<typeof buildApp>>;
  let database:string,now:Date,cookie:string,csrf:string,owner:string;
  const config=loadConfig({APP_ORIGIN:'https://localhost:9443',DATABASE_URL:'mysql://root:synthetic@127.0.0.1/test',ADDRESS_KEY_SECRET:'a'.repeat(64),SMTP_HOST:'mailpit'});
  const url=new URL(process.env.TEST_DB_URL??'mysql://root:ci-schema-synthetic@127.0.0.1:3306/');
  const credentials={host:url.hostname,port:Number(url.port||3306),user:decodeURIComponent(url.username),password:decodeURIComponent(url.password),timezone:'+00:00',dateStrings:true};
  const token=()=>randomBytes(32).toString('base64url');
  const query=(sql:string,args:unknown[]=[])=>admin.query(sql.replaceAll('$DB',database),args);
  const full={modality:'MEGA_SENA',contestNumber:1234,pricePerGameCents:'1250',sharingRule:'EQUAL_PER_PERSON',maxGamesPerSubmission:10,drawAt:'2026-12-28T13:00:00Z',submissionDeadline:'2026-12-28T12:10:00Z',paymentDeadline:'2026-12-28T12:20:00Z',pixKey:'synthetic@example.test',pixBeneficiary:'Pessoa de teste',organizerWhatsApp:'11999990000'};
  const call=(method:'GET'|'POST',path:string,payload?:Record<string,unknown>,revision?:number)=>app.inject({method,url:'/api/v1/pools'+path,headers:{origin:config.APP_ORIGIN,cookie,'x-csrf-token':csrf,...revision===undefined?{}:{'x-pool-revision':String(revision)}},payload});
  async function make(){
    const created=await call('POST','',full);expect(created.statusCode).toBe(201);
    const p=created.json() as {id:string;publicCode:string};
    expect((await call('POST','/'+p.id+'/opening',undefined,1)).statusCode).toBe(200);
    return p;
  }
  async function submit(p:{publicCode:string}){
    const r=await app.inject({method:'POST',url:'/api/v1/public/pools/'+p.publicCode+'/participations',headers:{origin:config.APP_ORIGIN,'idempotency-key':randomUUID(),'x-receipt-secret':token()},payload:{participant:{name:'Pessoa de teste',email:'pessoa@example.test',whatsApp:'11988880000'},games:[{numbers:[1,2,3,4,5,6]}]}});
    expect(r.statusCode).toBe(201);return r.json() as {id:string};
  }
  function pauseBeforePool(){
    let signal!:()=>void,release!:()=>void;
    const reached=new Promise<void>(resolve=>{signal=resolve;}),resume=new Promise<void>(resolve=>{release=resolve;});
    repository.beforeOwned=async()=>{signal();await resume;};
    return {reached,resume:()=>release()};
  }
  async function holdAccount(){
    const lock=await admin.getConnection();
    await lock.beginTransaction();await lock.query('SELECT id FROM '+database+'.organizer_accounts WHERE id=? FOR UPDATE',[owner]);
    const reached=new Promise<void>(resolve=>{repository.accountQueryReached=resolve;});
    return {lock,reached};
  }
  beforeAll(async()=>{
    database='tb_consistency_test_'+randomUUID().replaceAll('-','');
    admin=mariadb.createPool({...credentials,multipleStatements:true,connectionLimit:2});
    await admin.query('CREATE DATABASE '+database+' CHARACTER SET utf8mb4 COLLATE utf8mb4_bin');
    for(const file of readdirSync('db/migrations').sort())await admin.query('USE '+database+';'+readFileSync('db/migrations/'+file,'utf8').split('-- migrate:up transaction:false')[1].split('-- migrate:down')[0]);
  });
  beforeEach(async()=>{
    now=new Date('2026-12-28T12:00:00Z');
    owner=randomUUID();const session=token();csrf=token();cookie='__Host-tb_session='+session;
    await query("INSERT INTO $DB.organizer_accounts(id,name,email_display,email_normalized,password_hash,status,activated_at,created_at,updated_at) VALUES (?,'Teste',?,?,'synthetic','ACTIVE',?,?,?)",[owner,owner+'@example.test',owner+'@example.test',now,now,now]);
    await query('INSERT INTO $DB.organizer_sessions(id,organizer_id,token_digest,csrf_token,credentials_version,created_at,last_activity_at,expires_at) VALUES (?,?,?,?,1,?,?,?)',[randomUUID(),owner,digestToken(session),csrf,now,now,new Date(now.getTime()+3600000)]);
    repository=new ScheduledRepository(mariadb.createPool({...credentials,database,connectionLimit:5}),()=>now);
    app=await buildApp({config,repository,access:repository,pools:repository,participations:repository,payments:repository,conference:repository,apportionments:repository,clock:()=>now,hash:async()=>'synthetic',verify:async()=>false,delay:async()=>{},mailer:{send:async()=>{}}});
  });
  afterEach(async()=>app.close());
  afterAll(async()=>{await admin.query('DROP DATABASE '+database);await admin.end();});

  it.each(['participations','history'])('returns committed %s matching the locked revision after authorization read',async section=>{
    const p=await make(),gate=pauseBeforePool();
    const pending=call('GET','/'+p.id+'/'+section).then(r=>r);
    let receipt:{id:string};
    try{await gate.reached;receipt=await submit(p);}finally{gate.resume();}
    const r=await pending;expect(r.statusCode).toBe(200);expect(r.headers['x-pool-revision']).toBe('3');
    if(section==='participations')expect(r.json().items.map((x:{receipt:{id:string}})=>x.receipt.id)).toEqual([receipt.id]);
    else expect(r.json().items[0]).toMatchObject({action:'PARTICIPATION_SUBMITTED',details:{receiptId:receipt.id}});
  });
  it('refuses to freeze a pending receipt committed after authorization and before the pool lock',async()=>{
    const p=await make(),gate=pauseBeforePool();
    // The current revision will be 4: opening, public submission, then deadline closure.
    const pending=call('POST','/'+p.id+'/conference/finalizations',undefined,4).then(r=>r);
    try{
      await gate.reached;await submit(p);now=new Date(full.submissionDeadline);
      const closed=await app.inject({method:'GET',url:'/api/v1/public/pools/'+p.publicCode});
      expect(closed.statusCode).toBe(200);expect(closed.json().entryStatus).toBe('CLOSED');
    }finally{gate.resume();}
    const r=await pending;expect(r.statusCode).toBe(409);expect(r.json().code).toBe('PENDING_PARTICIPATIONS');
    const [pool]=await query('SELECT revision,conference_status,current_composition_version FROM $DB.pools WHERE id=?',[p.id]);
    expect(pool).toMatchObject({revision:4n,conference_status:'CHECKING',current_composition_version:null});
    expect(await query('SELECT version FROM $DB.composition_versions WHERE pool_id=?',[p.id])).toHaveLength(0);
    expect(await query("SELECT id FROM $DB.pool_history WHERE pool_id=? AND action='CONFERENCE_FINALIZED'",[p.id])).toHaveLength(0);
  });
  it.each(['idle','absolute'])('rejects session activity when its %s deadline passes while waiting for the account lock',async mode=>{
    const began=now.getTime();
    if(mode==='absolute')await query('UPDATE $DB.organizer_sessions SET last_activity_at=? WHERE organizer_id=?',[new Date(began+1500000),owner]);
    const {lock,reached}=await holdAccount();
    const pending=app.inject({method:'POST',url:'/api/v1/auth/session/activity',headers:{origin:config.APP_ORIGIN,cookie,'x-csrf-token':csrf}}).then(r=>r);
    try{await reached;now=new Date(began+(mode==='idle'?1800000:3600000));await lock.commit();}
    finally{await lock.rollback();lock.release();}
    expect((await pending).statusCode).toBe(401);
    const [s]=await query('SELECT last_activity_at FROM $DB.organizer_sessions WHERE organizer_id=?',[owner]);
    expect(new Date(String(s.last_activity_at).replace(' ','T')+'Z').getTime()).toBe(began+(mode==='absolute'?1500000:0));
  });
  it.each(['ACTIVATION','PASSWORD_RESET'] as const)('does not consume a %s link that expires while waiting for the account lock',async purpose=>{
    const secret=token(),issued=now.getTime(),expires=new Date(issued+(purpose==='ACTIVATION'?86400000:1800000));
    await query('UPDATE $DB.organizer_accounts SET '+(purpose==='ACTIVATION'?"status='PENDING_ACTIVATION',activated_at=NULL,activation_generation=1":"reset_generation=1")+' WHERE id=?',[owner]);
    await query('INSERT INTO $DB.account_action_links(id,organizer_id,purpose,generation,token_digest,issued_at,expires_at) VALUES (?,?,?,1,?,?,?)',[randomUUID(),owner,purpose,digestToken(secret),now,expires]);
    const {lock,reached}=await holdAccount();
    const pending=app.inject({method:'POST',url:'/api/v1/auth/'+(purpose==='ACTIVATION'?'activations':'password-resets'),headers:{origin:config.APP_ORIGIN},payload:{token:secret,...purpose==='PASSWORD_RESET'?{password:'Changed1!',passwordConfirmation:'Changed1!'}:{}}}).then(r=>r);
    try{await reached;now=expires;await lock.commit();}finally{await lock.rollback();lock.release();}
    expect((await pending).statusCode).toBe(400);
    const [link]=await query('SELECT consumed_at FROM $DB.account_action_links WHERE token_digest=?',[digestToken(secret)]);expect(link.consumed_at).toBeNull();
    const [account]=await query('SELECT status,password_hash,credentials_version FROM $DB.organizer_accounts WHERE id=?',[owner]);
    expect(account).toMatchObject({status:purpose==='ACTIVATION'?'PENDING_ACTIVATION':'ACTIVE',password_hash:'synthetic',credentials_version:1n});
  });
});
