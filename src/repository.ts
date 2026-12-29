import { randomBytes,randomUUID,createHash } from 'node:crypto';
import type { Pool,PoolConnection } from 'mariadb';
import type { ActivationInput,ActivationRepository,PendingMail } from './ports.js';
import { AppError,invalidLink } from './errors.js';
type Subject={id:string;last_accepted_at:string|null};
type Account={id:string;status:string;activation_generation:bigint;reset_generation?:bigint};
type Link={id:string;organizer_id:string;generation:bigint;expires_at:string;consumed_at:string|null};
export const date=(s:string)=>new Date(s.replace(' ','T')+'Z').getTime();
export const digestToken=(s:string)=>createHash('sha256').update(s).digest();
export class MysqlActivationRepository implements ActivationRepository {
  constructor(protected pool:Pool,protected readonly repositoryClock:()=>Date=()=>new Date()){}
  protected async transaction<T>(fn:(c:PoolConnection)=>Promise<T>):Promise<T>{
    const c=await this.pool.getConnection();
    try {
      // Authorization can read before waiting for the aggregate lock. A transaction-wide
      // snapshot would then hide commits that preceded that lock. Writes still serialize
      // on the subject/account/session/pool rows; this setting applies only to this unit.
      await c.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await c.beginTransaction(); const result=await fn(c); await c.commit(); return result;
    }
    catch(error){ await c.rollback();throw error; }
    finally { c.release(); }
  }
  async request(input:ActivationInput):Promise<PendingMail|null>{
    const reset=input.purpose==='PASSWORD_RESET',purpose=reset?'PASSWORD_RESET_REQUEST':'ACTIVATION_REQUEST';
    return this.transaction(async c=>{
      await c.query("INSERT INTO auth_rate_subjects(id,purpose,address_key,updated_at) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE id=id",[randomUUID(),purpose,input.addressKey,input.now]);
      const [subject]=await c.query<Subject[]>("SELECT id,last_accepted_at FROM auth_rate_subjects WHERE purpose=? AND address_key=? FOR UPDATE",[purpose,input.addressKey]);
      input.now=this.repositoryClock();
      const cutoff=new Date(input.now.getTime()-3600000);
      const events=await c.query<{occurred_at:string}[]>("SELECT occurred_at FROM auth_rate_events WHERE subject_id=? AND occurred_at>? ORDER BY occurred_at",[subject.id,cutoff]);
      const waitInterval=subject.last_accepted_at===null?0:60000-(input.now.getTime()-date(subject.last_accepted_at));
      const waitWindow=events.length<5?0:date(events[0].occurred_at)+3600000-input.now.getTime();
      const wait=Math.max(waitInterval,waitWindow);
      if(wait>0)throw new AppError(429,'RATE_LIMITED','Aguarde antes de solicitar outro e-mail.',undefined,Math.ceil(wait/1000));
      await c.query("DELETE FROM auth_rate_events WHERE subject_id=? AND occurred_at<=?",[subject.id,cutoff]);
      await c.query("INSERT INTO auth_rate_events(subject_id,occurred_at,kind) VALUES (?,?,'EMAIL_REQUEST_ACCEPTED')",[subject.id,input.now]);
      await c.query("UPDATE auth_rate_subjects SET last_accepted_at=?,updated_at=? WHERE id=?",[input.now,input.now,subject.id]);
      let account=(await c.query<Account[]>("SELECT id,status,activation_generation,reset_generation FROM organizer_accounts WHERE email_normalized=? FOR UPDATE",[input.email]))[0];
      input.now=this.repositoryClock();
      if(!account && input.name!==undefined && input.passwordHash!==undefined){
        const id=randomUUID();
        await c.query("INSERT INTO organizer_accounts(id,name,email_display,email_normalized,password_hash,created_at,updated_at) VALUES (?,?,?,?,?,?,?)",[id,input.name,input.email,input.email,input.passwordHash,input.now,input.now]);
        account={id,status:'PENDING_ACTIVATION',activation_generation:0n};
        await this.audit(c,id,'ACCOUNT_CREATED',input.now,input.requestId);
      }
      await this.audit(c,account?.id??null,reset?'PASSWORD_RESET_REQUESTED':'ACTIVATION_REQUESTED',input.now,input.requestId);
      if(!account || account.status!==(reset?'ACTIVE':'PENDING_ACTIVATION'))return null;
      const token=randomBytes(32).toString('base64url'),generation=BigInt(reset?account.reset_generation!:account.activation_generation)+1n;
      const linkId=randomUUID(),attemptId=randomUUID();
      await c.query("UPDATE organizer_accounts SET "+(reset?"reset_generation":"activation_generation")+"=?,updated_at=? WHERE id=?",[generation,input.now,account.id]);
      await c.query("INSERT INTO account_action_links(id,organizer_id,purpose,generation,token_digest,issued_at,expires_at) VALUES (?,?,?,?,?,?,?)",[linkId,account.id,reset?'PASSWORD_RESET':'ACTIVATION',generation,digestToken(token),input.now,new Date(input.now.getTime()+(reset?1800000:86400000))]);
      await c.query("INSERT INTO email_delivery_attempts(id,action_link_id,state,attempted_at) VALUES (?,?,'ATTEMPTING',?)",[attemptId,linkId,input.now]);
      await this.audit(c,account.id,reset?'PASSWORD_RESET_LINK_ISSUED':'ACTIVATION_LINK_ISSUED',input.now,input.requestId);
      return {attemptId,email:input.email,token,...reset?{purpose:'PASSWORD_RESET' as const}:{}};
    });
  }
  async activate(digest:Buffer,now:Date,requestId:string):Promise<void>{
    await this.transaction(async c=>{
      const candidate=(await c.query<{organizer_id:string}[]>("SELECT organizer_id FROM account_action_links WHERE token_digest=? AND purpose='ACTIVATION'",[digest]))[0];
      if(!candidate)throw invalidLink();
      const account=(await c.query<Account[]>("SELECT id,status,activation_generation FROM organizer_accounts WHERE id=? FOR UPDATE",[candidate.organizer_id]))[0];
      const link=(await c.query<Link[]>("SELECT id,organizer_id,generation,expires_at,consumed_at FROM account_action_links WHERE token_digest=? AND purpose='ACTIVATION' FOR UPDATE",[digest]))[0];
      now=this.repositoryClock();
      if(!link || account.status!=='PENDING_ACTIVATION' || link.consumed_at!==null || BigInt(link.generation)!==BigInt(account.activation_generation) || now.getTime()>=date(link.expires_at))throw invalidLink();
      await c.query("UPDATE organizer_accounts SET status='ACTIVE',activated_at=?,updated_at=? WHERE id=?",[now,now,account.id]);
      await c.query("UPDATE account_action_links SET consumed_at=? WHERE id=?",[now,link.id]);
      await this.audit(c,account.id,'ACCOUNT_ACTIVATED',now,requestId);
    });
  }
  async delivery(id:string,state:'ACCEPTED_BY_PROVIDER'|'FAILED',now:Date){
    await this.pool.query("UPDATE email_delivery_attempts SET state=?,finished_at=?,failure_code=? WHERE id=?",[state,now,state==='FAILED'?'DELIVERY_FAILED':null,id]);
  }
  protected async audit(c:PoolConnection,organizerId:string|null,action:string,now:Date,requestId:string){
    await c.query("INSERT INTO auth_audit_events(id,organizer_id,action,occurred_at,request_id,metadata) VALUES (?,?,?,?,?,'{}')",[randomUUID(),organizerId,action,now,requestId]);
  }
  async ready(){await this.pool.query("SELECT id FROM organizer_accounts LIMIT 0");}
  async close(){await this.pool.end();}
}
