import {beforeAll,beforeEach,afterEach,afterAll,describe,it,expect,vi} from 'vitest';
import mariadb,{type Pool} from 'mariadb';
import {randomUUID,createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {MysqlActivationRepository} from '../src/repository.js';
import {buildApp} from './support/contract-app.js';
import {loadConfig} from '../src/config.js';
const suite=process.env.RUN_DB_TESTS==='1'?describe:describe.skip;
suite('activation transactions on MariaDB',()=>{
  let admin:Pool,pool:Pool,app:Awaited<ReturnType<typeof buildApp>>,database:string,now:Date;
  let delivered:{email:string;token:string}[],failMail:boolean;
  const config=loadConfig({APP_ORIGIN:'https://localhost:9443',DATABASE_URL:'mysql://root:synthetic@127.0.0.1/test',ADDRESS_KEY_SECRET:'a'.repeat(64),SMTP_HOST:'mailpit'});
  const url=new URL(process.env.TEST_DB_URL??'mysql://root:ci-schema-synthetic@127.0.0.1:3306/');
  const credentials={host:url.hostname,port:Number(url.port||3306),user:decodeURIComponent(url.username),password:decodeURIComponent(url.password),timezone:'+00:00',dateStrings:true};
  const send=(path:string,payload:Record<string,unknown>)=>app.inject({method:'POST',url:'/api/v1/auth/'+path,headers:{origin:config.APP_ORIGIN},payload});
  const email=()=>randomUUID()+'@example.test';
  const account=(e:string)=>({name:'Ana',email:e,password:'Abcdef1!',passwordConfirmation:'Abcdef1!'});
  const query=async(sql:string,args:unknown[]=[])=>admin.query(sql.replaceAll('$DB',database),args);
  beforeAll(async()=>{
    database='tb_activation_test_'+randomUUID().replaceAll('-','');
    admin=mariadb.createPool({...credentials,multipleStatements:true,connectionLimit:2});
    await admin.query('CREATE DATABASE '+database+' CHARACTER SET utf8mb4 COLLATE utf8mb4_bin');
    for(const f of readdirSync('db/migrations').sort()){
      const sql=readFileSync('db/migrations/'+f,'utf8').split('-- migrate:up transaction:false')[1].split('-- migrate:down')[0];
      await admin.query('USE '+database+';'+sql);
    }
  });
  beforeEach(async()=>{
    now=new Date('2026-12-27T12:00:00Z');delivered=[];failMail=false;
    pool=mariadb.createPool({...credentials,database,connectionLimit:5});
    app=await buildApp({config,repository:new MysqlActivationRepository(pool,()=>now),clock:()=>now,hash:async()=> 'synthetic-not-for-login',delay:async()=>{},mailer:{async send(e,t){if(failMail)throw new Error('synthetic SMTP fault');delivered.push({email:e,token:t});}}});
  });
  afterEach(async()=>{await app.close();});
  afterAll(async()=>{await admin.query('DROP DATABASE '+database);await admin.end();});
  it('creates one pending account, stores only digest, and activates once without a session',async()=>{
    const e=email();const r=await send('registrations',account(e));expect(r.statusCode).toBe(202);
    await vi.waitFor(()=>expect(delivered).toHaveLength(1));
    const [row]=await query('SELECT id,status,activation_generation FROM $DB.organizer_accounts WHERE email_normalized=?',[e]);
    expect(row.status).toBe('PENDING_ACTIVATION');
    const [link]=await query('SELECT token_digest,consumed_at FROM $DB.account_action_links WHERE organizer_id=?',[row.id]);
    expect(Buffer.from(link.token_digest).equals(createHash('sha256').update(delivered[0].token).digest())).toBe(true);
    const first=await send('activations',{token:delivered[0].token});expect(first.statusCode).toBe(204);expect(first.headers['set-cookie']).toBeUndefined();
    expect((await send('activations',{token:delivered[0].token})).statusCode).toBe(400);
    expect((await query('SELECT status FROM $DB.organizer_accounts WHERE id=?',[row.id]))[0].status).toBe('ACTIVE');
  });
  it('keeps original credentials on repeated registration and normalizes email counters',async()=>{
    const e=email();await send('registrations',account(e));await vi.waitFor(()=>expect(delivered).toHaveLength(1));
    now=new Date(now.getTime()+60000);
    expect((await send('registrations',{...account(' '+e.toUpperCase()+' '),name:'Different',password:'Different1!',passwordConfirmation:'Different1!'})).statusCode).toBe(202);
    const rows=await query('SELECT name,password_hash FROM $DB.organizer_accounts WHERE email_normalized=?',[e]);expect(rows).toHaveLength(1);expect(rows[0].name).toBe('Ana');
    expect((await send('activation-requests',{email:e})).statusCode).toBe(429);
  });
  it('replaces the previous activation link and leaves other purpose generations unchanged',async()=>{
    const e=email();await send('registrations',account(e));await vi.waitFor(()=>expect(delivered).toHaveLength(1));const old=delivered[0].token;
    await query('UPDATE $DB.organizer_accounts SET reset_generation=7 WHERE email_normalized=?',[e]);
    now=new Date(now.getTime()+60000);await send('activation-requests',{email:e});await vi.waitFor(()=>expect(delivered).toHaveLength(2));
    expect((await send('activations',{token:old})).statusCode).toBe(400);
    expect((await send('activations',{token:delivered[1].token})).statusCode).toBe(204);
    expect(Number((await query('SELECT reset_generation FROM $DB.organizer_accounts WHERE email_normalized=?',[e]))[0].reset_generation)).toBe(7);
  });
  it('rejects the exact expiration instant and an unknown well-formed token',async()=>{
    await send('registrations',account(email()));await vi.waitFor(()=>expect(delivered).toHaveLength(1));
    now=new Date(now.getTime()+86400000);expect((await send('activations',{token:delivered[0].token})).statusCode).toBe(400);
    expect((await send('activations',{token:'z'.repeat(43)})).statusCode).toBe(400);
  });
  it('accepts only one of simultaneous link consumptions',async()=>{
    await send('registrations',account(email()));await vi.waitFor(()=>expect(delivered).toHaveLength(1));
    const rs=await Promise.all([send('activations',{token:delivered[0].token}),send('activations',{token:delivered[0].token})]);
    expect(rs.map(r=>r.statusCode).sort()).toEqual([204,400]);
  });
  it('serializes two registrations with the same address',async()=>{
    const e=email();const rs=await Promise.all([send('registrations',account(e)),send('registrations',account(e))]);
    expect(rs.map(r=>r.statusCode).sort()).toEqual([202,429]);
    expect((await query('SELECT id FROM $DB.organizer_accounts WHERE email_normalized=?',[e]))).toHaveLength(1);
  });
  it('enforces five accepted requests per rolling hour, including unknown addresses',async()=>{
    const e=email();for(let i=0;i<5;i++){expect((await send('activation-requests',{email:e})).statusCode).toBe(202);now=new Date(now.getTime()+60000);}
    const blocked=await send('activation-requests',{email:e});expect(blocked.statusCode).toBe(429);expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(60);
    now=new Date(now.getTime()+3600000);expect((await send('activation-requests',{email:e})).statusCode).toBe(202);expect(delivered).toHaveLength(0);
  });
  it('uses the same generic response for active and unknown accounts and does not mail them',async()=>{
    const e=email();await send('registrations',account(e));await vi.waitFor(()=>expect(delivered).toHaveLength(1));await send('activations',{token:delivered[0].token});
    now=new Date(now.getTime()+60000);const a=await send('activation-requests',{email:e});const b=await send('activation-requests',{email:email()});
    expect(a.json().message).toBe(b.json().message);expect(a.statusCode).toBe(202);expect(b.statusCode).toBe(202);expect(delivered).toHaveLength(1);
  });
  it('keeps plus tags and dots as separate identities',async()=>{
    const local=randomUUID();for(const e of [local+'@example.test',local+'+turma@example.test',local+'.grupo@example.test'])expect((await send('registrations',account(e))).statusCode).toBe(202);
    await vi.waitFor(()=>expect(delivered).toHaveLength(3));
  });
  it('preserves the account after delivery failure and allows a new activation request',async()=>{
    const e=email();failMail=true;expect((await send('registrations',account(e))).statusCode).toBe(202);
    await vi.waitFor(async()=>{const rows=await query("SELECT state FROM $DB.email_delivery_attempts d JOIN $DB.account_action_links l ON l.id=d.action_link_id JOIN $DB.organizer_accounts a ON a.id=l.organizer_id WHERE a.email_normalized=?",[e]);expect(rows[0].state).toBe('FAILED');});
    expect((await query('SELECT status FROM $DB.organizer_accounts WHERE email_normalized=?',[e]))[0].status).toBe('PENDING_ACTIVATION');
    failMail=false;now=new Date(now.getTime()+60000);await send('activation-requests',{email:e});await vi.waitFor(()=>expect(delivered).toHaveLength(1));
  });
  it('rolls back data and counters if audit persistence fails',async()=>{
    const e=email();await query("CREATE TRIGGER $DB.fail_audit BEFORE INSERT ON $DB.auth_audit_events FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic audit fault'");
    try {expect((await send('registrations',account(e))).statusCode).toBe(503);expect((await query('SELECT id FROM $DB.organizer_accounts WHERE email_normalized=?',[e]))).toHaveLength(0);}
    finally{await query('DROP TRIGGER $DB.fail_audit');}
    expect((await send('registrations',account(e))).statusCode).toBe(202);
  });
  it('does not consume activation or change account state on an audit failure',async()=>{
    const e=email();await send('registrations',account(e));await vi.waitFor(()=>expect(delivered).toHaveLength(1));
    await query("CREATE TRIGGER $DB.fail_audit BEFORE INSERT ON $DB.auth_audit_events FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic audit fault'");
    try{expect((await send('activations',{token:delivered[0].token})).statusCode).toBe(503);expect((await query('SELECT status FROM $DB.organizer_accounts WHERE email_normalized=?',[e]))[0].status).toBe('PENDING_ACTIVATION');}
    finally{await query('DROP TRIGGER $DB.fail_audit');}
    expect((await send('activations',{token:delivered[0].token})).statusCode).toBe(204);
  });
});
