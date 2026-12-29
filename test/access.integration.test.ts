import {beforeAll,beforeEach,afterEach,afterAll,describe,it,expect,vi} from 'vitest';
import mariadb,{type Pool} from 'mariadb';
import {randomUUID} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {MysqlAccessRepository} from '../src/access.js';
import {buildApp} from './support/contract-app.js';
import {loadConfig} from '../src/config.js';
const suite=process.env.RUN_DB_TESTS==='1'?describe:describe.skip;
suite('access transactions on MariaDB',()=>{
  let admin:Pool,pool:Pool,app:Awaited<ReturnType<typeof buildApp>>,database:string,now:Date;
  let delivered:{email:string;token:string;purpose?:string}[],failMail:boolean;
  const config=loadConfig({APP_ORIGIN:'https://localhost:9443',DATABASE_URL:'mysql://root:synthetic@127.0.0.1/test',ADDRESS_KEY_SECRET:'a'.repeat(64),SMTP_HOST:'mailpit'});
  const url=new URL(process.env.TEST_DB_URL??'mysql://root:ci-schema-synthetic@127.0.0.1:3306/');
  const credentials={host:url.hostname,port:Number(url.port||3306),user:decodeURIComponent(url.username),password:decodeURIComponent(url.password),timezone:'+00:00',dateStrings:true};
  const send=(path:string,payload:Record<string,unknown>)=>app.inject({method:'POST',url:'/api/v1/auth/'+path,headers:{origin:config.APP_ORIGIN},payload});
  const email=()=>randomUUID()+'@example.test';
  const account=(e:string)=>({name:'Ana',email:e,password:'Abcdef1!',passwordConfirmation:'Abcdef1!'});
  const query=async(sql:string,args:unknown[]=[])=>admin.query(sql.replaceAll('$DB',database),args);
  beforeAll(async()=>{
    database='tb_access_test_'+randomUUID().replaceAll('-','');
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
    const repository=new MysqlAccessRepository(pool,()=>now);
    app=await buildApp({config,repository,access:repository,clock:()=>now,hash:async p=>'stored:'+p,verify:async(h,p)=>h==='stored:'+p,delay:async()=>{},mailer:{async send(e,t,purpose){if(failMail)throw new Error('synthetic SMTP fault');delivered.push({email:e,token:t,purpose});}}});
  });
  afterEach(async()=>{await app.close();});
  afterAll(async()=>{await admin.query('DROP DATABASE '+database);await admin.end();});

  async function active(){const e=email();await send('registrations',account(e));await vi.waitFor(()=>expect(delivered).toHaveLength(1));await send('activations',{token:delivered[0].token});return e;}
  async function enter(e:string){const reply=await send('session',{email:e,password:'Abcdef1!'});expect(reply.statusCode).toBe(200);const cookie=String(reply.headers['set-cookie']).split(';')[0];return {cookie,csrf:reply.json().csrfToken,view:reply.json()};}
  const session=(method:'GET'|'POST'|'DELETE',s:{cookie:string;csrf?:string},suffix='')=>app.inject({method,url:'/api/v1/auth/session'+suffix,headers:{origin:config.APP_ORIGIN,cookie:s.cookie,...s.csrf?{'x-csrf-token':s.csrf}:{}}});
  async function link(e:string){await send('password-reset-requests',{email:e});await vi.waitFor(()=>expect(delivered.some(m=>m.purpose==='PASSWORD_RESET')).toBe(true));return delivered.at(-1)!.token;}
  const reset=(token:string)=>send('password-resets',{token,password:'Changed1!',passwordConfirmation:'Changed1!'});
  it('creates a secure cookie, returns only session metadata, and preserves the absolute limit on reads/activity',async()=>{
    const e=await active(),s=await enter(e);expect(s.cookie).toMatch(/^__Host-tb_session=[A-Za-z0-9_-]{43}$/);
    expect(s.view).not.toHaveProperty('token');expect(s.view.organizer.email).toBe(e);
    now=new Date(now.getTime()+60000);const read=await session('GET',s);expect(read.json().idleExpiresAt).toBe(s.view.idleExpiresAt);
    const activity=await session('POST',s,'/activity');expect(activity.statusCode).toBe(200);expect(activity.json().expiresAt).toBe(s.view.expiresAt);expect(activity.json().idleExpiresAt).not.toBe(s.view.idleExpiresAt);
    const rows=await query('SELECT token_digest,expires_at,created_at FROM $DB.organizer_sessions');expect(Buffer.from(rows[0].token_digest).length).toBe(32);
  });
  it.each(['idle','absolute'])('rejects a session exactly at the %s deadline',async mode=>{
    const s=await enter(await active());
    if(mode==='absolute'){now=new Date(now.getTime()+1500000);await session('POST',s,'/activity');now=new Date(now.getTime()+1500000);await session('POST',s,'/activity');now=new Date(now.getTime()+600000);}
    else now=new Date(now.getTime()+1800000);
    expect((await session('GET',s)).statusCode).toBe(401);expect((await session('POST',s,'/activity')).statusCode).toBe(401);
  });
  it('requires origin and CSRF for an active session and clears cookies on logout',async()=>{
    const s=await enter(await active());expect((await session('POST',{cookie:s.cookie},'/activity')).statusCode).toBe(403);
    expect((await session('DELETE',{cookie:s.cookie})).statusCode).toBe(403);
    expect((await app.inject({method:'DELETE',url:'/api/v1/auth/session',headers:{cookie:s.cookie,'x-csrf-token':s.csrf}})).statusCode).toBe(403);
    const out=await session('DELETE',s);expect(out.statusCode).toBe(204);expect(out.headers['set-cookie']).toContain('Max-Age=0');
    expect((await session('GET',s)).statusCode).toBe(401);expect((await session('DELETE',s)).statusCode).toBe(204);
  });
  it.each(['','__Host-tb_session=bad','__Host-tb_session='+ 'x'.repeat(43),'__Host-tb_session='+ 'x'.repeat(43)+'; __Host-tb_session='+ 'x'.repeat(43)])('rejects absent, malformed, unknown or duplicate cookies',async cookie=>{
    expect((await session('GET',{cookie})).statusCode).toBe(401);expect((await session('DELETE',{cookie})).statusCode).toBe(403);
    const out=await session('DELETE',{cookie,csrf:'inactive-session'});expect(out.statusCode).toBe(204);expect(out.headers['set-cookie']).toContain('Max-Age=0');
  });
  it('does not authenticate unknown or pending accounts and commits the fifth failure pause without extending it',async()=>{
    const e=email();for(let i=0;i<4;i++)expect((await send('session',{email:e,password:'wrong'})).statusCode).toBe(401);
    const fifth=await send('session',{email:e,password:'wrong'});expect(fifth.statusCode).toBe(429);expect(fifth.headers['retry-after']).toBe('900');
    now=new Date(now.getTime()+60000);expect((await send('session',{email:e,password:'wrong'})).headers['retry-after']).toBe('840');
    now=new Date(now.getTime()+840000);expect((await send('session',{email:e,password:'wrong'})).statusCode).toBe(401);
    await send('registrations',account(e));expect((await send('session',{email:e,password:'Abcdef1!'})).statusCode).toBe(401);
  });
  it('clears failure counts on success and rolls the failure window',async()=>{
    const e=await active();for(let i=0;i<4;i++)await send('session',{email:e,password:'wrong'});await enter(e);
    expect((await send('session',{email:e,password:'wrong'})).statusCode).toBe(401);
    now=new Date(now.getTime()+900000);for(let i=0;i<4;i++)expect((await send('session',{email:e,password:'wrong'})).statusCode).toBe(401);
  });
  it('serializes simultaneous failed logins and keeps the blocked state committed',async()=>{
    const e=email();const replies=await Promise.all(Array.from({length:6},()=>send('session',{email:e,password:'wrong'})));expect(replies.filter(r=>r.statusCode===401)).toHaveLength(4);expect(replies.filter(r=>r.statusCode===429)).toHaveLength(2);
  });
  it('keeps reset requests generic for unknown/pending accounts and preserves independent activation limits',async()=>{
    const e=email();await send('registrations',account(e));await vi.waitFor(()=>expect(delivered).toHaveLength(1));
    expect((await send('password-reset-requests',{email:e})).statusCode).toBe(202);expect((await send('password-reset-requests',{email:email()})).statusCode).toBe(202);
    expect(delivered).toHaveLength(1);expect((await send('password-reset-requests',{email:e})).statusCode).toBe(429);
  });
  it('resets once, revokes all existing sessions and requires a new login with the new password',async()=>{
    const e=await active(),a=await enter(e),b=await enter(e),token=await link(e);
    expect((await reset(token)).statusCode).toBe(204);expect((await reset(token)).statusCode).toBe(400);
    for(const s of [a,b])expect((await session('GET',s)).statusCode).toBe(401);
    expect((await send('session',{email:e,password:'Abcdef1!'})).statusCode).toBe(401);expect((await send('session',{email:e,password:'Changed1!'})).statusCode).toBe(200);
  });
  it('invalidates the earlier reset link and rejects activation purpose or an unknown reset token',async()=>{
    const e=await active(),old=await link(e);now=new Date(now.getTime()+60000);await send('password-reset-requests',{email:e});await vi.waitFor(()=>expect(delivered).toHaveLength(3));
    expect((await reset(old)).statusCode).toBe(400);expect((await reset(delivered[0].token)).statusCode).toBe(400);expect((await reset('x'.repeat(43))).statusCode).toBe(400);expect((await reset(delivered.at(-1)!.token)).statusCode).toBe(204);
  });
  it('rejects reset at the exact expiry instant and preserves credentials',async()=>{
    const e=await active(),token=await link(e);now=new Date(now.getTime()+1800000);expect((await reset(token)).statusCode).toBe(400);await enter(e);
  });
  it('permits only one concurrent reset and rejects tampered/missing/unequal fields',async()=>{
    const e=await active(),token=await link(e);for(const b of [{token,password:'weak',passwordConfirmation:'weak'},{token,password:'Changed1!',passwordConfirmation:'Other1!'},{token:'bad',password:'Changed1!',passwordConfirmation:'Changed1!'},{token,password:'Changed1!',passwordConfirmation:'Changed1!',extra:1}])expect((await send('password-resets',b)).statusCode).toBe(422);
    expect((await Promise.all([reset(token),reset(token)])).map(r=>r.statusCode).sort()).toEqual([204,400]);
  });
  it('preserves current credentials and sessions if reset audit persistence fails',async()=>{
    const e=await active(),s=await enter(e),token=await link(e);
    await query("CREATE TRIGGER $DB.fail_access_audit BEFORE INSERT ON $DB.auth_audit_events FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic audit fault'");
    try{expect((await reset(token)).statusCode).toBe(503);expect((await session('GET',s)).statusCode).toBe(200);}
    finally{await query('DROP TRIGGER $DB.fail_access_audit');}
    expect((await reset(token)).statusCode).toBe(204);
  });
  it('does not create a session or revoke it if login/logout audit fails',async()=>{
    const e=await active(),s=await enter(e);await query("CREATE TRIGGER $DB.fail_access_audit BEFORE INSERT ON $DB.auth_audit_events FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic audit fault'");
    try{expect((await send('session',{email:e,password:'Abcdef1!'})).statusCode).toBe(503);expect((await session('DELETE',s)).statusCode).toBe(503);}
    finally{await query('DROP TRIGGER $DB.fail_access_audit');}
    expect((await session('GET',s)).statusCode).toBe(200);
  });
  it('invalidates sessions whose credential version or account state changes',async()=>{
    const e=await active(),s=await enter(e);await query('UPDATE $DB.organizer_accounts SET credentials_version=credentials_version+1 WHERE email_normalized=?',[e]);expect((await session('GET',s)).statusCode).toBe(401);
    const next=await enter(e);await query("UPDATE $DB.organizer_accounts SET status='PENDING_ACTIVATION',activated_at=NULL WHERE email_normalized=?",[e]);expect((await session('GET',next)).statusCode).toBe(401);
  });
  it('preserves the active account after SMTP failure and can reissue after 60 seconds',async()=>{
    const e=await active();failMail=true;await send('password-reset-requests',{email:e});await vi.waitFor(async()=>{const rows=await query("SELECT state FROM $DB.email_delivery_attempts d JOIN $DB.account_action_links l ON l.id=d.action_link_id WHERE l.purpose='PASSWORD_RESET' AND d.state='FAILED'");expect(rows.length).toBeGreaterThan(0);});
    await enter(e);now=new Date(now.getTime()+60000);failMail=false;const token=await link(e);expect((await reset(token)).statusCode).toBe(204);
  });
  it('rejects a previously verified credential snapshot after a concurrent password/version change',async()=>{
    const e=await active(),repository=new MysqlAccessRepository(pool,()=>now),snapshot=await repository.credentials(e);
    await query("UPDATE $DB.organizer_accounts SET password_hash='stored:Changed1!',credentials_version=credentials_version+1 WHERE email_normalized=?",[e]);
    await expect(repository.login({email:e,snapshot,verified:true,now,requestId:'race',addressKey:Buffer.alloc(32,2),tokenDigest:Buffer.alloc(32,1),csrfToken:'x'.repeat(43)})).rejects.toMatchObject({status:401});
    expect((await query('SELECT s.id FROM $DB.organizer_sessions s JOIN $DB.organizer_accounts a ON a.id=s.organizer_id WHERE a.email_normalized=?',[e]))).toHaveLength(0);
  });
  it('serializes reset against activity so a revoked session cannot be resurrected',async()=>{
    const e=await active(),s=await enter(e),token=await link(e);
    const [changed,activity]=await Promise.all([reset(token),session('POST',s,'/activity')]);
    expect(changed.statusCode).toBe(204);expect([200,401]).toContain(activity.statusCode);expect((await session('GET',s)).statusCode).toBe(401);
  });

});
