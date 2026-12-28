import {randomUUID} from 'node:crypto';
import type {PoolConnection} from 'mariadb';
import {MysqlParticipationsRepository,type Receipt} from './participations.js';
import type {Auth,Row} from './pools.js';
import {date} from './repository.js';
import {AppError} from './errors.js';
import {participationCursor,type ContactReviewInput,type PaymentInput,type CancellationInput} from './payment-validation.js';
export type PrivateParticipation={receipt:Receipt;paymentStatus:'PENDING'|'CONFIRMED'|'CANCELLED';contactDivergence:boolean;contactReview:{observation:string;reviewedAt:string;reviewedBy:string}|null;paidAt:string|null;confirmedAt:string|null;cancelledAt:string|null;cancellationReason:string|null};
export type ParticipationPage={items:PrivateParticipation[];nextCursor:string|null;poolRevision:number};
type ParticipationRow={id:string;issued_at:string;payment_status:PrivateParticipation['paymentStatus'];contact_divergence:number;paid_at:string|null;confirmed_at:string|null;cancelled_at:string|null;cancellation_reason:string|null};
type Page={limit:number;cursor?:string};
export interface PaymentsRepository{
 listParticipations(i:Auth,id:string,p:Page):Promise<ParticipationPage>;
 getParticipation(i:Auth,id:string,receiptId:string):Promise<{data:PrivateParticipation;revision:number}>;
 reviewContact(i:Auth,id:string,receiptId:string,revision:number,body:ContactReviewInput):Promise<{data:PrivateParticipation;revision:number}>;
 confirmPayment(i:Auth,id:string,receiptId:string,revision:number,body:PaymentInput):Promise<{data:PrivateParticipation;revision:number}>;
 cancelParticipation(i:Auth,id:string,receiptId:string,revision:number,body:CancellationInput):Promise<{data:PrivateParticipation;revision:number}>;
}
const iso=(v:string|null)=>v===null?null:new Date(date(v)).toISOString();
export class MysqlPaymentsRepository extends MysqlParticipationsRepository implements PaymentsRepository{
 private async participant(c:PoolConnection,poolId:string,id:string){const r=(await c.query<ParticipationRow[]>('SELECT id,issued_at,payment_status,contact_divergence,paid_at,confirmed_at,cancelled_at,cancellation_reason FROM participations WHERE pool_id=? AND id=?',[poolId,id]))[0];if(!r)throw new AppError(404,'NOT_FOUND','Comprovante não encontrado.');return r;}
 private async privateDetail(c:PoolConnection,poolId:string,r:ParticipationRow):Promise<PrivateParticipation>{
  const review=(await c.query<{observation:string;reviewed_at:string;organizer_id:string}[]>("SELECT cr.observation,cr.reviewed_at,cr.organizer_id FROM contact_reviews cr JOIN pool_history h ON h.pool_id=cr.pool_id AND h.action='CONTACT_REVIEWED' AND JSON_UNQUOTE(JSON_EXTRACT(h.details,'$.contactReviewId'))=cr.id WHERE cr.pool_id=? AND cr.participation_id=? ORDER BY h.revision DESC LIMIT 1",[poolId,r.id]))[0];
  return {receipt:await this.readReceipt(c,poolId,r.id),paymentStatus:r.payment_status,contactDivergence:!!Number(r.contact_divergence),contactReview:review?{observation:review.observation,reviewedAt:iso(review.reviewed_at)!,reviewedBy:review.organizer_id}:null,paidAt:iso(r.paid_at),confirmedAt:iso(r.confirmed_at),cancelledAt:iso(r.cancelled_at),cancellationReason:r.cancellation_reason};
 }
 async listParticipations(i:Auth,id:string,p:Page){return this.authorized(i,false,async(c,owner)=>{
  const pool=await this.owned(c,owner,id,i),scope=owner+'/'+id+'/participations';let after:{issuedAt:string;id:string}|null=null;
  if(p.cursor!==undefined){try{if(!/^[A-Za-z0-9_-]+$/.test(p.cursor))throw Error();const decoded=participationCursor.parse(JSON.parse(Buffer.from(p.cursor,'base64url').toString('utf8')));if(decoded.scope!==scope)throw Error();after=decoded;}catch{throw new AppError(422,'VALIDATION_ERROR','Cursor inválido. Recarregue os comprovantes.');}}
  await this.expire(c,pool,i);
  const rows=await c.query<ParticipationRow[]>('SELECT id,issued_at,payment_status,contact_divergence,paid_at,confirmed_at,cancelled_at,cancellation_reason FROM participations WHERE pool_id=?'+(after?' AND (issued_at<? OR (issued_at=? AND id<?))':'')+' ORDER BY issued_at DESC,id DESC LIMIT ?',[id,...after?[after.issuedAt,after.issuedAt,after.id]:[],p.limit+1]);
  const page=rows.slice(0,p.limit),items:PrivateParticipation[]=[];for(const r of page)items.push(await this.privateDetail(c,id,r));const last=page.at(-1);
  return {items,nextCursor:rows.length>p.limit&&last?Buffer.from(JSON.stringify({scope,issuedAt:last.issued_at,id:last.id})).toString('base64url'):null,poolRevision:Number(pool.revision)};
 });}
 async getParticipation(i:Auth,id:string,receiptId:string){return this.authorized(i,false,async(c,owner)=>{const pool=await this.owned(c,owner,id,i),r=await this.participant(c,id,receiptId);await this.expire(c,pool,i);return {data:await this.privateDetail(c,id,r),revision:Number(pool.revision)};});}
 private async write(i:Auth,id:string,receiptId:string,revision:number,action:(c:PoolConnection,owner:string,pool:Row,r:ParticipationRow)=>Promise<void>){return this.authorized(i,true,async(c,owner)=>{
  const pool=await this.owned(c,owner,id,i),r=await this.participant(c,id,receiptId);
  if(await this.expire(c,pool,i))return this.stale(pool);
  if(Number(pool.revision)!==revision)throw this.stale(pool);
  if(pool.conference_status!=='CHECKING')throw new AppError(409,'CONFERENCE_ALREADY_FINALIZED','A conferência está finalizada. Reabra a conferência antes de alterar comprovantes.');
  await action(c,owner,pool,r);
  await c.query('UPDATE pools SET revision=?,updated_at=? WHERE id=?',[revision+1,i.now,id]);
  return {data:await this.privateDetail(c,id,await this.participant(c,id,receiptId)),revision:revision+1};
 });}
 async reviewContact(i:Auth,id:string,receiptId:string,revision:number,body:ContactReviewInput){return this.write(i,id,receiptId,revision,async(c,owner,_pool,r)=>{
  if(r.payment_status!=='PENDING'||!Number(r.contact_divergence))throw new AppError(409,'INVALID_PARTICIPATION_STATE','A conferência de contato exige um comprovante pendente com divergência.');
  const reviewId=randomUUID();await c.query('INSERT INTO contact_reviews(id,pool_id,participation_id,organizer_id,observation,reviewed_at,request_id) VALUES (?,?,?,?,?,?,?)',[reviewId,id,receiptId,owner,body.observation,i.now,i.requestId]);
  await this.poolHistory(c,id,owner,revision+1,'CONTACT_REVIEWED',{receiptId,contactReviewId:reviewId,observation:body.observation},i);
 });}
 async confirmPayment(i:Auth,id:string,receiptId:string,revision:number,body:PaymentInput){return this.write(i,id,receiptId,revision,async(c,owner,_pool,r)=>{
  if(r.payment_status!=='PENDING')throw new AppError(409,'INVALID_PARTICIPATION_STATE','Só é possível confirmar um comprovante pendente.');
  const current=await this.privateDetail(c,id,r);
  if(current.contactDivergence&&!current.contactReview)throw new AppError(409,'CONTACT_REVIEW_REQUIRED','Confira a divergência e registre uma observação antes de confirmar o pagamento.');
  const late=Date.parse(body.paidAt)>Date.parse(current.receipt.poolSnapshot.paymentDeadline);
  if(late&&!body.acceptLatePayment)throw new AppError(409,'LATE_PAYMENT_DECISION_REQUIRED','Decida explicitamente se aceita este pagamento realizado após o prazo.');
  await c.query("UPDATE participations SET payment_status='CONFIRMED',paid_at=?,confirmed_at=?,confirmed_by=?,late_payment_decision=? WHERE pool_id=? AND id=?",[new Date(body.paidAt),i.now,owner,late?'ACCEPT':null,id,receiptId]);
  await this.poolHistory(c,id,owner,revision+1,'PAYMENT_CONFIRMED',{receiptId,paidAt:body.paidAt,totalCents:current.receipt.totalCents,fullAmountReceived:true,latePaymentDecision:late?'ACCEPT':null},i);
 });}
 async cancelParticipation(i:Auth,id:string,receiptId:string,revision:number,body:CancellationInput){return this.write(i,id,receiptId,revision,async(c,owner,_pool,r)=>{
  if(r.payment_status==='CANCELLED')throw new AppError(409,'INVALID_PARTICIPATION_STATE','Este comprovante já foi cancelado.');
  await c.query("UPDATE participations SET payment_status='CANCELLED',cancelled_at=?,cancelled_by=?,cancellation_reason=?,late_payment_decision=CASE WHEN ? THEN 'REJECT' ELSE late_payment_decision END WHERE pool_id=? AND id=?",[i.now,owner,body.reason,!!body.latePaymentRejected,id,receiptId]);
  await c.query('DELETE ar FROM active_game_reservations ar JOIN participation_games g ON g.pool_id=ar.pool_id AND g.id=ar.game_id WHERE g.pool_id=? AND g.participation_id=?',[id,receiptId]);
  await this.poolHistory(c,id,owner,revision+1,'PARTICIPATION_CANCELLED',{receiptId,reason:body.reason,latePaymentRejected:!!body.latePaymentRejected},i);
 });}
}
