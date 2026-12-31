import nodemailer from 'nodemailer';
import type { Config } from './config.js';
import {brevoSender} from './config.js';
import type { Mailer,PendingMail,ActivationRepository } from './ports.js';
function message(c:Config,token:string,purpose?:'PASSWORD_RESET'){
  const reset=purpose==='PASSWORD_RESET';
  const link=new URL(reset?'/redefinir':'/ativar',c.APP_ORIGIN);link.hash=new URLSearchParams({token}).toString();
  return {subject:reset?'Recupere seu acesso ao TurmaBolão':'Ative sua conta no TurmaBolão',text:reset?'Defina uma nova senha.\n\n'+link.href+'\n\nEste link vale por 30 minutos e só pode ser usado uma vez. Se não solicitou, ignore esta mensagem.':'Confirme seu e-mail para organizar seus bolões.\n\n'+link.href+'\n\nEste link vale por 24 horas e só pode ser usado uma vez. Se não solicitou o cadastro, ignore esta mensagem.',link:link.href};
}
export function smtpMailer(c:Config):Mailer{
  const transport=nodemailer.createTransport({
    host:c.SMTP_HOST,port:c.SMTP_PORT,secure:c.SMTP_SECURE==='true',
    requireTLS:c.APP_ENV==='production',
    ...(c.APP_ENV==='production'?{auth:{user:c.SMTP_USER!,pass:c.SMTP_PASSWORD!}}:{}),
    connectionTimeout:3000,greetingTimeout:3000,socketTimeout:5000,logger:false,debug:false
  });
  return {async send(email,token,purpose){
    const {subject,text}=message(c,token,purpose);
    await transport.sendMail({from:c.SMTP_FROM,to:email,subject,text});
  }};
}
export function brevoApiMailer(c:Config,request:typeof fetch=fetch):Mailer{
  if(c.APP_ENV!=='production'||c.MAIL_PROVIDER!=='brevo-api'||!c.BREVO_API_KEY)throw new Error('Brevo requires production configuration.');
  const sender=brevoSender(c.SMTP_FROM);
  const escape=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
  return {async send(email,token,purpose){
    const {subject,text,link}=message(c,token,purpose),safeLink=escape(link);
    const htmlContent='<html><body><p>'+escape(text).replace(safeLink,`<a href="${safeLink}">${safeLink}</a>`).replace(/\n/g,'<br>')+'</p></body></html>';
    try {
      const response=await request('https://api.brevo.com/v3/smtp/email',{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
        headers:{'api-key':c.BREVO_API_KEY!,accept:'application/json','content-type':'application/json'},
        body:JSON.stringify({sender,to:[{email}],subject,textContent:text,htmlContent})
      });
      // Only immediate provider acceptance counts; never log the response or retry
      // an ambiguous send automatically (it may already have reached the provider).
      if(response.status!==201){await response.body?.cancel();throw new Error('Rejected');}
      const accepted:unknown=await response.json();
      if(typeof accepted!=='object'||accepted===null||!('messageId' in accepted)||typeof accepted.messageId!=='string'||!accepted.messageId.trim())throw new Error('Missing acceptance');
    }catch{throw new Error('BREVO_DELIVERY_FAILED');}
  }};
}
export function createMailer(c:Config):Mailer{return c.MAIL_PROVIDER==='brevo-api'?brevoApiMailer(c):smtpMailer(c);}
export class MailDispatcher{
  private pending=new Set<Promise<void>>();
  constructor(private repository:ActivationRepository,private mailer:Mailer,private clock:()=>Date,private failed:()=>void){}
  dispatch(mail:PendingMail){
    const task=this.deliver(mail).finally(()=>this.pending.delete(task));
    this.pending.add(task);
  }
  private async deliver(mail:PendingMail){
    try {
      try {await this.mailer.send(mail.email,mail.token,mail.purpose);}
      catch {await this.repository.delivery(mail.attemptId,'FAILED',this.clock());this.failed();return;}
      await this.repository.delivery(mail.attemptId,'ACCEPTED_BY_PROVIDER',this.clock());
    }catch{this.failed();}
  }
  async drain(){await Promise.all(this.pending);}
}
