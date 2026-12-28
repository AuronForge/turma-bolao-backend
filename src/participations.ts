import {randomUUID,timingSafeEqual} from 'node:crypto';
import type {PoolConnection} from 'mariadb';
import {MysqlPoolsRepository,configuration,type Row} from './pools.js';
import {completePoolConfiguration,phoneDigits,type CompletePoolConfiguration} from './pool-validation.js';
import {participationRequest,validatedGames,payloadDigest} from './participation-validation.js';
import {digestToken,date} from './repository.js';
import {AppError} from './errors.js';
export type Receipt={id:string;issuedAt:string;participant:{name:string;whatsApp:string;email:string};poolSnapshot:CompletePoolConfiguration;games:{id:string;numbers:number[]}[];totalCents:string;issuedPaymentStatus:'PENDING'};
export interface ParticipationsRepository{
 submit(code:string,key:string,secret:string,body:unknown,requestId:string):Promise<{receipt:Receipt;created:boolean}>;
 receipt(code:string,id:string,secret:string):Promise<Receipt>;
}
const missing=()=>new AppError(404,'NOT_FOUND','Envio indisponível. Confira os dados desta aba.');
const json=<T>(v:T|string):T=>typeof v==='string'?JSON.parse(v) as T:v;
export class MysqlParticipationsRepository extends MysqlPoolsRepository implements ParticipationsRepository{
 async submit(code:string,key:string,secret:string,body:unknown,requestId:string){
  const result=await this.transaction(async c=>{
   const pool=(await c.query<Row[]>("SELECT * FROM pools WHERE public_code=? AND entry_status<>'DRAFT' FOR UPDATE",[code]))[0];
   if(!pool)throw missing();
   const previous=(await c.query<{receipt_secret_digest:Buffer;canonical_payload_digest:Buffer;participation_id:string}[]>('SELECT receipt_secret_digest,canonical_payload_digest,participation_id FROM participation_requests WHERE pool_id=? AND idempotency_key=?',[pool.id,key]))[0];
   if(previous){
    if(!timingSafeEqual(previous.receipt_secret_digest,digestToken(secret)))throw missing();
    if(!timingSafeEqual(previous.canonical_payload_digest,payloadDigest(body)))throw new AppError(409,'IDEMPOTENCY_CONFLICT','Este envio já possui outros dados. Recupere o corpo original nesta aba.');
    return {receipt:await this.readReceipt(c,pool.id,previous.participation_id),created:false};
   }
   const now=this.domainClock();
   const expired=await this.expire(c,pool,{now,requestId});
   if(pool.entry_status!=='OPEN'){
    const error=new AppError(409,'POOL_NOT_OPEN','Os envios deste bolão estão encerrados.');
    if(expired)return error;throw error;
   }
   const input=participationRequest.parse(body),snapshot=completePoolConfiguration.parse(configuration(pool));
   const canonical=validatedGames(input.games,snapshot.modality,snapshot.maxGamesPerSubmission);
   const total=BigInt(snapshot.pricePerGameCents)*BigInt(input.games.length);
   if(total>999999999999999999n)throw new AppError(422,'VALIDATION_ERROR','O total ultrapassa o limite técnico de centavos deste envio. Reduza a quantidade de jogos.');
   const original=(body as {participant:Receipt['participant']}).participant;
   let participant=(await c.query<{id:string;reference_name:string;reference_whatsapp_digits:string}[]>('SELECT id,reference_name,reference_whatsapp_digits FROM pool_participants WHERE pool_id=? AND email_normalized=? FOR UPDATE',[pool.id,input.participant.email]))[0];
   const first=!participant;
   if(!participant){participant={id:randomUUID(),reference_name:input.participant.name.trim(),reference_whatsapp_digits:phoneDigits(input.participant.whatsApp)};await c.query('INSERT INTO pool_participants(id,pool_id,email_normalized,reference_name,reference_whatsapp_digits) VALUES (?,?,?,?,?)',[participant.id,pool.id,input.participant.email,participant.reference_name,participant.reference_whatsapp_digits]);}
   for(const combination of canonical)if((await c.query('SELECT game_id FROM active_game_reservations WHERE pool_id=? AND participant_id=? AND canonical_combination=?',[pool.id,participant.id,combination])).length)throw new AppError(409,'DUPLICATE_GAME','Uma destas combinações já está em um comprovante pendente ou confirmado deste e-mail neste bolão.');
   const divergent=participant.reference_name!==input.participant.name.trim()||participant.reference_whatsapp_digits!==phoneDigits(input.participant.whatsApp),id=randomUUID();
   await c.query("INSERT INTO participations(id,pool_id,participant_id,name_original,whatsapp_original,email_original,issued_at,immutable_pool_snapshot,total_cents,contact_divergence) VALUES (?,?,?,?,?,?,?,?,?,?)",[id,pool.id,participant.id,original.name,original.whatsApp,original.email,now,JSON.stringify(snapshot),total.toString(),divergent]);
   if(first)await c.query('UPDATE pool_participants SET first_participation_id=? WHERE pool_id=? AND id=?',[id,pool.id,participant.id]);
   for(let n=0;n<input.games.length;n++){
    const gameId=randomUUID();
    await c.query('INSERT INTO participation_games(id,pool_id,participation_id,participant_id,position,numbers_json,canonical_combination) VALUES (?,?,?,?,?,?,?)',[gameId,pool.id,id,participant.id,n+1,JSON.stringify(input.games[n].numbers),canonical[n]]);
    await c.query('INSERT INTO active_game_reservations(pool_id,participant_id,canonical_combination,game_id) VALUES (?,?,?,?)',[pool.id,participant.id,canonical[n],gameId]);
   }
   await c.query('INSERT INTO participation_requests(pool_id,idempotency_key,receipt_secret_digest,canonical_payload_digest,canonicalization_version,participation_id,created_at) VALUES (?,?,?,?,1,?,?)',[pool.id,key,digestToken(secret),payloadDigest(body),id,now]);
   const revision=Number(pool.revision)+1;
   await c.query('UPDATE pools SET revision=?,updated_at=? WHERE id=?',[revision,now,pool.id]);
   await c.query("INSERT INTO pool_history(id,pool_id,revision,occurred_at,request_id,actor_type,actor_organizer_id,action,details) VALUES (?,?,?,?,?,'PARTICIPANT',NULL,'PARTICIPATION_SUBMITTED',?)",[randomUUID(),pool.id,revision,now,requestId,JSON.stringify({receiptId:id,gameCount:input.games.length,totalCents:total.toString(),contactDivergence:divergent})]);
   return {receipt:await this.readReceipt(c,pool.id,id),created:true};
  });
  if(result instanceof AppError)throw result;
  return result;
 }
 async receipt(code:string,id:string,secret:string){return this.transaction(async c=>{
  const authorized=(await c.query<{pool_id:string;receipt_secret_digest:Buffer}[]>("SELECT r.pool_id,r.receipt_secret_digest FROM participation_requests r JOIN pools p ON p.id=r.pool_id WHERE p.public_code=? AND p.entry_status<>'DRAFT' AND r.participation_id=?",[code,id]))[0];
  if(!authorized||!timingSafeEqual(authorized.receipt_secret_digest,digestToken(secret)))throw missing();
  return this.readReceipt(c,authorized.pool_id,id);
 });}
 protected async readReceipt(c:PoolConnection,poolId:string,id:string):Promise<Receipt>{
  const r=(await c.query<{id:string;issued_at:string;name_original:string;whatsapp_original:string;email_original:string;immutable_pool_snapshot:CompletePoolConfiguration|string;total_cents:bigint}[]>('SELECT id,issued_at,name_original,whatsapp_original,email_original,immutable_pool_snapshot,total_cents FROM participations WHERE pool_id=? AND id=?',[poolId,id]))[0];
  if(!r)throw missing();
  const games=await c.query<{id:string;numbers_json:number[]|string}[]>('SELECT id,numbers_json FROM participation_games WHERE pool_id=? AND participation_id=? ORDER BY position',[poolId,id]);
  return {id:r.id,issuedAt:new Date(date(r.issued_at)).toISOString(),participant:{name:r.name_original,whatsApp:r.whatsapp_original,email:r.email_original},poolSnapshot:json(r.immutable_pool_snapshot),games:games.map(g=>({id:g.id,numbers:json(g.numbers_json)})),totalCents:String(r.total_cents),issuedPaymentStatus:'PENDING'};
 }
}
