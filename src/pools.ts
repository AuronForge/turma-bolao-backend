import {randomUUID,createHash} from 'node:crypto';
import type {Pool,PoolConnection} from 'mariadb';
import {z} from 'zod';
import {MysqlAccessRepository,type SessionInput} from './access.js';
import {date} from './repository.js';
import {AppError} from './errors.js';
import {checkDeadlines,phoneDigits,completePoolConfiguration,type CompletePoolConfiguration,type PoolConfiguration} from './pool-validation.js';

const columns={modality:'modality',contestNumber:'contest_number',drawAt:'draw_at',nickname:'nickname',description:'description',instructions:'instructions',pricePerGameCents:'price_per_game_cents',sharingRule:'sharing_rule',maxGamesPerSubmission:'max_games_per_submission',submissionDeadline:'submission_deadline',paymentDeadline:'payment_deadline',pixKey:'pix_key',pixBeneficiary:'pix_beneficiary',organizerWhatsApp:'organizer_whatsapp_original'} as const;
type Key=keyof typeof columns;
export type Row={id:string;organizer_id:string;public_code:string;entry_status:'DRAFT'|'OPEN'|'CLOSED';conference_status:'CHECKING'|'FINALIZED';revision:bigint;composition_counter:bigint;current_composition_version:bigint|null;current_apportionment_id:string|null;created_at:string;updated_at:string}&Record<string,string|bigint|number|null>;
export type PoolDetail={id:string;publicCode:string;configuration:PoolConfiguration;entryStatus:Row['entry_status'];conferenceStatus:Row['conference_status'];revision:number;latestCompositionVersion:number|null;currentCompositionVersion:number|null;currentApportionmentId:string|null;createdAt:string;updatedAt:string};
type PageInput={limit:number;cursor?:string};
export type Auth=Omit<SessionInput,'action'>;
type PoolSummary=Pick<PoolDetail,'id'|'publicCode'|'entryStatus'|'conferenceStatus'|'revision'|'createdAt'>&{modality:string|null;contestNumber:number|null};
export type PublicPool={publicCode:string;configuration:CompletePoolConfiguration;entryStatus:'OPEN'|'CLOSED';acceptingSubmissions:boolean;notices:{field:string;changedAt:string;message:string}[]};
export interface PoolsRepository {
  openPool(i:Auth,id:string,revision:number):Promise<PoolDetail>;
  closeSubmissions(i:Auth,id:string,revision:number):Promise<PoolDetail>;
  publicPool(code:string,now:Date,requestId:string):Promise<PublicPool>;
  listPools(i:Auth,p:PageInput):Promise<{items:PoolSummary[];nextCursor:string|null}>;
  createPool(i:Auth,c:PoolConfiguration):Promise<PoolDetail>;
  getPool(i:Auth,id:string):Promise<PoolDetail>;
  updatePool(i:Auth,id:string,c:PoolConfiguration,etag:string|undefined):Promise<PoolDetail>;
  history(i:Auth,id:string,p:PageInput):Promise<{items:{id:string;occurredAt:string;actorType:string;actorOrganizerId:string|null;action:string;details:Record<string,unknown>}[];nextCursor:string|null;revision:number}>;
}
const iso=(v:string)=>new Date(date(v)).toISOString();
const missing=()=>new AppError(404,'NOT_FOUND','Bolão não encontrado.');
export function configuration(row:Row):PoolConfiguration{
  const result:Record<string,unknown>={};
  for(const [field,column] of Object.entries(columns)){
    const value=row[column];if(value===null||value===undefined)continue;
    result[field]=['drawAt','submissionDeadline','paymentDeadline'].includes(field)?iso(String(value)):['contestNumber','maxGamesPerSubmission'].includes(field)?Number(value):String(value);
  }
  return result as PoolConfiguration;
}
export function detail(row:Row):PoolDetail{return {id:row.id,publicCode:row.public_code,configuration:configuration(row),entryStatus:row.entry_status,conferenceStatus:row.conference_status,revision:Number(row.revision),latestCompositionVersion:Number(row.composition_counter)||null,currentCompositionVersion:row.current_composition_version===null?null:Number(row.current_composition_version),currentApportionmentId:row.current_apportionment_id,createdAt:iso(row.created_at),updatedAt:iso(row.updated_at)};}
export const poolEtag=(p:PoolDetail)=>'"'+createHash('sha256').update(JSON.stringify(p)).digest('hex')+'"';
const cursorSchema=z.strictObject({scope:z.string(),value:z.string(),id:z.uuid()});
function cursor(input:string|undefined,scope:string,history=false){
  if(input===undefined)return null;
  try{
    if(!/^[A-Za-z0-9_-]+$/.test(input))throw Error();
    const parsed=cursorSchema.parse(JSON.parse(Buffer.from(input,'base64url').toString('utf8')));
    if(parsed.scope!==scope || !(history?/^[1-9][0-9]{0,15}$/.test(parsed.value):/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d{1,6})?$/.test(parsed.value)))throw Error();
    return parsed;
  }catch{throw new AppError(422,'VALIDATION_ERROR','Cursor inválido. Recarregue a listagem.');}
}
const nextCursor=(scope:string,value:string,id:string)=>Buffer.from(JSON.stringify({scope,value,id})).toString('base64url');
export class MysqlPoolsRepository extends MysqlAccessRepository implements PoolsRepository {
  constructor(pool:Pool,protected readonly domainClock:()=>Date=()=>new Date()){super(pool,domainClock);}
  protected async authorized<T>(i:Auth,write:boolean,operation:(c:PoolConnection,owner:string)=>Promise<T|AppError>):Promise<T>{
    const result=await this.transaction(async c=>{
      i.now=this.domainClock();
      const locked=await this.lockSession(c,{...i,action:write?'activity':'read'});
      if(!locked)throw new AppError(401,'AUTHENTICATION_REQUIRED','Entre novamente.');
      i.now=this.domainClock();await this.lockSession(c,{...i,action:'read'});
      const result=await operation(c,locked.account.id);
      await c.query('UPDATE organizer_sessions SET last_activity_at=? WHERE id=?',[new Date(Math.max(i.now.getTime(),date(locked.s.last_activity_at))),locked.s.id]);
      return result;
    });
    // Only an explicitly returned conflict commits a system closure. Thrown failures roll back.
    if(result instanceof AppError)throw result;
    return result as T;
  }
  protected async owned(c:PoolConnection,owner:string,id:string,i:Auth){
    const row=(await c.query<Row[]>('SELECT * FROM pools WHERE id=? AND organizer_id=? FOR UPDATE',[id,owner]))[0];
    if(!row)throw missing();
    // Recheck time/session after any wait for the aggregate lock.
    i.now=this.domainClock();await this.lockSession(c,{...i,action:'read'});
    return row;
  }
  async listPools(i:Auth,p:PageInput){return this.authorized(i,false,async(c,owner)=>{
    const scope=owner+'/pools',after=cursor(p.cursor,scope);
    const rows=await c.query<Row[]>('SELECT * FROM pools WHERE organizer_id=?'+(after?' AND (created_at<? OR (created_at=? AND id<?))':'')+' ORDER BY created_at DESC,id DESC LIMIT ?',[owner,...after?[after.value,after.value,after.id]:[],p.limit+1]);
    const page=rows.slice(0,p.limit),last=page.at(-1);
    for(let n=0;n<page.length;n++){const row=await this.owned(c,owner,page[n].id,i);await this.expire(c,row,i);page[n]=row;}
    return {items:page.map(row=>({id:row.id,publicCode:row.public_code,modality:row.modality===null?null:String(row.modality),contestNumber:row.contest_number===null?null:Number(row.contest_number),entryStatus:row.entry_status,conferenceStatus:row.conference_status,revision:Number(row.revision),createdAt:iso(row.created_at)})),nextCursor:rows.length>p.limit&&last?nextCursor(scope,last.created_at,last.id):null};
  });}
  async createPool(i:Auth,config:PoolConfiguration){return this.authorized(i,true,async(c,owner)=>{
    checkDeadlines(config);
    const id=randomUUID(),entries=this.entries(config);
    await c.query('INSERT INTO pools(id,organizer_id,public_code,created_at,updated_at'+entries.map(([k])=>','+k).join('')+') VALUES (?,?,?,?,?'+entries.map(()=>',?').join('')+')',[id,owner,randomUUID(),i.now,i.now,...entries.map(([,v])=>v)]);
    await this.poolHistory(c,id,owner,1,'POOL_CREATED',{fields:Object.keys(config)},i);
    return detail(await this.owned(c,owner,id,i));
  });}
  async getPool(i:Auth,id:string){return this.authorized(i,false,async(c,owner)=>{const row=await this.owned(c,owner,id,i);await this.expire(c,row,i);return detail(row);});}
  async updatePool(i:Auth,id:string,patch:PoolConfiguration,tag:string|undefined){return this.authorized(i,true,async(c,owner)=>{
    const row=await this.owned(c,owner,id,i);
    if(await this.expire(c,row,i))return this.stale(row,412);
    const before=detail(row);
    if(tag===undefined)throw new AppError(428,'PRECONDITION_REQUIRED','Recarregue o bolão antes de salvar.');
    if(tag!==poolEtag(before))throw this.stale(row,412);
    if(row.entry_status!=='DRAFT'){
      const fixed=['modality','contestNumber','nickname','pricePerGameCents','sharingRule','maxGamesPerSubmission','pixKey','pixBeneficiary','paymentDeadline'];
      if(Object.keys(patch).some(k=>fixed.includes(k)))throw new AppError(409,'IMMUTABLE_CONFIGURATION','Esta configuração fica fixa após a abertura.');
      if(patch.submissionDeadline!==undefined && (row.entry_status!=='OPEN'||i.now.getTime()>=date(String(row.submission_deadline))||Date.parse(patch.submissionDeadline)<=date(String(row.submission_deadline))))throw new AppError(409,'POOL_NOT_OPEN','O prazo só pode ser prorrogado enquanto os envios estiverem abertos e antes do vencimento.');
    }
    const merged={...before.configuration,...patch};checkDeadlines(merged);
    const changed=Object.keys(patch).filter(k=>patch[k as Key]!==before.configuration[k as Key]) as Key[];
    if(!changed.length)return before;
    const actual=Object.fromEntries(changed.map(k=>[k,patch[k]])) as PoolConfiguration,entries=this.entries(actual),revision=Number(row.revision)+1;
    await c.query('UPDATE pools SET '+entries.map(([k])=>k+'=?').join(',')+',revision=?,updated_at=? WHERE id=?',[...entries.map(([,v])=>v),revision,i.now,id]);
    const changes=Object.fromEntries(changed.map(k=>[k,{before:before.configuration[k]??null,after:patch[k]}]));
    const event=await this.poolHistory(c,id,owner,revision,'POOL_CONFIGURATION_UPDATED',{changes},i);
    if(row.entry_status!=='DRAFT')for(const k of changed.filter(k=>['drawAt','submissionDeadline','organizerWhatsApp'].includes(k))){
      const messages={drawAt:'A data e hora do sorteio foram atualizadas.',submissionDeadline:'O prazo de envio foi prorrogado.',organizerWhatsApp:'O WhatsApp do organizador foi atualizado.'};
      await c.query('INSERT INTO pool_notices(id,pool_id,history_event_id,field,changed_at,public_message) VALUES (?,?,?,?,?,?)',[randomUUID(),id,event,k,i.now,messages[k as keyof typeof messages]]);
    }
    return detail(await this.owned(c,owner,id,i));
  });}
  async history(i:Auth,id:string,p:PageInput){return this.authorized(i,false,async(c,owner)=>{
    const pool=await this.owned(c,owner,id,i),scope=owner+'/'+id+'/history',after=cursor(p.cursor,scope,true);
    await this.expire(c,pool,i);
    const rows=await c.query<{id:string;revision:bigint;occurred_at:string;actor_type:string;actor_organizer_id:string|null;action:string;details:Record<string,unknown>|string}[]>('SELECT id,revision,occurred_at,actor_type,actor_organizer_id,action,details FROM pool_history WHERE pool_id=?'+(after?' AND revision<?':'')+' ORDER BY revision DESC LIMIT ?',[id,...after?[after.value]:[],p.limit+1]);
    const page=rows.slice(0,p.limit),last=page.at(-1);
    return {items:page.map(r=>({id:r.id,occurredAt:iso(r.occurred_at),actorType:r.actor_type,actorOrganizerId:r.actor_organizer_id,action:r.action,details:typeof r.details==='string'?JSON.parse(r.details) as Record<string,unknown>:r.details})),nextCursor:rows.length>p.limit&&last?nextCursor(scope,String(last.revision),last.id):null,revision:Number(pool.revision)};
  });}
  protected stale(row:Row,status=409){return new AppError(status,'STALE_VERSION','Este bolão foi alterado. Recarregue e revise seus dados.',undefined,undefined,Number(row.revision));}
  protected async expire(c:PoolConnection,row:Row,i:Pick<Auth,'now'|'requestId'>){
    if(row.entry_status!=='OPEN'||i.now.getTime()<date(String(row.submission_deadline)))return false;
    const effective=new Date(date(String(row.submission_deadline))),revision=Number(row.revision)+1;
    await c.query("UPDATE pools SET entry_status='CLOSED',submissions_closed_at=?,closure_recorded_at=?,revision=?,updated_at=? WHERE id=?",[effective,i.now,revision,i.now,row.id]);
    await c.query("INSERT INTO pool_history(id,pool_id,revision,occurred_at,request_id,actor_type,actor_organizer_id,action,details) VALUES (?,?,?,?,?,'SYSTEM',NULL,'SUBMISSIONS_EXPIRED',?)",[randomUUID(),row.id,revision,effective,i.requestId,JSON.stringify({effectiveAt:effective.toISOString(),recordedAt:i.now.toISOString()})]);
    row.entry_status='CLOSED';row.revision=BigInt(revision);row.updated_at=i.now.toISOString().slice(0,-1).replace('T',' ');
    return true;
  }
  async openPool(i:Auth,id:string,revision:number){return this.authorized(i,true,async(c,owner)=>{
    const row=await this.owned(c,owner,id,i);
    if(await this.expire(c,row,i))return this.stale(row);
    if(Number(row.revision)!==revision)throw this.stale(row);
    if(row.entry_status!=='DRAFT')throw new AppError(409,'POOL_NOT_DRAFT','Este bolão já foi aberto. Os envios não podem ser reabertos.');
    const config=completePoolConfiguration.parse(configuration(row));checkDeadlines(config);
    const next=revision+1;
    await c.query("UPDATE pools SET entry_status='OPEN',opened_at=?,revision=?,updated_at=? WHERE id=?",[i.now,next,i.now,id]);
    await this.poolHistory(c,id,owner,next,'POOL_OPENED',{},i);
    const opened=await this.owned(c,owner,id,i);await this.expire(c,opened,i);
    return detail(opened);
  });}
  async closeSubmissions(i:Auth,id:string,revision:number){return this.authorized(i,true,async(c,owner)=>{
    const row=await this.owned(c,owner,id,i);
    if(await this.expire(c,row,i))return this.stale(row);
    if(Number(row.revision)!==revision)throw this.stale(row);
    if(row.entry_status!=='OPEN')throw new AppError(409,'POOL_NOT_OPEN','Só é possível encerrar um bolão com envios abertos. O encerramento é definitivo.');
    const next=revision+1;
    await c.query("UPDATE pools SET entry_status='CLOSED',submissions_closed_at=?,closure_recorded_at=?,revision=?,updated_at=? WHERE id=?",[i.now,i.now,next,i.now,id]);
    await this.poolHistory(c,id,owner,next,'SUBMISSIONS_CLOSED',{effectiveAt:i.now.toISOString(),recordedAt:i.now.toISOString()},i);
    return detail(await this.owned(c,owner,id,i));
  });}
  async publicPool(code:string,now:Date,requestId:string):Promise<PublicPool>{return this.transaction(async c=>{
    const row=(await c.query<Row[]>("SELECT * FROM pools WHERE public_code=? AND entry_status<>'DRAFT' FOR UPDATE",[code]))[0];
    if(!row)throw missing();
    now=this.domainClock();await this.expire(c,row,{now,requestId});
    const notices=await c.query<{field:string;changed_at:string;public_message:string}[]>('SELECT field,changed_at,public_message FROM pool_notices WHERE pool_id=? ORDER BY changed_at,id',[row.id]);
    return {publicCode:row.public_code,configuration:completePoolConfiguration.parse(configuration(row)),entryStatus:row.entry_status as 'OPEN'|'CLOSED',acceptingSubmissions:row.entry_status==='OPEN',notices:notices.map(n=>({field:n.field,changedAt:iso(n.changed_at),message:n.public_message}))};
  });}
  private entries(config:PoolConfiguration){
    const entries:[string,unknown][]=Object.entries(config).map(([field,value])=>[columns[field as Key],['drawAt','submissionDeadline','paymentDeadline'].includes(field)?new Date(String(value)):value]);
    if(config.organizerWhatsApp!==undefined)entries.push(['organizer_whatsapp_digits',phoneDigits(config.organizerWhatsApp)]);
    return entries;
  }
  protected async poolHistory(c:PoolConnection,id:string,owner:string,revision:number,action:string,details:Record<string,unknown>,i:Auth){
    const event=randomUUID();await c.query("INSERT INTO pool_history(id,pool_id,revision,occurred_at,request_id,actor_type,actor_organizer_id,action,details) VALUES (?,?,?,?,?,'ORGANIZER',?,?,?)",[event,id,revision,i.now,i.requestId,owner,action,JSON.stringify(details)]);return event;
  }
}
