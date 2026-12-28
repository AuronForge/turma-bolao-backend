export type ActivationInput={email:string;name?:string;passwordHash?:string;requestId:string;now:Date;addressKey:Buffer;purpose?:'PASSWORD_RESET'};
export type PendingMail={attemptId:string;email:string;token:string;purpose?:'PASSWORD_RESET'};
export interface ActivationRepository {
  request(input:ActivationInput):Promise<PendingMail|null>;
  activate(digest:Buffer,now:Date,requestId:string):Promise<void>;
  delivery(attemptId:string,state:'ACCEPTED_BY_PROVIDER'|'FAILED',now:Date):Promise<void>;
  ready():Promise<void>;
  close():Promise<void>;
}
export interface Mailer { send(email:string,token:string,purpose?:'PASSWORD_RESET'):Promise<void>; }
