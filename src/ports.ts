export type ActivationInput={email:string;name?:string;passwordHash?:string;requestId:string;now:Date;addressKey:Buffer};
export type PendingMail={attemptId:string;email:string;token:string};
export interface ActivationRepository {
  request(input:ActivationInput):Promise<PendingMail|null>;
  activate(digest:Buffer,now:Date,requestId:string):Promise<void>;
  delivery(attemptId:string,state:'ACCEPTED_BY_PROVIDER'|'FAILED',now:Date):Promise<void>;
  ready():Promise<void>;
  close():Promise<void>;
}
export interface Mailer { send(email:string,token:string):Promise<void>; }
