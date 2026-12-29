import {beforeAll,beforeEach,afterEach,afterAll,describe,it,expect} from 'vitest';
import mariadb,{type Pool} from 'mariadb';
import {randomUUID,randomBytes} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {MysqlParticipationsRepository} from '../src/participations.js';
import {MysqlPaymentsRepository} from '../src/payments.js';
import {digestToken} from '../src/repository.js';
import {buildApp} from './support/contract-app.js';
import {loadConfig} from '../src/config.js';
import {renderReceipt} from '../src/receipt-image.js';
import {modalities} from '../src/participation-validation.js';
const suite=process.env.RUN_DB_TESTS==='1'?describe:describe.skip;
suite('public participation on MariaDB',()=>{
 let admin:Pool,repository:MysqlParticipationsRepository,app:Awaited<ReturnType<typeof buildApp>>,database:string,now:Date,owner:string,cookie:string,csrf:string,imageFails:boolean,imageCalls:number;
 const config=loadConfig({APP_ORIGIN:'https://localhost:9443',DATABASE_URL:'mysql://root:synthetic@127.0.0.1/test',ADDRESS_KEY_SECRET:'a'.repeat(64),SMTP_HOST:'mailpit'});
 const url=new URL(process.env.TEST_DB_URL??'mysql://root:ci-schema-synthetic@127.0.0.1:3306/');
 const credentials={host:url.hostname,port:Number(url.port||3306),user:decodeURIComponent(url.username),password:decodeURIComponent(url.password),timezone:'+00:00',dateStrings:true};
 const query=async(sql:string,args:unknown[]=[])=>admin.query(sql.replaceAll('$DB',database),args);
 const secret=()=>randomBytes(32).toString('base64url');
 const body=(games=1,modality:keyof typeof modalities='MEGA_SENA')=>({participant:{name:'Pessoa de teste',whatsApp:'(11) 99999-0000',email:'Pessoa+turma@Example.test'},games:Array.from({length:games},(_,i)=>({numbers:Array.from({length:modalities[modality].count},(_,n)=>n+i+1)}))});
 const conditions={modality:'MEGA_SENA',contestNumber:1234,nickname:'Turma',instructions:'Envie o comprovante.',pricePerGameCents:'1250',sharingRule:'EQUAL_PER_PERSON',maxGamesPerSubmission:10,drawAt:'2026-12-28T14:00:00Z',submissionDeadline:'2026-12-28T12:30:00Z',paymentDeadline:'2026-12-28T13:00:00Z',pixKey:'synthetic@example.test',pixBeneficiary:'Pessoa de teste',organizerWhatsApp:'(11) 99999-0000'};
 function manage(method:'POST'|'GET'|'PATCH',path:string,payload?:Record<string,unknown>,headers:Record<string,string>={}){return app.inject({method,url:'/api/v1/pools'+path,headers:{origin:config.APP_ORIGIN,cookie,'x-csrf-token':csrf,...headers},payload});}
 async function make(patch:Record<string,unknown>={},open=true){const r=await manage('POST','',{...conditions,...patch});expect(r.statusCode).toBe(201);const p=r.json();if(open)expect((await manage('POST','/'+p.id+'/opening',undefined,{'x-pool-revision':'1'})).statusCode).toBe(200);return p as {id:string;publicCode:string};}
 const submit=(code:string,data:unknown=body(),key=randomUUID(),token=secret())=>app.inject({method:'POST',url:'/api/v1/public/pools/'+code+'/participations',headers:{origin:config.APP_ORIGIN,'content-type':'application/json','idempotency-key':key,'x-receipt-secret':token},payload:JSON.stringify(data)});
 const image=(code:string,id:string,token:string)=>app.inject({method:'POST',url:'/api/v1/public/pools/'+code+'/receipts/'+id+'/image',headers:{origin:config.APP_ORIGIN,'x-receipt-secret':token}});
 beforeAll(async()=>{database='tb_participations_test_'+randomUUID().replaceAll('-','');admin=mariadb.createPool({...credentials,multipleStatements:true,connectionLimit:2});await admin.query('CREATE DATABASE '+database+' CHARACTER SET utf8mb4 COLLATE utf8mb4_bin');for(const f of readdirSync('db/migrations').sort())await admin.query('USE '+database+';'+readFileSync('db/migrations/'+f,'utf8').split('-- migrate:up transaction:false')[1].split('-- migrate:down')[0]);});
 beforeEach(async()=>{
  now=new Date('2026-12-28T12:00:00Z');owner=randomUUID();csrf=secret();const token=secret();cookie='__Host-tb_session='+token;imageFails=false;imageCalls=0;
  await query("INSERT INTO $DB.organizer_accounts(id,name,email_display,email_normalized,password_hash,status,activated_at,created_at,updated_at) VALUES (?,'Teste',?,?,'synthetic','ACTIVE',?,?,?)",[owner,owner+'@example.test',owner+'@example.test',now,now,now]);
  await query('INSERT INTO $DB.organizer_sessions(id,organizer_id,token_digest,csrf_token,credentials_version,created_at,last_activity_at,expires_at) VALUES (?,?,?,?,1,?,?,?)',[randomUUID(),owner,digestToken(token),csrf,now,now,new Date(now.getTime()+3600000)]);
  repository=new MysqlParticipationsRepository(mariadb.createPool({...credentials,database,connectionLimit:5}),()=>now);
  app=await buildApp({config,repository,access:repository,pools:repository,participations:repository,clock:()=>now,renderReceipt:async r=>{imageCalls++;if(imageFails)throw Error('synthetic PNG fault');return renderReceipt(r);},hash:async()=>'synthetic',verify:async()=>false,delay:async()=>{},mailer:{send:async()=>{}}});
 });
 afterEach(async()=>app.close());afterAll(async()=>{await admin.query('DROP DATABASE '+database);await admin.end();});
 it.each(['MEGA_SENA','LOTOFACIL','QUINA'] as const)('stores one and ten valid %s games with exact server totals and immutable receipt data',async modality=>{
  const p=await make({modality});for(const n of [1,10]){const input=body(n,modality);input.participant.email=n+'@example.test';const r=await submit(p.publicCode,input);expect(r.statusCode).toBe(201);expect(r.json()).toMatchObject({participant:input.participant,totalCents:String(1250*n),issuedPaymentStatus:'PENDING',poolSnapshot:{modality,maxGamesPerSubmission:10}});expect(r.json().games.map((g:{numbers:number[]})=>g.numbers)).toEqual(input.games.map(g=>g.numbers));expect(Object.keys(r.json()).sort()).toEqual(['games','id','issuedAt','issuedPaymentStatus','participant','poolSnapshot','totalCents']);}
  const events=(await manage('GET','/'+p.id+'/history')).json().items;expect(events[0]).toMatchObject({actorType:'PARTICIPANT',actorOrganizerId:null,action:'PARTICIPATION_SUBMITTED'});expect(JSON.stringify(events)).not.toContain('Pessoa+turma');
 });
 it.each([{participant:{name:'',whatsApp:'11999990000',email:'a@example.test'},games:[{numbers:[1,2,3,4,5,6]}]},{participant:{name:'A',whatsApp:'1234',email:'a@example.test'},games:[{numbers:[1,2,3,4,5,6]}]},{participant:{name:'A',whatsApp:'11999990000',email:'invalid'},games:[{numbers:[1,2,3,4,5,6]}]},{games:[]},{games:Array.from({length:11},()=>({numbers:[1,2,3,4,5,6]}))},{games:[{numbers:[0,1,2,3,4,5]}]},{games:[{numbers:[1,2,3,4,5,81]}]},{games:[{numbers:[1,2,3,4,5,6.5]}]},{games:[{numbers:[1,1,2,3,4,5]}]},{games:[{numbers:[1,2,3,4,5]}]},{games:[{numbers:[1,2,3,4,5,61]}]},{totalCents:'1'},{paymentStatus:'CONFIRMED'},{ownerId:'injected'}])('rejects invalid/tampered participation %j without side effects',async patch=>{
  const p=await make(),r=await submit(p.publicCode,{...body(),...patch});expect(r.statusCode).toBe(422);expect((await query('SELECT COUNT(*) AS n FROM $DB.participations WHERE pool_id=?',[p.id]))[0].n).toBe(0n);
 });
 it.each(['LOTOFACIL','QUINA'] as const)('applies exact modality boundaries for %s',async modality=>{const p=await make({modality});for(const invalid of [{numbers:[1,2,3,4,5,6]},{numbers:Array.from({length:modalities[modality].count},(_,n)=>n===0?modalities[modality].max+1:n)}])expect((await submit(p.publicCode,{...body(1,modality),games:[invalid]})).statusCode).toBe(422);});
 it('resolves uppercase UUIDs from printed receipts without changing their stored identity',async()=>{
  await app.close();
  const payments=new MysqlPaymentsRepository(mariadb.createPool({...credentials,database,connectionLimit:5}),()=>now);
  app=await buildApp({config,repository:payments,access:payments,pools:payments,participations:payments,payments,clock:()=>now,hash:async()=>'synthetic',verify:async()=>false,delay:async()=>{},mailer:{send:async()=>{}}});
  const p=await make(),created=await submit(p.publicCode.toUpperCase());expect(created.statusCode).toBe(201);
  const id=created.json().id,privateView=await manage('GET','/'+p.id.toUpperCase()+'/participations/'+id.toUpperCase());
  expect(privateView.statusCode).toBe(200);expect(privateView.json().receipt.id).toBe(id);
  const page=await app.inject({method:'GET',url:'/api/v1/public/pools/'+p.publicCode.toUpperCase()});expect(page.statusCode).toBe(200);expect(page.json().publicCode).toBe(p.publicCode);
 });
 it('respects the configured game limit and rejects total overflow before writing',async()=>{
  const one=await make({maxGamesPerSubmission:1});expect((await submit(one.publicCode,body(2))).statusCode).toBe(422);
  const huge=await make({pricePerGameCents:'999999999999999999'});expect((await submit(huge.publicCode,body(2))).statusCode).toBe(422);expect((await submit(huge.publicCode)).json().totalCents).toBe('999999999999999999');
 });
 it('blocks same-envelope duplicates independent of number order',async()=>{const p=await make(),a=body();expect((await submit(p.publicCode,{...a,games:[a.games[0],{numbers:[6,5,4,3,2,1]}]})).json().code).toBe('DUPLICATE_GAME');});
 it('normalizes email only for grouping, preserves original contacts, and blocks active combinations across sends',async()=>{
  const p=await make(),input=body();input.participant.email='  Pessoa+turma@EXAMPLE.test  ';const first=await submit(p.publicCode,input);expect(first.json().participant.email).toBe(input.participant.email);const other=body();other.participant.email='pessoa+turma@example.test';other.games[0].numbers.reverse();expect((await submit(p.publicCode,other)).json().code).toBe('DUPLICATE_GAME');
  for(const email of ['pessoa+outra@example.test','pes.soa+turma@example.test']){other.participant.email=email;expect((await submit(p.publicCode,other)).statusCode).toBe(201);}
  const otherPool=await make();expect((await submit(otherPool.publicCode,input)).statusCode).toBe(201);
 });
 it('uses the first normalized name/digits as contact reference and accepts but flags divergence',async()=>{
  const p=await make();await submit(p.publicCode);const same=body(2);same.games=[same.games[1]];same.participant.whatsApp='11 99999-0000';const a=await submit(p.publicCode,same);expect(a.statusCode).toBe(201);expect((await query('SELECT contact_divergence FROM $DB.participations WHERE id=?',[a.json().id]))[0].contact_divergence).toBe(0);
  for(const patch of [{name:'Outra pessoa'},{whatsApp:'(21) 98888-0000'}]){const input=body(4);input.games=[input.games[Object.keys(patch)[0]==='name'?2:3]];Object.assign(input.participant,patch);const r=await submit(p.publicCode,input);expect(r.statusCode).toBe(201);expect((await query('SELECT contact_divergence FROM $DB.participations WHERE id=?',[r.json().id]))[0].contact_divergence).toBe(1);}
  expect((await query('SELECT COUNT(*) AS n FROM $DB.pool_participants WHERE pool_id=?',[p.id]))[0].n).toBe(1n);
 });
 it('blocks confirmed reservations and permits reuse after cancellation without rewriting the original',async()=>{
  const p=await make(),key=randomUUID(),token=secret(),first=await submit(p.publicCode,body(),key,token),id=first.json().id;
  await query("UPDATE $DB.participations SET payment_status='CONFIRMED',paid_at=?,confirmed_at=?,confirmed_by=? WHERE id=?",[now,now,owner,id]);expect((await submit(p.publicCode)).json().code).toBe('DUPLICATE_GAME');
  await query("UPDATE $DB.participations SET payment_status='CANCELLED',cancelled_at=?,cancelled_by=?,cancellation_reason='Synthetic fixture' WHERE id=?",[now,owner,id]);await query('DELETE FROM $DB.active_game_reservations WHERE pool_id=?',[p.id]);expect((await submit(p.publicCode)).statusCode).toBe(201);expect((await submit(p.publicCode,body(),key,token)).json()).toEqual(first.json());
 });
 it('replays the exact receipt after lost response, changed conditions and manual closure, without another write',async()=>{
  const p=await make(),key=randomUUID(),token=secret(),input=body(),first=await submit(p.publicCode,input,key,token);const current=await manage('GET','/'+p.id);await manage('PATCH','/'+p.id,{instructions:'Updated',organizerWhatsApp:'(21) 98888-0000'},{'if-match':String(current.headers.etag)});const v=await manage('GET','/'+p.id);await manage('POST','/'+p.id+'/submission-closure',undefined,{'x-pool-revision':String(v.json().revision)});
  const replay=await submit(p.publicCode,{games:input.games,participant:{email:input.participant.email,whatsApp:input.participant.whatsApp,name:input.participant.name}},key,token);expect(replay.statusCode).toBe(200);expect(replay.json()).toEqual(first.json());expect((await query('SELECT COUNT(*) AS n FROM $DB.participations WHERE pool_id=?',[p.id]))[0].n).toBe(1n);expect(replay.json().poolSnapshot.instructions).toBe('Envie o comprovante.');
 });
 it('preserves array order and raw text in canonical replay, and authenticates before body conflict/validation',async()=>{
  const p=await make(),key=randomUUID(),token=secret(),input=body(2);await submit(p.publicCode,input,key,token);
  for(const changed of [{...input,games:[...input.games].reverse()},{...input,participant:{...input.participant,email:'pessoa+turma@example.test'}},{}])expect((await submit(p.publicCode,changed,key,token)).json().code).toBe('IDEMPOTENCY_CONFLICT');
  const wrong=await submit(p.publicCode,{},key,secret()),missing=await submit(randomUUID(),{},key,secret());expect(wrong.statusCode).toBe(404);expect(wrong.json().message).toBe(missing.json().message);
 });
 it('serializes concurrent idempotent retries and different keys competing for the same combination',async()=>{
  const p=await make(),key=randomUUID(),token=secret(),replies=await Promise.all([submit(p.publicCode,body(),key,token),submit(p.publicCode,body(),key,token)]);expect(replies.map(r=>r.statusCode).sort()).toEqual([200,201]);expect(replies[0].json()).toEqual(replies[1].json());
  const other=await make(),races=await Promise.all([submit(other.publicCode),submit(other.publicCode)]);expect(races.map(r=>r.statusCode).sort()).toEqual([201,409]);
 });
 it('does not let a second secret claim a concurrent idempotency key',async()=>{const p=await make(),key=randomUUID(),rs=await Promise.all([submit(p.publicCode,body(),key,secret()),submit(p.publicCode,body(),key,secret())]);expect(rs.map(r=>r.statusCode).sort()).toEqual([201,404]);});
 it('rejects new submissions at the exact deadline, persists closure, and still replays an original receipt',async()=>{
  const p=await make(),key=randomUUID(),token=secret(),first=await submit(p.publicCode,body(),key,token);now=new Date('2026-12-28T12:30:00Z');expect((await submit(p.publicCode,body(),key,token)).json()).toEqual(first.json());expect((await submit(p.publicCode)).json().code).toBe('POOL_NOT_OPEN');expect((await query('SELECT entry_status,revision FROM $DB.pools WHERE id=?',[p.id]))[0]).toMatchObject({entry_status:'CLOSED',revision:4n});expect((await query("SELECT id FROM $DB.pool_history WHERE pool_id=? AND action='SUBMISSIONS_EXPIRED'",[p.id]))).toHaveLength(1);
 });
 it('does not publish a draft and requires origin, valid credential headers and a bounded body',async()=>{
  const draft=await make({},false);expect((await submit(draft.publicCode)).statusCode).toBe(404);const p=await make();
  const endpoint='/api/v1/public/pools/'+p.publicCode+'/participations';for(const headers of [{origin:config.APP_ORIGIN},{'idempotency-key':randomUUID(),'x-receipt-secret':secret()},{origin:config.APP_ORIGIN,'idempotency-key':'bad','x-receipt-secret':'bad'}])expect([403,422]).toContain((await app.inject({method:'POST',url:endpoint,headers,payload:body()})).statusCode);
  expect((await app.inject({method:'POST',url:endpoint,headers:{origin:config.APP_ORIGIN},payload:{data:'x'.repeat(66000)}})).statusCode).toBe(413);
 });
 it.each(['participation_games','active_game_reservations','participation_requests','pool_history'])('rolls back all submission records when %s fails and permits the same retry',async table=>{
  const p=await make(),key=randomUUID(),token=secret();await query('CREATE TRIGGER $DB.fail_submission BEFORE INSERT ON $DB.'+table+" FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic submit fault'");
  try{expect((await submit(p.publicCode,body(),key,token)).statusCode).toBe(503);for(const t of ['pool_participants','participations','participation_games','active_game_reservations','participation_requests'])expect((await query('SELECT COUNT(*) AS n FROM $DB.'+t+' WHERE pool_id=?',[p.id]))[0].n).toBe(0n);expect((await query('SELECT revision FROM $DB.pools WHERE id=?',[p.id]))[0].revision).toBe(2n);}finally{await query('DROP TRIGGER $DB.fail_submission');}
  expect((await submit(p.publicCode,body(),key,token)).statusCode).toBe(201);
 });
 it('protects image access by code, receipt and secret, and generates only the original summary',async()=>{
  const p=await make(),token=secret(),r=await submit(p.publicCode,body(),randomUUID(),token),id=r.json().id;for(const result of [await image(p.publicCode,id,secret()),await image(randomUUID(),id,token),await image(p.publicCode,randomUUID(),token)])expect(result.statusCode).toBe(404);expect(imageCalls).toBe(0);
  const png=await image(p.publicCode,id,token);expect(png.statusCode).toBe(200);expect(png.headers['content-type']).toBe('image/png');expect(png.headers['cache-control']).toBe('no-store');expect(png.rawPayload.subarray(0,8)).toEqual(Buffer.from([137,80,78,71,13,10,26,10]));expect(png.headers['content-disposition']).toContain(id+'.png');expect(imageCalls).toBe(1);expect((await app.inject({method:'GET',url:'/api/v1/public/pools/'+p.publicCode+'/receipts/'+id+'/image'})).statusCode).toBe(404);
 });
 it('keeps a recorded participation when PNG fails and retries only rendering, including after closure',async()=>{
  const p=await make(),token=secret(),first=await submit(p.publicCode,body(),randomUUID(),token);imageFails=true;const failure=await image(p.publicCode,first.json().id,token);expect(failure.statusCode).toBe(503);expect(failure.json().code).toBe('IMAGE_GENERATION_FAILED');now=new Date('2026-12-28T14:00:00Z');imageFails=false;expect((await image(p.publicCode,first.json().id,token)).statusCode).toBe(200);expect((await query('SELECT COUNT(*) AS n FROM $DB.participations WHERE pool_id=?',[p.id]))[0].n).toBe(1n);expect(imageCalls).toBe(2);
 });
 it('applies the public POST rate limit independently of organizer authentication',async()=>{const p=await make();for(let n=0;n<30;n++)expect((await app.inject({method:'POST',url:'/api/v1/public/pools/'+p.publicCode+'/participations',headers:{origin:config.APP_ORIGIN},payload:{}})).statusCode).toBe(422);const limited=await submit(p.publicCode);expect(limited.statusCode).toBe(429);expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);});
 it('checks the current clock after a public submission waits for the aggregate lock',async()=>{
  const p=await make();now=new Date('2026-12-28T12:29:59Z');const blocker=await admin.getConnection();await blocker.beginTransaction();await blocker.query('SELECT id FROM '+database+'.pools WHERE id=? FOR UPDATE',[p.id]);const pending=submit(p.publicCode).then(r=>r);
  try{await expect.poll(async()=>Number((await query('SELECT COUNT(*) AS n FROM information_schema.INNODB_LOCK_WAITS'))[0].n),{timeout:5000,interval:250}).toBeGreaterThan(0);now=new Date('2026-12-28T12:30:00Z');await blocker.commit();const r=await pending;expect(r.statusCode).toBe(409);expect(r.json().code).toBe('POOL_NOT_OPEN');expect((await query('SELECT COUNT(*) AS n FROM $DB.participations WHERE pool_id=?',[p.id]))[0].n).toBe(0n);expect((await query('SELECT entry_status FROM $DB.pools WHERE id=?',[p.id]))[0].entry_status).toBe('CLOSED');}finally{await blocker.rollback();blocker.release();await pending;}
 });
 it('replays the original pending receipt after a cancelled/finalized fixture without exposing current status',async()=>{
  const p=await make(),key=randomUUID(),token=secret(),first=await submit(p.publicCode,body(),key,token);
  await query("UPDATE $DB.participations SET payment_status='CANCELLED',cancelled_at=?,cancelled_by=?,cancellation_reason='Synthetic fixture' WHERE id=?",[now,owner,first.json().id]);await query('DELETE FROM $DB.active_game_reservations WHERE pool_id=?',[p.id]);
  await query("INSERT INTO $DB.composition_versions(pool_id,version,finalized_at,finalized_by,sharing_rule_snapshot,eligible_participants,confirmed_receipts,confirmed_games) VALUES (?,1,?,?,'EQUAL_PER_PERSON',0,0,0)",[p.id,now,owner]);await query("UPDATE $DB.pools SET entry_status='CLOSED',conference_status='FINALIZED',composition_counter=1,current_composition_version=1 WHERE id=?",[p.id]);
  const replay=await submit(p.publicCode,body(),key,token);expect(replay.statusCode).toBe(200);expect(replay.json()).toEqual(first.json());expect((await image(p.publicCode,first.json().id,token)).statusCode).toBe(200);
 });

});
