import nodemailer from 'nodemailer';
import type { Config } from './config.js';
import type { Mailer,PendingMail,ActivationRepository } from './ports.js';
export function smtpMailer(c:Config):Mailer{
  const transport=nodemailer.createTransport({
    host:c.SMTP_HOST,port:c.SMTP_PORT,secure:c.SMTP_SECURE==='true',
    requireTLS:c.APP_ENV==='production',
    ...(c.APP_ENV==='production'?{auth:{user:c.SMTP_USER!,pass:c.SMTP_PASSWORD!}}:{}),
    connectionTimeout:3000,greetingTimeout:3000,socketTimeout:5000,logger:false,debug:false
  });
  return {async send(email,token,purpose){
    const reset=purpose==='PASSWORD_RESET';
    const link=new URL(reset?'/redefinir':'/ativar',c.APP_ORIGIN);link.hash=new URLSearchParams({token}).toString();
    await transport.sendMail({from:c.SMTP_FROM,to:email,subject:reset?'Recupere seu acesso ao TurmaBolão':'Ative sua conta no TurmaBolão',text:reset?'Defina uma nova senha.\n\n'+link.href+'\n\nEste link vale por 30 minutos e só pode ser usado uma vez. Se não solicitou, ignore esta mensagem.':'Confirme seu e-mail para organizar seus bolões.\n\n'+link.href+'\n\nEste link vale por 24 horas e só pode ser usado uma vez. Se não solicitou o cadastro, ignore esta mensagem.'});
  }};
}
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
