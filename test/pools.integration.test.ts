import {beforeAll,beforeEach,afterEach,afterAll,describe,it,expect} from 'vitest';
import mariadb,{type Pool} from 'mariadb';
import {randomUUID,randomBytes} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {MysqlPoolsRepository} from '../src/pools.js';
import {digestToken} from '../src/repository.js';
import {buildApp} from '../src/app.js';
import {loadConfig} from '../src/config.js';
const suite=process.env.RUN_DB_TESTS==='1'?describe:describe.skip;
suite('pool configuration on MariaDB',()=>{
 let admin:Pool,pool:Pool,repository:MysqlPoolsRepository,app:Awaited<ReturnType<typeof buildApp>>,database:string,now:Date;
 let alice:{id:string;cookie:string;csrf:string},bob:typeof alice;
 const config=loadConfig({APP_ORIGIN:'https://localhost:9443',DATABASE_URL:'mysql://root:synthetic@127.0.0.1/test',ADDRESS_KEY_SECRET:'a'.repeat(64),SMTP_HOST:'mailpit'});
 const url=new URL(process.env.TEST_DB_URL??'mysql://root:ci-schema-synthetic@127.0.0.1:3306/');
 const credentials={host:url.hostname,port:Number(url.port||3306),user:decodeURIComponent(url.username),password:decodeURIComponent(url.password),timezone:'+00:00',dateStrings:true};
 const query=async(sql:string,args:unknown[]=[])=>admin.query(sql.replaceAll('$DB',database),args);
 const full={modality:'MEGA_SENA',contestNumber:1234,nickname:'Turma',description:'Descrição',instructions:'Instruções',pricePerGameCents:'999999999999999999',sharingRule:'EQUAL_PER_PERSON',maxGamesPerSubmission:10,drawAt:'2026-12-28T14:00:00Z',submissionDeadline:'2026-12-28T12:30:00Z',paymentDeadline:'2026-12-28T13:00:00Z',pixKey:'synthetic@example.test',pixBeneficiary:'Pessoa de teste',organizerWhatsApp:'(11) 99999-0000'};
 async function identity(){const id=randomUUID(),token=randomBytes(32).toString('base64url'),csrf=randomBytes(32).toString('base64url');await query("INSERT INTO $DB.organizer_accounts(id,name,email_display,email_normalized,password_hash,status,activated_at,created_at,updated_at) VALUES (?,'Teste',?,?,'synthetic','ACTIVE',?,?,?)",[id,id+'@example.test',id+'@example.test',now,now,now]);await query('INSERT INTO $DB.organizer_sessions(id,organizer_id,token_digest,csrf_token,credentials_version,created_at,last_activity_at,expires_at) VALUES (?,?,?,?,1,?,?,?)',[randomUUID(),id,digestToken(token),csrf,now,now,new Date(now.getTime()+3600000)]);return {id,cookie:'__Host-tb_session='+token,csrf};}
 function call(method:'GET'|'POST'|'PATCH',path:string,payload?:Record<string,unknown>,tag?:string,who=alice){return app.inject({method,url:'/api/v1/pools'+path,headers:{origin:config.APP_ORIGIN,cookie:who.cookie,'x-csrf-token':who.csrf,...tag!==undefined?{'if-match':tag}:{}},payload});}
 async function create(data:Record<string,unknown>={}){const r=await call('POST','',data);expect(r.statusCode).toBe(201);return r;}
 async function published(state='OPEN'){const made=await create(full);await query('UPDATE $DB.pools SET entry_status=?,opened_at=? WHERE id=?',[state,now,made.json().id]);return call('GET','/'+made.json().id);}
 beforeAll(async()=>{database='tb_pools_test_'+randomUUID().replaceAll('-','');admin=mariadb.createPool({...credentials,multipleStatements:true,connectionLimit:2});await admin.query('CREATE DATABASE '+database+' CHARACTER SET utf8mb4 COLLATE utf8mb4_bin');for(const f of readdirSync('db/migrations').sort()){const sql=readFileSync('db/migrations/'+f,'utf8').split('-- migrate:up transaction:false')[1].split('-- migrate:down')[0];await admin.query('USE '+database+';'+sql);}});
 beforeEach(async()=>{now=new Date('2026-12-28T12:00:00Z');alice=await identity();bob=await identity();pool=mariadb.createPool({...credentials,database,connectionLimit:5});repository=new MysqlPoolsRepository(pool);app=await buildApp({config,repository,access:repository,pools:repository,clock:()=>now,hash:async()=> 'synthetic',verify:async()=>false,delay:async()=>{},mailer:{send:async()=>{}}});});
 afterEach(async()=>{await app.close();});afterAll(async()=>{await admin.query('DROP DATABASE '+database);await admin.end();});
 it('creates partial drafts, preserves exact cents and UTC dates, and records creation privately',async()=>{
  const empty=await create();expect(empty.json().configuration).toEqual({});expect(empty.json().entryStatus).toBe('DRAFT');expect(empty.json()).not.toHaveProperty('organizerId');
  const r=await create({...full,drawAt:'2026-12-28T11:00:00-03:00',organizerWhatsApp:'+55 (11) 99999-0000'});expect(r.json().configuration.pricePerGameCents).toBe(full.pricePerGameCents);expect(r.json().configuration.drawAt).toBe('2026-12-28T14:00:00.000Z');expect(r.headers.etag).toMatch(/^"[a-f0-9]{64}"$/);expect(r.headers['x-pool-revision']).toBe('1');
  const history=await call('GET','/'+r.json().id+'/history');expect(history.json().items[0].action).toBe('POOL_CREATED');expect(history.json().items[0].actorOrganizerId).toBe(alice.id);expect(JSON.stringify(history.json())).not.toContain(alice.csrf);
 });
 it.each(['MEGA_SENA','LOTOFACIL','QUINA'])('supports %s and game limits 1..10',async modality=>{for(const maxGamesPerSubmission of [1,10])expect((await create({modality,maxGamesPerSubmission,sharingRule:'PROPORTIONAL_TO_PAID_GAMES'})).json().configuration.maxGamesPerSubmission).toBe(maxGamesPerSubmission);});
 it.each([{organizerId:'injected'},{entryStatus:'OPEN'},{modality:'OTHER'},{contestNumber:0},{contestNumber:1.5},{contestNumber:Number.MAX_SAFE_INTEGER+1},{maxGamesPerSubmission:0},{maxGamesPerSubmission:11},{maxGamesPerSubmission:1.5},{sharingRule:'OTHER'},{pricePerGameCents:'0'},{pricePerGameCents:'01'},{pricePerGameCents:'1.23'},{pricePerGameCents:'1000000000000000000'},{pixKey:' '},{pixBeneficiary:' '},{nickname:'x'.repeat(121)},{description:'x'.repeat(2001)},{instructions:'x'.repeat(4001)},{organizerWhatsApp:'1234'},{organizerWhatsApp:'a11999990000'},{drawAt:'2026-12-28T14:00:00'},{drawAt:'2026-02-30T14:00:00Z'}])('rejects invalid configuration atomically: %j',async value=>{const r=await call('POST','',value);expect(r.statusCode).toBe(422);expect(await query('SELECT id FROM $DB.pools WHERE organizer_id=?',[alice.id])).toHaveLength(0);});
 it('validates date ordering without requiring complete drafts or a new lead-time rule',async()=>{
  expect((await call('POST','',{submissionDeadline:full.paymentDeadline,paymentDeadline:full.submissionDeadline})).json().code).toBe('INVALID_DEADLINES');expect((await call('POST','',{paymentDeadline:full.drawAt,drawAt:full.drawAt})).statusCode).toBe(422);
  const r=await create({...full,submissionDeadline:full.paymentDeadline});expect(r.statusCode).toBe(201);await create({drawAt:'2020-01-01T00:00:00Z'});
 });
 it('isolates list, detail, editing and history by owner with the same 404 as a missing pool',async()=>{
  const mine=await create(full),id=mine.json().id;const other=await call('POST','',{nickname:'Outro'},undefined,bob);expect(other.statusCode).toBe(201);
  const list=await call('GET','',undefined,undefined,bob);expect(list.json().items.map((p:{id:string})=>p.id)).toEqual([other.json().id]);
  const missing=await call('GET','/'+randomUUID());for(const r of [await call('GET','/'+id,undefined,undefined,bob),await call('PATCH','/'+id,{description:'other'},String(mine.headers.etag),bob),await call('GET','/'+id+'/history',undefined,undefined,bob)]){expect(r.statusCode).toBe(404);expect(r.json().message).toBe(missing.json().message);}
 });
 it('requires Origin, a valid session and CSRF, including after logout/reset/expiry',async()=>{
  for(const h of [{cookie:alice.cookie,'x-csrf-token':alice.csrf},{origin:config.APP_ORIGIN},{origin:config.APP_ORIGIN,cookie:alice.cookie}]){const r=await app.inject({method:'POST',url:'/api/v1/pools',payload:{},headers:h});expect([401,403]).toContain(r.statusCode);}
  now=new Date(now.getTime()+1800000);expect((await call('GET','')).statusCode).toBe(401);expect((await call('POST','',{})).statusCode).toBe(401);
 });
 it('requires the exact strong ETag, including concurrent edits and no-op behavior',async()=>{
  const r=await create({description:'Before'}),id=r.json().id,tag=String(r.headers.etag);
  expect((await call('PATCH','/'+id,{description:'After'})).statusCode).toBe(428);
  for(const bad of ['*','W/'+tag,tag+', '+tag,'invalid'])expect((await call('PATCH','/'+id,{description:'After'},bad)).statusCode).toBe(412);
  const replies=await Promise.all([call('PATCH','/'+id,{description:'One'},tag),call('PATCH','/'+id,{description:'Two'},tag)]);expect(replies.map(v=>v.statusCode).sort()).toEqual([200,412]);
  const current=await call('GET','/'+id),again=await call('PATCH','/'+id,{description:current.json().configuration.description},String(current.headers.etag));expect(again.headers.etag).toBe(current.headers.etag);expect(again.json().revision).toBe(2);
  const hist=await call('GET','/'+id+'/history');expect(hist.json().items).toHaveLength(2);expect(hist.json().items[0].details.changes.description.before).toBe('Before');
  expect((await call('PATCH','/'+id,{},String(current.headers.etag))).statusCode).toBe(422);
 });
 it.each(['modality','contestNumber','nickname','pricePerGameCents','sharingRule','maxGamesPerSubmission','pixKey','pixBeneficiary','paymentDeadline'] as const)('rejects even same-value attempts to alter fixed field %s after opening',async key=>{
  const r=await published(),tag=String(r.headers.etag);const reply=await call('PATCH','/'+r.json().id,{[key]:r.json().configuration[key]},tag);expect(reply.statusCode).toBe(409);expect(reply.json().code).toBe('IMMUTABLE_CONFIGURATION');expect((await call('GET','/'+r.json().id)).headers.etag).toBe(tag);
 });
 it.each(['OPEN','CLOSED'])('edits descriptions/instructions/contact/draw with history and notices in %s',async state=>{
  const r=await published(state),id=r.json().id;const changed=await call('PATCH','/'+id,{description:'Nova descrição',instructions:'Novas instruções',organizerWhatsApp:'(21) 98888-0000',drawAt:'2026-12-28T15:00:00Z'},String(r.headers.etag));expect(changed.statusCode).toBe(200);expect(changed.json().revision).toBe(2);const notices=await query('SELECT field FROM $DB.pool_notices WHERE pool_id=? ORDER BY field',[id]);expect(notices.map((v:{field:string})=>v.field)).toEqual(['drawAt','organizerWhatsApp']);
 });
 it('permits only a forward extension before the existing deadline without changing payment',async()=>{
  const r=await published(),id=r.json().id,tag=String(r.headers.etag);
  expect((await call('PATCH','/'+id,{submissionDeadline:'2026-12-28T12:45:00Z'},tag)).statusCode).toBe(200);const next=await call('GET','/'+id);expect(next.json().configuration.paymentDeadline).toBe('2026-12-28T13:00:00.000Z');
  expect((await call('PATCH','/'+id,{submissionDeadline:'2026-12-28T12:40:00Z'},String(next.headers.etag))).statusCode).toBe(409);expect((await call('PATCH','/'+id,{submissionDeadline:'2026-12-28T13:01:00Z'},String(next.headers.etag))).statusCode).toBe(422);
  now=new Date('2026-12-28T12:45:00Z');await query('UPDATE $DB.organizer_sessions SET last_activity_at=? WHERE organizer_id=?',[now,alice.id]);expect((await call('PATCH','/'+id,{submissionDeadline:'2026-12-28T12:50:00Z'},String(next.headers.etag))).statusCode).toBe(409);
  const closed=await published('CLOSED');expect((await call('PATCH','/'+closed.json().id,{submissionDeadline:'2026-12-28T12:55:00Z'},String(closed.headers.etag))).statusCode).toBe(409);
 });
 it('paginates only the owner pools with scoped cursors and validates page inputs',async()=>{
  for(let n=0;n<3;n++){await create({contestNumber:n+1});now=new Date(now.getTime()+1);}
  const first=await call('GET','?limit=2');expect(first.json().items).toHaveLength(2);expect(first.json().nextCursor).toBeTruthy();const last=await call('GET','?limit=2&cursor='+first.json().nextCursor);expect(last.json().items).toHaveLength(1);expect(last.json().nextCursor).toBeNull();expect(new Set([...first.json().items,...last.json().items].map((v:{id:string})=>v.id)).size).toBe(3);
  expect((await call('GET','?cursor='+first.json().nextCursor,undefined,undefined,bob)).statusCode).toBe(422);
  for(const qs of ['?limit=0','?limit=101','?limit=x','?unknown=1','?cursor=wrong','?cursor=!'])expect((await call('GET',qs)).statusCode).toBe(422);
  const bad=Buffer.from(JSON.stringify({scope:alice.id+'/pools',value:'wrong',id:randomUUID()})).toString('base64url');expect((await call('GET','?cursor='+bad)).statusCode).toBe(422);
 });
 it('paginates history in revision order and rejects cross-resource cursors',async()=>{
  const made=await create(),id=made.json().id;let tag=String(made.headers.etag);for(let n=0;n<3;n++){const r=await call('PATCH','/'+id,{nickname:'Draft '+n},tag);expect(r.statusCode).toBe(200);tag=String(r.headers.etag);}
  const a=await call('GET','/'+id+'/history?limit=2'),b=await call('GET','/'+id+'/history?limit=2&cursor='+a.json().nextCursor);expect(a.json().items).toHaveLength(2);expect(b.json().items).toHaveLength(2);expect(b.json().nextCursor).toBeNull();expect(b.json().items.at(-1).action).toBe('POOL_CREATED');
  const other=await create();expect((await call('GET','/'+other.json().id+'/history?cursor='+a.json().nextCursor)).statusCode).toBe(422);expect((await call('GET','/'+id+'/history?cursor=invalid')).statusCode).toBe(422);
 });
 it('rolls back creation and activity when history cannot be saved',async()=>{
  await query("CREATE TRIGGER $DB.fail_pool_history BEFORE INSERT ON $DB.pool_history FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic history fault'");now=new Date(now.getTime()+60000);
  try{expect((await call('POST','',{nickname:'Fail'})).statusCode).toBe(503);expect(await query('SELECT id FROM $DB.pools WHERE organizer_id=?',[alice.id])).toHaveLength(0);}
  finally{await query('DROP TRIGGER $DB.fail_pool_history');}await create();
 });
 it('rolls back configuration, history and notices when notice persistence fails',async()=>{
  const made=await published(),id=made.json().id,tag=String(made.headers.etag);await query("CREATE TRIGGER $DB.fail_pool_notice BEFORE INSERT ON $DB.pool_notices FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic notice fault'");
  try{expect((await call('PATCH','/'+id,{organizerWhatsApp:'(21) 98888-0000'},tag)).statusCode).toBe(503);expect((await call('GET','/'+id)).headers.etag).toBe(tag);expect((await call('GET','/'+id+'/history')).json().items).toHaveLength(1);}
  finally{await query('DROP TRIGGER $DB.fail_pool_notice');}expect((await call('PATCH','/'+id,{organizerWhatsApp:'(21) 98888-0000'},tag)).statusCode).toBe(200);
 });
 it('serializes configuration against password reset and never lets a revoked session write again',async()=>{
  const made=await create(),token=randomBytes(32).toString('base64url');await query('UPDATE $DB.organizer_accounts SET reset_generation=1 WHERE id=?',[alice.id]);await query("INSERT INTO $DB.account_action_links(id,organizer_id,purpose,generation,token_digest,issued_at,expires_at) VALUES (?,?,'PASSWORD_RESET',1,?,?,?)",[randomUUID(),alice.id,digestToken(token),now,new Date(now.getTime()+1800000)]);
  const [edited]=await Promise.all([call('PATCH','/'+made.json().id,{nickname:'Racing'},String(made.headers.etag)),repository.reset(digestToken(token),'new-synthetic',now,'race')]);expect([200,401]).toContain(edited.statusCode);expect((await call('POST','',{})).statusCode).toBe(401);
 });
 it('accepts the full Unicode configuration within the domain body limit while preserving the auth limit',async()=>{
  expect((await create({description:'界'.repeat(2000),instructions:'界'.repeat(4000)})).statusCode).toBe(201);expect((await call('POST','',{instructions:'x'.repeat(66000)})).statusCode).toBe(413);
  expect((await call('GET','/invalid-id')).statusCode).toBe(422);
 });
});
