import {z} from 'zod';
import type {PoolConnection} from 'mariadb';
import {MysqlPaymentsRepository} from './payments.js';
import {detail,type Auth,type PoolDetail} from './pools.js';
import type {Receipt} from './participations.js';
import {AppError} from './errors.js';
import {date} from './repository.js';
type Sharing='EQUAL_PER_PERSON'|'PROPORTIONAL_TO_PAID_GAMES';
export type CompositionSummary={version:number;finalizedAt:string;finalizedBy:string;eligibleParticipants:number;confirmedReceipts:number;confirmedGames:number};
export type Composition={summary:CompositionSummary;participants:{id:string;emailNormalized:string;weightInGames:number;confirmedReceiptIds:string[]}[];receipts:{receipt:Receipt;paymentStatus:'CONFIRMED'|'CANCELLED'}[];sharingRule:Sharing};
type Page={limit:number;cursor?:string};
export interface ConferenceRepository{
 finalizeConference(i:Auth,id:string,revision:number):Promise<{data:Composition;revision:number}>;
 reopenConference(i:Auth,id:string,revision:number):Promise<PoolDetail>;
 listCompositions(i:Auth,id:string,page:Page):Promise<{items:CompositionSummary[];nextCursor:string|null;revision:number}>;
 getComposition(i:Auth,id:string,version:number):Promise<{data:Composition;revision:number}>;
}
type VersionRow={version:bigint;finalized_at:string;finalized_by:string;eligible_participants:bigint;confirmed_receipts:bigint;confirmed_games:bigint;sharing_rule_snapshot:Sharing};
const summary=(r:VersionRow):CompositionSummary=>({version:Number(r.version),finalizedAt:new Date(date(r.finalized_at)).toISOString(),finalizedBy:r.finalized_by,eligibleParticipants:Number(r.eligible_participants),confirmedReceipts:Number(r.confirmed_receipts),confirmedGames:Number(r.confirmed_games)});
const json=<T>(v:T|string):T=>typeof v==='string'?JSON.parse(v) as T:v;
const versionValue=z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const cursorSchema=z.strictObject({scope:z.string(),version:versionValue});
export class MysqlConferenceRepository extends MysqlPaymentsRepository implements ConferenceRepository{
 private async readComposition(c:PoolConnection,id:string,version:number):Promise<Composition>{
  const r=(await c.query<VersionRow[]>('SELECT * FROM composition_versions WHERE pool_id=? AND version=?',[id,version]))[0];
  if(!r)throw new AppError(404,'NOT_FOUND','Composição não encontrada.');
  const members=await c.query<{participant_id:string;email_normalized_snapshot:string;weight_in_games:bigint}[]>('SELECT participant_id,email_normalized_snapshot,weight_in_games FROM composition_members WHERE pool_id=? AND version=? ORDER BY participant_id',[id,version]);
  const receipts=await c.query<{participation_id:string;participant_id:string;payment_status_snapshot:'CONFIRMED'|'CANCELLED';original_receipt_snapshot:Receipt|string}[]>('SELECT participation_id,participant_id,payment_status_snapshot,original_receipt_snapshot FROM composition_receipts WHERE pool_id=? AND version=? ORDER BY participation_id',[id,version]);
  return {summary:summary(r),participants:members.map(m=>({id:m.participant_id,emailNormalized:m.email_normalized_snapshot,weightInGames:Number(m.weight_in_games),confirmedReceiptIds:receipts.filter(p=>p.participant_id===m.participant_id&&p.payment_status_snapshot==='CONFIRMED').map(p=>p.participation_id)})),receipts:receipts.map(p=>({receipt:json(p.original_receipt_snapshot),paymentStatus:p.payment_status_snapshot})),sharingRule:r.sharing_rule_snapshot};
 }
 async finalizeConference(i:Auth,id:string,revision:number){return this.authorized(i,true,async(c,owner)=>{
  const pool=await this.owned(c,owner,id,i);
  if(await this.expire(c,pool,i))return this.stale(pool);
  if(Number(pool.revision)!==revision)throw this.stale(pool);
  if(pool.conference_status==='FINALIZED')throw new AppError(409,'CONFERENCE_ALREADY_FINALIZED','A conferência já está finalizada. Recarregue para consultar a composição.');
  if(pool.entry_status!=='CLOSED')throw new AppError(409,'ENTRIES_NOT_CLOSED','Encerre os envios antes de finalizar a conferência.');
  const receipts=await c.query<{id:string;participant_id:string;payment_status:'PENDING'|'CONFIRMED'|'CANCELLED'}[]>('SELECT id,participant_id,payment_status FROM participations WHERE pool_id=? ORDER BY id',[id]);
  if(receipts.some(p=>p.payment_status==='PENDING'))throw new AppError(409,'PENDING_PARTICIPATIONS','Resolva os comprovantes pendentes antes de finalizar a conferência.');
  const version=Number(pool.composition_counter)+1;if(!Number.isSafeInteger(version))throw new AppError(422,'VALIDATION_ERROR','O limite técnico de versões foi atingido.');
  const games=await c.query<{id:string;participation_id:string;participant_id:string;numbers_json:number[]|string}[]>('SELECT id,participation_id,participant_id,numbers_json FROM participation_games WHERE pool_id=? ORDER BY participation_id,position',[id]);
  const confirmed=new Set(receipts.filter(p=>p.payment_status==='CONFIRMED').map(p=>p.id));
  const members=await c.query<{id:string;email_normalized:string}[]>('SELECT id,email_normalized FROM pool_participants WHERE pool_id=? ORDER BY id',[id]);
  const eligible=members.map(m=>({...m,weight:games.filter(g=>g.participant_id===m.id&&confirmed.has(g.participation_id)).length})).filter(m=>m.weight>0),gameCount=games.filter(g=>confirmed.has(g.participation_id)).length;
  await c.query('INSERT INTO composition_versions(pool_id,version,finalized_at,finalized_by,sharing_rule_snapshot,eligible_participants,confirmed_receipts,confirmed_games) VALUES (?,?,?,?,?,?,?,?)',[id,version,i.now,owner,pool.sharing_rule,eligible.length,confirmed.size,gameCount]);
  for(const m of eligible)await c.query('INSERT INTO composition_members(pool_id,version,participant_id,email_normalized_snapshot,weight_in_games) VALUES (?,?,?,?,?)',[id,version,m.id,m.email_normalized,m.weight]);
  for(const p of receipts)await c.query('INSERT INTO composition_receipts(pool_id,version,participation_id,participant_id,payment_status_snapshot,original_receipt_snapshot,included_in_apportionment) VALUES (?,?,?,?,?,?,?)',[id,version,p.id,p.participant_id,p.payment_status,JSON.stringify(await this.readReceipt(c,id,p.id)),confirmed.has(p.id)]);
  for(const g of games)await c.query('INSERT INTO composition_games(pool_id,version,game_id,participation_id,participant_id,numbers_snapshot,included_in_apportionment) VALUES (?,?,?,?,?,?,?)',[id,version,g.id,g.participation_id,g.participant_id,JSON.stringify(json(g.numbers_json)),confirmed.has(g.participation_id)]);
  await c.query("UPDATE pools SET conference_status='FINALIZED',composition_counter=?,current_composition_version=?,current_apportionment_id=NULL,revision=?,updated_at=? WHERE id=?",[version,version,revision+1,i.now,id]);
  await this.poolHistory(c,id,owner,revision+1,'CONFERENCE_FINALIZED',{compositionVersion:version,eligibleParticipants:eligible.length,confirmedReceipts:confirmed.size,confirmedGames:gameCount},i);
  return {data:await this.readComposition(c,id,version),revision:revision+1};
 });}
 async reopenConference(i:Auth,id:string,revision:number){return this.authorized(i,true,async(c,owner)=>{
  const pool=await this.owned(c,owner,id,i);
  if(await this.expire(c,pool,i))return this.stale(pool);
  if(Number(pool.revision)!==revision)throw this.stale(pool);
  if(pool.conference_status!=='FINALIZED')throw new AppError(409,'CONFERENCE_NOT_FINALIZED','Só é possível reabrir uma conferência finalizada.');
  const event=await this.poolHistory(c,id,owner,revision+1,'CONFERENCE_REOPENED',{compositionVersion:Number(pool.current_composition_version),invalidatedApportionmentId:pool.current_apportionment_id},i);
  await c.query("UPDATE apportionments SET validity='INVALIDATED',invalidated_at=?,invalidation_history_event_id=? WHERE pool_id=? AND validity='CURRENT'",[i.now,event,id]);
  await c.query("UPDATE pools SET conference_status='CHECKING',current_composition_version=NULL,current_apportionment_id=NULL,revision=?,updated_at=? WHERE id=?",[revision+1,i.now,id]);
  return detail(await this.owned(c,owner,id,i));
 });}
 async listCompositions(i:Auth,id:string,page:Page){return this.authorized(i,false,async(c,owner)=>{
  const pool=await this.owned(c,owner,id,i),scope=owner+'/'+id+'/compositions';let after:number|null=null;
  if(page.cursor!==undefined){try{if(!/^[A-Za-z0-9_-]+$/.test(page.cursor))throw Error();const parsed=cursorSchema.parse(JSON.parse(Buffer.from(page.cursor,'base64url').toString('utf8')));if(parsed.scope!==scope)throw Error();after=parsed.version;}catch{throw new AppError(422,'VALIDATION_ERROR','Cursor inválido. Recarregue as composições.');}}
  await this.expire(c,pool,i);
  const rows=await c.query<VersionRow[]>('SELECT * FROM composition_versions WHERE pool_id=?'+(after!==null?' AND version<?':'')+' ORDER BY version DESC LIMIT ?',[id,...after!==null?[after]:[],page.limit+1]);
  const items=rows.slice(0,page.limit).map(summary),last=items.at(-1);
  return {items,nextCursor:rows.length>page.limit&&last?Buffer.from(JSON.stringify({scope,version:last.version})).toString('base64url'):null,revision:Number(pool.revision)};
 });}
 async getComposition(i:Auth,id:string,version:number){return this.authorized(i,false,async(c,owner)=>{const pool=await this.owned(c,owner,id,i),data=await this.readComposition(c,id,version);await this.expire(c,pool,i);return {data,revision:Number(pool.revision)};});}
}
