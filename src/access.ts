import {randomUUID} from 'node:crypto';
import type {PoolConnection} from 'mariadb';
import {MysqlActivationRepository,date} from './repository.js';
import {AppError,invalidLink} from './errors.js';

export type Credential={id:string;password_hash:string;credentials_version:bigint;status:string};
type Identity={id:string;name:string;email_normalized:string;credentials_version:bigint;status:string};
type Session={id:string;csrf_token:string;credentials_version:bigint;expires_at:string;last_activity_at:string;revoked_at:string|null};
export type SessionView={organizer:{id:string;name:string;email:string};expiresAt:string;idleExpiresAt:string;csrfToken:string};
type Moment={now:Date;requestId:string};
export type LoginInput=Moment&{email:string;addressKey:Buffer;snapshot:Credential|null;verified:boolean;tokenDigest:Buffer;csrfToken:string};
export type SessionInput=Moment&{digest:Buffer|null;action:'read'|'activity'|'logout';csrf?:string};
export interface AccessRepository {
  credentials(email:string):Promise<Credential|null>;
  login(input:LoginInput):Promise<SessionView>;
  session(input:SessionInput):Promise<SessionView|null>;
  reset(digest:Buffer,passwordHash:string,now:Date,requestId:string):Promise<void>;
}
const authentication=()=>new AppError(401,'AUTHENTICATION_FAILED','E-mail ou senha inválidos. Confira os dados e a ativação da conta.');
const required=()=>new AppError(401,'AUTHENTICATION_REQUIRED','Sua sessão expirou ou foi encerrada. Entre novamente.');
export class MysqlAccessRepository extends MysqlActivationRepository implements AccessRepository {
  async credentials(email:string){return (await this.pool.query<Credential[]>('SELECT id,password_hash,credentials_version,status FROM organizer_accounts WHERE email_normalized=?',[email]))[0]??null;}
  async login(i:LoginInput):Promise<SessionView>{
    const result=await this.transaction(async c=>{
      await c.query("INSERT INTO auth_rate_subjects(id,purpose,address_key,updated_at) VALUES (?,'LOGIN',?,?) ON DUPLICATE KEY UPDATE id=id",[randomUUID(),i.addressKey,i.now]);
      const [subject]=await c.query<{id:string;blocked_until:string|null}[]>("SELECT id,blocked_until FROM auth_rate_subjects WHERE purpose='LOGIN' AND address_key=? FOR UPDATE",[i.addressKey]);
      i.now=this.repositoryClock();
      if(subject.blocked_until && i.now.getTime()<date(subject.blocked_until))return {error:new AppError(429,'RATE_LIMITED','Aguarde antes de tentar novamente.',undefined,Math.ceil((date(subject.blocked_until)-i.now.getTime())/1000))};
      if(subject.blocked_until){
        await c.query('DELETE FROM auth_rate_events WHERE subject_id=?',[subject.id]);
        await c.query('UPDATE auth_rate_subjects SET blocked_until=NULL,reset_window_at=?,updated_at=? WHERE id=?',[i.now,i.now,subject.id]);
      }
      const account=(await c.query<(Credential&Identity)[]>('SELECT id,name,email_normalized,status,password_hash,credentials_version FROM organizer_accounts WHERE email_normalized=? FOR UPDATE',[i.email]))[0];
      i.now=this.repositoryClock();
      if(!i.verified || !i.snapshot || !account || account.status!=='ACTIVE' || account.password_hash!==i.snapshot.password_hash || BigInt(account.credentials_version)!==BigInt(i.snapshot.credentials_version)){
        const cutoff=new Date(i.now.getTime()-900000);
        await c.query('DELETE FROM auth_rate_events WHERE subject_id=? AND occurred_at<=?',[subject.id,cutoff]);
        await c.query("INSERT INTO auth_rate_events(subject_id,occurred_at,kind) VALUES (?,?,'LOGIN_FAILURE')",[subject.id,i.now]);
        const [count]=await c.query<{total:bigint}[]>('SELECT COUNT(*) total FROM auth_rate_events WHERE subject_id=?',[subject.id]);
        const blocked=Number(count.total)>=5;
        if(blocked)await c.query('UPDATE auth_rate_subjects SET blocked_until=?,updated_at=? WHERE id=?',[new Date(i.now.getTime()+900000),i.now,subject.id]);
        await this.audit(c,account?.id??null,'LOGIN_FAILED',i.now,i.requestId);
        return {error:blocked?new AppError(429,'RATE_LIMITED','Aguarde antes de tentar novamente.',undefined,900):authentication()};
      }
      await c.query('DELETE FROM auth_rate_events WHERE subject_id=?',[subject.id]);
      await c.query('UPDATE auth_rate_subjects SET blocked_until=NULL,reset_window_at=?,updated_at=? WHERE id=?',[i.now,i.now,subject.id]);
      const expires=new Date(i.now.getTime()+3600000),id=randomUUID();
      await c.query('INSERT INTO organizer_sessions(id,organizer_id,token_digest,csrf_token,credentials_version,created_at,last_activity_at,expires_at) VALUES (?,?,?,?,?,?,?,?)',[id,account.id,i.tokenDigest,i.csrfToken,account.credentials_version,i.now,i.now,expires]);
      await this.audit(c,account.id,'LOGIN_SUCCEEDED',i.now,i.requestId);
      return {view:{organizer:{id:account.id,name:account.name,email:account.email_normalized},expiresAt:expires.toISOString(),idleExpiresAt:new Date(i.now.getTime()+1800000).toISOString(),csrfToken:i.csrfToken}};
    });
    if(result.error)throw result.error;
    return result.view;
  }
  protected async lockSession(c:PoolConnection,i:SessionInput){
      const candidate=i.digest?(await c.query<{organizer_id:string}[]>('SELECT organizer_id FROM organizer_sessions WHERE token_digest=?',[i.digest]))[0]:null;
      let account:Identity|undefined,s:Session|undefined;
      if(candidate){
        account=(await c.query<Identity[]>('SELECT id,name,email_normalized,status,credentials_version FROM organizer_accounts WHERE id=? FOR UPDATE',[candidate.organizer_id]))[0];
        s=(await c.query<Session[]>('SELECT id,csrf_token,credentials_version,expires_at,last_activity_at,revoked_at FROM organizer_sessions WHERE token_digest=? FOR UPDATE',[i.digest]))[0];
      }
      i.now=this.repositoryClock();
      if(!account || !s || account.status!=='ACTIVE' || s.revoked_at!==null || BigInt(s.credentials_version)!==BigInt(account.credentials_version) || i.now.getTime()>=date(s.expires_at) || i.now.getTime()>=date(s.last_activity_at)+1800000){
        if(i.action==='logout')return null;
        throw required();
      }
      if(i.action!=='read' && i.csrf!==s.csrf_token)throw new AppError(403,'CSRF_REJECTED','Atualize a página e tente novamente.');
      return {account,s};
  }
  async session(i:SessionInput):Promise<SessionView|null>{
    return this.transaction(async c=>{
      const locked=await this.lockSession(c,i);
      if(!locked)return null;
      const {account,s}=locked;
      if(i.action==='logout'){
        await c.query('UPDATE organizer_sessions SET revoked_at=? WHERE id=?',[i.now,s.id]);
        await this.audit(c,account.id,'LOGOUT',i.now,i.requestId);
        return null;
      }
      let activity=date(s.last_activity_at);
      if(i.action==='activity'){
        activity=Math.max(activity,i.now.getTime());
        await c.query('UPDATE organizer_sessions SET last_activity_at=? WHERE id=?',[new Date(activity),s.id]);
      }
      return {organizer:{id:account.id,name:account.name,email:account.email_normalized},expiresAt:new Date(date(s.expires_at)).toISOString(),idleExpiresAt:new Date(activity+1800000).toISOString(),csrfToken:s.csrf_token};
    });
  }
  async reset(digest:Buffer,passwordHash:string,now:Date,requestId:string){
    await this.transaction(async c=>{
      const candidate=(await c.query<{organizer_id:string}[]>("SELECT organizer_id FROM account_action_links WHERE token_digest=? AND purpose='PASSWORD_RESET'",[digest]))[0];
      if(!candidate)throw invalidLink();
      const [account]=await c.query<{id:string;status:string;reset_generation:bigint}[]>('SELECT id,status,reset_generation FROM organizer_accounts WHERE id=? FOR UPDATE',[candidate.organizer_id]);
      const [link]=await c.query<{id:string;generation:bigint;expires_at:string;consumed_at:string|null}[]>("SELECT id,generation,expires_at,consumed_at FROM account_action_links WHERE token_digest=? AND purpose='PASSWORD_RESET' FOR UPDATE",[digest]);
      now=this.repositoryClock();
      if(!link || account.status!=='ACTIVE' || link.consumed_at!==null || BigInt(link.generation)!==BigInt(account.reset_generation) || now.getTime()>=date(link.expires_at))throw invalidLink();
      await c.query('UPDATE organizer_accounts SET password_hash=?,credentials_version=credentials_version+1,updated_at=? WHERE id=?',[passwordHash,now,account.id]);
      await c.query('UPDATE account_action_links SET consumed_at=? WHERE id=?',[now,link.id]);
      await c.query('UPDATE organizer_sessions SET revoked_at=? WHERE organizer_id=? AND revoked_at IS NULL',[now,account.id]);
      await this.audit(c,account.id,'PASSWORD_RESET',now,requestId);
    });
  }
}
