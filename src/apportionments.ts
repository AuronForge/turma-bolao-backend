import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {PoolConnection} from 'mariadb';
import {MysqlConferenceRepository} from './conference.js';
import type {Auth} from './pools.js';
import {AppError} from './errors.js';
import {date} from './repository.js';
const numbers=(count:number,max:number)=>z.array(z.number().int().min(1).max(max)).length(count).refine(v=>new Set(v).size===v.length,'As dezenas devem ser distintas.');
export const apportionmentRequest=z.strictObject({compositionVersion:z.number().int().positive().max(Number.MAX_SAFE_INTEGER),result:z.discriminatedUnion('modality',[
 z.strictObject({modality:z.literal('MEGA_SENA'),numbers:numbers(6,60)}),z.strictObject({modality:z.literal('LOTOFACIL'),numbers:numbers(15,25)}),z.strictObject({modality:z.literal('QUINA'),numbers:numbers(5,80)})
]),totalPrizeCents:z.string().regex(/^(0|[1-9][0-9]{0,17})$/).optional()});
export type ApportionmentInput=z.infer<typeof apportionmentRequest>;
type Sharing='EQUAL_PER_PERSON'|'PROPORTIONAL_TO_PAID_GAMES';
type Validity='CURRENT'|'SUPERSEDED'|'INVALIDATED';
type Outcome='PRIZE'|'NO_PRIZE';
type Classification={receiptId:string;gameId:string;hits:number;prizeTier:string|null};
type Share={participantId:string;emailNormalized:string;weight:number;amountCents:string};
export type ApportionmentSummary={id:string;compositionVersion:number;createdAt:string;status:Outcome;validity:Validity};
export type Apportionment=ApportionmentSummary&{result:ApportionmentInput['result'];sharingRule:Sharing;totalPrizeCents:string;shares:Share[];organizerRemainderCents:string;classifications:Classification[];createdBy:string};
type Page={limit:number;cursor?:string};
export interface ApportionmentsRepository{
 createApportionment(i:Auth,poolId:string,revision:number,input:ApportionmentInput):Promise<{data:Apportionment;revision:number}>;
 listApportionments(i:Auth,poolId:string,page:Page):Promise<{items:ApportionmentSummary[];nextCursor:string|null;revision:number}>;
 getApportionment(i:Auth,poolId:string,id:string):Promise<{data:Apportionment;revision:number}>;
}
type Row={id:string;composition_version:bigint;created_at:string;outcome:Outcome;validity:Validity;result_snapshot:ApportionmentInput['result']|string;sharing_rule_snapshot:Sharing;total_prize_cents:bigint;organizer_remainder_cents:bigint;created_by:string};
const json=<T>(v:T|string):T=>typeof v==='string'?JSON.parse(v) as T:v;
const summary=(r:Row):ApportionmentSummary=>({id:r.id,compositionVersion:Number(r.composition_version),createdAt:new Date(date(r.created_at)).toISOString(),status:r.outcome,validity:r.validity});
const cursorSchema=z.strictObject({scope:z.string(),at:z.string().regex(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d{1,6})?$/),id:z.uuid()});
export class MysqlApportionmentsRepository extends MysqlConferenceRepository implements ApportionmentsRepository{
 private async readApportionment(c:PoolConnection,poolId:string,id:string):Promise<Apportionment>{
  const r=(await c.query<Row[]>('SELECT * FROM apportionments WHERE pool_id=? AND id=?',[poolId,id]))[0];
  if(!r)throw new AppError(404,'NOT_FOUND','Apuração não encontrada.');
  const shares=await c.query<{participant_id:string;email_normalized_snapshot:string;weight:bigint;amount_cents:bigint}[]>('SELECT * FROM apportionment_shares WHERE pool_id=? AND apportionment_id=? ORDER BY participant_id',[poolId,id]);
  const games=await c.query<{game_id:string;participation_id:string;hits:number;prize_tier:string|null}[]>('SELECT a.game_id,g.participation_id,a.hits,a.prize_tier FROM apportionment_game_classifications a JOIN composition_games g ON g.pool_id=a.pool_id AND g.version=a.composition_version AND g.game_id=a.game_id WHERE a.pool_id=? AND a.apportionment_id=? ORDER BY a.game_id',[poolId,id]);
  return {...summary(r),result:json(r.result_snapshot),sharingRule:r.sharing_rule_snapshot,totalPrizeCents:String(r.total_prize_cents),organizerRemainderCents:String(r.organizer_remainder_cents),createdBy:r.created_by,shares:shares.map(s=>({participantId:s.participant_id,emailNormalized:s.email_normalized_snapshot,weight:Number(s.weight),amountCents:String(s.amount_cents)})),classifications:games.map(g=>({gameId:g.game_id,receiptId:g.participation_id,hits:Number(g.hits),prizeTier:g.prize_tier}))};
 }
 async createApportionment(i:Auth,poolId:string,revision:number,input:ApportionmentInput){return this.authorized(i,true,async(c,owner)=>{
  const p=await this.owned(c,owner,poolId,i);
  if(await this.expire(c,p,i))return this.stale(p);
  if(Number(p.revision)!==revision)throw this.stale(p);
  if(p.conference_status!=='FINALIZED'||p.current_composition_version===null)throw new AppError(409,'CONFERENCE_NOT_FINALIZED','Finalize a conferência antes de apurar o resultado.');
  if(Number(p.current_composition_version)!==input.compositionVersion)throw new AppError(409,'STALE_COMPOSITION','A composição mudou. Recarregue e revise a versão vigente.');
  if(p.modality!==input.result.modality)throw new AppError(422,'VALIDATION_ERROR','A modalidade do resultado deve ser a mesma do bolão.');
  const version=input.compositionVersion;
  const composition=(await c.query<{sharing_rule_snapshot:Sharing}[]>('SELECT sharing_rule_snapshot FROM composition_versions WHERE pool_id=? AND version=?',[poolId,version]))[0];
  const members=await c.query<{participant_id:string;email_normalized_snapshot:string;weight_in_games:bigint}[]>('SELECT * FROM composition_members WHERE pool_id=? AND version=? ORDER BY participant_id',[poolId,version]);
  if(!members.length)throw new AppError(409,'NO_ELIGIBLE_PARTICIPANTS','Sem participantes elegíveis. O cálculo do rateio está bloqueado.');
  const games=await c.query<{game_id:string;participation_id:string;numbers_snapshot:number[]|string}[]>('SELECT game_id,participation_id,numbers_snapshot FROM composition_games WHERE pool_id=? AND version=? AND included_in_apportionment=TRUE ORDER BY game_id',[poolId,version]);
  const drawn=new Set(input.result.numbers),minimum={MEGA_SENA:4,LOTOFACIL:11,QUINA:2}[input.result.modality];
  const classifications=games.map(g=>{const hits=json(g.numbers_snapshot).filter(n=>drawn.has(n)).length;return {gameId:g.game_id,receiptId:g.participation_id,hits,prizeTier:hits>=minimum?input.result.modality+'_'+hits:null};});
  const prize=classifications.some(g=>g.prizeTier!==null),total=BigInt(input.totalPrizeCents??'0');
  if(prize&&total===0n)throw new AppError(422,'PRIZE_VALUE_REQUIRED','Há jogos premiados. Informe um valor positivo destinado ao rateio.');
  if(!prize&&total!==0n)throw new AppError(422,'NO_PRIZE_VALUE_CONFLICT','Sem jogos premiados, omita o valor ou informe zero.');
  const weights=members.map(m=>composition.sharing_rule_snapshot==='EQUAL_PER_PERSON'?1n:BigInt(m.weight_in_games)),weightSum=weights.reduce((a,b)=>a+b,0n);
  const shares=members.map((m,n)=>({participantId:m.participant_id,emailNormalized:m.email_normalized_snapshot,weight:weights[n],amount:total*weights[n]/weightSum}));
  const remainder=total-shares.reduce((a,b)=>a+b.amount,0n),id=randomUUID(),previous=p.current_apportionment_id;
  // Release the unique CURRENT slot inside this transaction; fill its successor after insertion.
  if(previous)await c.query("UPDATE apportionments SET validity='SUPERSEDED',superseded_at=? WHERE pool_id=? AND id=? AND validity='CURRENT'",[i.now,poolId,previous]);
  await c.query("INSERT INTO apportionments(id,pool_id,composition_version,result_snapshot,total_prize_cents,sharing_rule_snapshot,outcome,organizer_remainder_cents,algorithm_version,created_at,created_by,validity) VALUES (?,?,?,?,?,?,?,?,?,?,?,'CURRENT')",[id,poolId,version,JSON.stringify(input.result),String(total),composition.sharing_rule_snapshot,prize?'PRIZE':'NO_PRIZE',String(remainder),'integer-floor-v1',i.now,owner]);
  if(previous)await c.query('UPDATE apportionments SET superseded_by_id=? WHERE pool_id=? AND id=?',[id,poolId,previous]);
  for(const s of shares)await c.query('INSERT INTO apportionment_shares(apportionment_id,participant_id,pool_id,composition_version,email_normalized_snapshot,weight,amount_cents) VALUES (?,?,?,?,?,?,?)',[id,s.participantId,poolId,version,s.emailNormalized,String(s.weight),String(s.amount)]);
  for(const g of classifications)await c.query('INSERT INTO apportionment_game_classifications(apportionment_id,game_id,pool_id,composition_version,hits,prize_tier) VALUES (?,?,?,?,?,?)',[id,g.gameId,poolId,version,g.hits,g.prizeTier]);
  await c.query('UPDATE pools SET current_apportionment_id=?,revision=?,updated_at=? WHERE id=?',[id,revision+1,i.now,poolId]);
  await this.poolHistory(c,poolId,owner,revision+1,'APPORTIONMENT_CREATED',{apportionmentId:id,compositionVersion:version,result:input.result,totalPrizeCents:String(total),status:prize?'PRIZE':'NO_PRIZE',organizerRemainderCents:String(remainder),supersededApportionmentId:previous},i);
  return {data:await this.readApportionment(c,poolId,id),revision:revision+1};
 });}
 async listApportionments(i:Auth,poolId:string,page:Page){return this.authorized(i,false,async(c,owner)=>{
  const p=await this.owned(c,owner,poolId,i),scope=owner+'/'+poolId+'/apportionments';let after:z.infer<typeof cursorSchema>|null=null;
  if(page.cursor!==undefined){try{if(!/^[A-Za-z0-9_-]+$/.test(page.cursor))throw Error();after=cursorSchema.parse(JSON.parse(Buffer.from(page.cursor,'base64url').toString('utf8')));if(after.scope!==scope)throw Error();}catch{throw new AppError(422,'VALIDATION_ERROR','Cursor inválido. Recarregue as apurações.');}}
  await this.expire(c,p,i);
  const rows=await c.query<Row[]>('SELECT * FROM apportionments WHERE pool_id=?'+(after?' AND (created_at<? OR (created_at=? AND id<?))':'')+' ORDER BY created_at DESC,id DESC LIMIT ?',[poolId,...after?[after.at,after.at,after.id]:[],page.limit+1]);
  const items=rows.slice(0,page.limit).map(summary),last=rows[Math.min(rows.length,page.limit)-1];
  return {items,nextCursor:rows.length>page.limit?Buffer.from(JSON.stringify({scope,at:last.created_at,id:last.id})).toString('base64url'):null,revision:Number(p.revision)};
 });}
 async getApportionment(i:Auth,poolId:string,id:string){return this.authorized(i,false,async(c,owner)=>{const p=await this.owned(c,owner,poolId,i),data=await this.readApportionment(c,poolId,id);await this.expire(c,p,i);return {data,revision:Number(p.revision)};});}
}
