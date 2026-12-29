import {beforeAll,beforeEach,afterEach,afterAll,describe,it,expect} from 'vitest';
import mariadb,{type Pool} from 'mariadb';
import {randomUUID,randomBytes} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {MysqlPoolsRepository} from '../src/pools.js';
import {digestToken} from '../src/repository.js';
import {buildApp} from './support/contract-app.js';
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
 beforeEach(async()=>{now=new Date('2026-12-28T12:00:00Z');alice=await identity();bob=await identity();pool=mariadb.createPool({...credentials,database,connectionLimit:5});repository=new MysqlPoolsRepository(pool,()=>now);app=await buildApp({config,repository,access:repository,pools:repository,clock:()=>now,hash:async()=> 'synthetic',verify:async()=>false,delay:async()=>{},mailer:{send:async()=>{}}});});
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
  now=new Date('2026-12-28T12:45:00Z');await query('UPDATE $DB.organizer_sessions SET last_activity_at=? WHERE organizer_id=?',[now,alice.id]);expect((await call('PATCH','/'+id,{submissionDeadline:'2026-12-28T12:50:00Z'},String(next.headers.etag))).statusCode).toBe(412);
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
 function action(id:string,name='opening',revision:unknown='1',who=alice,body?:Record<string,unknown>){return app.inject({method:'POST',url:'/api/v1/pools/'+id+'/'+name,headers:{origin:config.APP_ORIGIN,cookie:who.cookie,'x-csrf-token':who.csrf,...revision!==null?{'x-pool-revision':String(revision)}:{}},payload:body});}
 const publicPage=(code:string)=>app.inject({method:'GET',url:'/api/v1/public/pools/'+code});
 const touch=()=>query('UPDATE $DB.organizer_sessions SET last_activity_at=? WHERE organizer_id=?',[now,alice.id]);
 it.each(['modality','contestNumber','drawAt','pricePerGameCents','sharingRule','maxGamesPerSubmission','submissionDeadline','paymentDeadline','pixKey','pixBeneficiary','organizerWhatsApp'])('requires %s before opening without publishing an incomplete draft',async key=>{
  const config:Record<string,unknown>={...full};delete config[key];const made=await create(config),p=made.json();expect((await action(p.id)).statusCode).toBe(422);expect((await publicPage(p.publicCode)).statusCode).toBe(404);expect((await call('GET','/'+p.id)).json().revision).toBe(1);
 });
 it('opens with equality between submission and payment, fixes configuration and exposes only the public whitelist',async()=>{
  const made=await create({...full,submissionDeadline:full.paymentDeadline}),p=made.json();const r=await action(p.id);expect(r.statusCode).toBe(200);expect(r.json()).toMatchObject({entryStatus:'OPEN',revision:2});expect(r.headers.etag).not.toBe(made.headers.etag);expect(r.headers['x-pool-revision']).toBe('2');
  const response=await publicPage(p.publicCode);expect(response.statusCode).toBe(200);expect(response.headers['cache-control']).toBe('no-store');expect(response.json()).toEqual({publicCode:p.publicCode,configuration:r.json().configuration,entryStatus:'OPEN',acceptingSubmissions:true,notices:[]});expect(JSON.stringify(response.json())).not.toContain(alice.id);expect(response.json()).not.toHaveProperty('id');
  expect((await action(p.id,'opening',2)).statusCode).toBe(409);expect((await call('PATCH','/'+p.id,{modality:'QUINA'},String(r.headers.etag))).json().code).toBe('IMMUTABLE_CONFIGURATION');
 });
 it.each([null,'0','-1','1.1','01','abc','9007199254740992'])('rejects missing or invalid observed revision %s before mutation',async revision=>{const r=await create(full);expect((await action(r.json().id,'opening',revision)).statusCode).toBe(422);expect((await call('GET','/'+r.json().id)).json().entryStatus).toBe('DRAFT');});
 it('requires current revision, ownership, Origin, session and CSRF for lifecycle actions',async()=>{
  const made=await create(full),p=made.json();expect((await action(p.id,'opening','2')).json().code).toBe('STALE_VERSION');expect((await action(p.id,'opening','1',bob)).statusCode).toBe(404);
  for(const headers of [{cookie:alice.cookie,'x-csrf-token':alice.csrf},{origin:config.APP_ORIGIN,cookie:alice.cookie},{origin:config.APP_ORIGIN,'x-csrf-token':alice.csrf}])expect([401,403]).toContain((await app.inject({method:'POST',url:'/api/v1/pools/'+p.id+'/opening',headers:{...headers,'x-pool-revision':'1'}})).statusCode);
  expect((await action(p.id,'opening',1,alice,{owner:'injected'})).statusCode).toBe(422);expect((await action(randomUUID())).statusCode).toBe(404);expect((await publicPage(p.publicCode)).statusCode).toBe(404);
 });
 it('serializes two openings and opening against a draft edit',async()=>{
  const a=await create(full),id=a.json().id;const responses=await Promise.all([action(id),action(id)]);expect(responses.map(r=>r.statusCode).sort()).toEqual([200,409]);expect((await call('GET','/'+id+'/history')).json().items.map((e:{action:string})=>e.action)).toEqual(['POOL_OPENED','POOL_CREATED']);
  const b=await create(full),races=await Promise.all([action(b.json().id),call('PATCH','/'+b.json().id,{nickname:'New'},String(b.headers.etag))]);expect(races.filter(r=>r.statusCode===200)).toHaveLength(1);expect([409,412]).toContain(races.find(r=>r.statusCode!==200)!.statusCode);
 });
 it.each(['2026-12-28T11:59:59Z','2026-12-28T12:00:00Z'])('opening at or after deadline %s closes immediately with one system event',async submissionDeadline=>{
  const made=await create({...full,submissionDeadline}),p=made.json(),opened=await action(p.id);expect(opened.statusCode).toBe(200);expect(opened.json()).toMatchObject({entryStatus:'CLOSED',revision:3});expect((await publicPage(p.publicCode)).json().acceptingSubmissions).toBe(false);
  const events=(await call('GET','/'+p.id+'/history')).json().items;expect(events.map((e:{action:string})=>e.action)).toEqual(['SUBMISSIONS_EXPIRED','POOL_OPENED','POOL_CREATED']);expect(events[0]).toMatchObject({actorType:'SYSTEM',actorOrganizerId:null,occurredAt:new Date(submissionDeadline).toISOString(),details:{effectiveAt:new Date(submissionDeadline).toISOString(),recordedAt:now.toISOString()}});
 });
 it('checks the exact deadline and records closure once across concurrent public and private reads',async()=>{
  const made=await create(full),p=made.json();await action(p.id);now=new Date('2026-12-28T12:29:59.999Z');await touch();expect((await publicPage(p.publicCode)).json().acceptingSubmissions).toBe(true);
  now=new Date('2026-12-28T12:30:00Z');const reads=await Promise.all([publicPage(p.publicCode),publicPage(p.publicCode),call('GET','/'+p.id),call('GET',''),call('GET','/'+p.id+'/history')]);for(const r of reads)expect(r.statusCode).toBe(200);expect(reads[0].json()).toMatchObject({entryStatus:'CLOSED',acceptingSubmissions:false});
  const events=(await call('GET','/'+p.id+'/history')).json().items;expect(events.filter((e:{action:string})=>e.action==='SUBMISSIONS_EXPIRED')).toHaveLength(1);expect((await call('GET','/'+p.id)).json().revision).toBe(3);
 });
 it.each(['detail','list','history'])('materializes expiry first observed through private %s',async route=>{
  const made=await create(full),p=made.json();await action(p.id);now=new Date('2026-12-28T12:30:01Z');await touch();const path=route==='detail'?'/'+p.id:route==='history'?'/'+p.id+'/history':'';const r=await call('GET',path);expect(r.statusCode).toBe(200);expect((await query('SELECT entry_status,revision,submissions_closed_at,closure_recorded_at FROM $DB.pools WHERE id=?',[p.id]))[0]).toMatchObject({entry_status:'CLOSED',revision:3n,submissions_closed_at:'2026-12-28 12:30:00.000000',closure_recorded_at:'2026-12-28 12:30:01.000000'});
 });
 it.each(['extension','description','closure','opening'])('persists automatic closure independently of refused %s with current revision',async attempt=>{
  const made=await create(full),p=made.json(),opened=await action(p.id);now=new Date('2026-12-28T12:30:00Z');await touch();const r=attempt==='extension'||attempt==='description'?await call('PATCH','/'+p.id,attempt==='extension'?{submissionDeadline:'2026-12-28T12:45:00Z'}:{description:'Must not save'},String(opened.headers.etag)):await action(p.id,attempt==='closure'?'submission-closure':'opening',2);
  expect(r.statusCode).toBe(attempt==='extension'||attempt==='description'?412:409);expect(r.json().code).toBe('STALE_VERSION');expect(r.headers['x-pool-revision']).toBe('3');const current=await call('GET','/'+p.id);expect(current.json()).toMatchObject({entryStatus:'CLOSED',revision:3,configuration:{description:full.description}});expect((await call('GET','/'+p.id+'/history')).json().items).toHaveLength(3);
 });
 it('closes manually permanently and publishes notices and current contact after allowed edits',async()=>{
  const made=await create(full),p=made.json();expect((await action(p.id,'submission-closure',1)).json().code).toBe('POOL_NOT_OPEN');await action(p.id);const r=await action(p.id,'submission-closure',2);expect(r.statusCode).toBe(200);expect(r.json()).toMatchObject({entryStatus:'CLOSED',revision:3,conferenceStatus:'CHECKING'});expect((await action(p.id,'submission-closure',3)).statusCode).toBe(409);expect((await action(p.id,'opening',3)).statusCode).toBe(409);
  expect((await call('PATCH','/'+p.id,{submissionDeadline:'2026-12-28T12:45:00Z'},String(r.headers.etag))).statusCode).toBe(409);const edit=await call('PATCH','/'+p.id,{description:'Revised',instructions:'New instructions',drawAt:'2026-12-28T15:00:00Z',organizerWhatsApp:'+55 (21) 98888-0000'},String(r.headers.etag));expect(edit.statusCode).toBe(200);const page=(await publicPage(p.publicCode)).json();expect(page).toMatchObject({entryStatus:'CLOSED',acceptingSubmissions:false,configuration:{description:'Revised',instructions:'New instructions',organizerWhatsApp:'+55 (21) 98888-0000',paymentDeadline:'2026-12-28T13:00:00.000Z'}});expect(page.notices).toHaveLength(2);expect(page.notices.map((n:{field:string})=>n.field).sort()).toEqual(['drawAt','organizerWhatsApp']);for(const n of page.notices)expect(Object.keys(n).sort()).toEqual(['changedAt','field','message']);
 });
 it('extends before expiry with a public notice and preserves the fixed payment deadline',async()=>{
  const made=await create(full),p=made.json(),opened=await action(p.id);const r=await call('PATCH','/'+p.id,{submissionDeadline:'2026-12-28T13:00:00Z'},String(opened.headers.etag));expect(r.statusCode).toBe(200);const page=(await publicPage(p.publicCode)).json();expect(page.configuration.paymentDeadline).toBe('2026-12-28T13:00:00.000Z');expect(page.notices[0]).toMatchObject({field:'submissionDeadline',message:'O prazo de envio foi prorrogado.'});
 });
 it('rolls back opening and manual/automatic closure if history persistence fails, then retries safely',async()=>{
  const made=await create(full),p=made.json();await query("CREATE TRIGGER $DB.fail_lifecycle_history BEFORE INSERT ON $DB.pool_history FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic lifecycle fault'");
  try{expect((await action(p.id)).statusCode).toBe(503);expect((await call('GET','/'+p.id)).json().entryStatus).toBe('DRAFT');}finally{await query('DROP TRIGGER $DB.fail_lifecycle_history');}
  await action(p.id);await query("CREATE TRIGGER $DB.fail_lifecycle_history BEFORE INSERT ON $DB.pool_history FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic lifecycle fault'");
  try{expect((await action(p.id,'submission-closure',2)).statusCode).toBe(503);expect((await call('GET','/'+p.id)).json().entryStatus).toBe('OPEN');now=new Date('2026-12-28T12:30:00Z');expect((await publicPage(p.publicCode)).statusCode).toBe(503);expect((await query('SELECT entry_status,revision FROM $DB.pools WHERE id=?',[p.id]))[0]).toMatchObject({entry_status:'OPEN',revision:2n});}finally{await query('DROP TRIGGER $DB.fail_lifecycle_history');}
  expect((await publicPage(p.publicCode)).json().acceptingSubmissions).toBe(false);
 });
 it('gives identical public 404 for unknown and draft codes without requiring authentication',async()=>{
  const made=await create(full),draft=await publicPage(made.json().publicCode),unknown=await publicPage(randomUUID());expect(draft.statusCode).toBe(404);expect(unknown.statusCode).toBe(404);expect(draft.json().message).toBe(unknown.json().message);expect((await publicPage('invalid')).statusCode).toBe(422);
 });

 it('rechecks the deadline after waiting for a pool lock instead of using request arrival time',async()=>{
  const made=await create(full),p=made.json(),opened=await action(p.id);now=new Date('2026-12-28T12:29:59Z');await touch();const blocker=await admin.getConnection();await blocker.beginTransaction();await blocker.query('SELECT id FROM '+database+'.pools WHERE id=? FOR UPDATE',[p.id]);
  let pending:ReturnType<typeof call>|undefined,completed:string|undefined;
  try{
   pending=call('PATCH','/'+p.id,{submissionDeadline:'2026-12-28T12:45:00Z'},String(opened.headers.etag)).then(r=>{completed=r.statusCode+' '+String(r.json().code);return r;});
   await expect.poll(async()=>{if(completed)throw Error('Request finished before aggregate lock: '+completed);return Number((await query('SELECT COUNT(*) AS n FROM information_schema.INNODB_LOCK_WAITS'))[0].n);},{timeout:5000,interval:250}).toBeGreaterThan(0);
   now=new Date('2026-12-28T12:30:00Z');await blocker.commit();const response=await pending;expect(response.statusCode).toBe(412);expect(response.headers['x-pool-revision']).toBe('3');expect((await publicPage(p.publicCode)).json().acceptingSubmissions).toBe(false);
  }finally{await blocker.rollback();blocker.release();await pending;}
 });

});
