import {randomBytes,createHmac} from 'node:crypto';
import type {FastifyInstance} from 'fastify';
import type {Config} from './config.js';
import type {AccessRepository} from './access.js';
import type {ActivationRepository} from './ports.js';
import type {MailDispatcher} from './mail.js';
import {digestToken} from './repository.js';
import {emailRequest,login,passwordReset} from './validation.js';
import {AppError} from './errors.js';

type Deps={config:Config;repository:ActivationRepository;access:AccessRepository;dispatcher:MailDispatcher;clock:()=>Date;hash:(s:string)=>Promise<string>;verify:(hash:string,password:string)=>Promise<boolean>;delay:(ms:number)=>Promise<void>;acceptedMessage:string};
export const sessionCookie=(token:string)=>'__Host-tb_session='+token+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='+(token?'3600':'0');
export function cookieDigest(cookie:string|undefined){
  const values=(cookie??'').split(';').map(v=>v.trim()).filter(v=>v.startsWith('__Host-tb_session='));
  const token=values.length===1?values[0].slice('__Host-tb_session='.length):'';
  return /^[A-Za-z0-9_-]{43}$/.test(token)?digestToken(token):null;
}
export async function accessRoutes(app:FastifyInstance,d:Deps){
  const dummy=await d.hash(randomBytes(32).toString('base64url'));
  const limits={config:{rateLimit:{max:30,timeWindow:60000}}};
  app.post('/api/v1/auth/session',limits,async(req,reply)=>{
    const parsed=login.parse(req.body),started=performance.now();
    const snapshot=await d.access.credentials(parsed.email);
    const verified=await d.verify(snapshot?.password_hash??dummy,parsed.password);
    const token=randomBytes(32).toString('base64url'),csrfToken=randomBytes(32).toString('base64url');
    try{
      const view=await d.access.login({email:parsed.email,snapshot,verified,tokenDigest:digestToken(token),csrfToken,now:d.clock(),requestId:req.id,addressKey:createHmac('sha256',Buffer.from(d.config.ADDRESS_KEY_SECRET,'hex')).update(parsed.email).digest()});
      await d.delay(Math.max(0,200-(performance.now()-started)));
      return reply.header('set-cookie',sessionCookie(token)).send({...view,requestId:req.id});
    }catch(error){await d.delay(Math.max(0,200-(performance.now()-started)));throw error;}
  });
  for(const action of ['read','activity','logout'] as const){
    app.route({method:action==='read'?'GET':action==='logout'?'DELETE':'POST',url:'/api/v1/auth/session'+(action==='activity'?'/activity':''),...limits,handler:async(req,reply)=>{
      try{
        if(action==='logout'&&(typeof req.headers['x-csrf-token']!=='string'||req.headers['x-csrf-token'].length===0))throw new AppError(403,'CSRF_REJECTED','Atualize a página e tente novamente.');
        const view=await d.access.session({digest:cookieDigest(req.headers.cookie),action,csrf:typeof req.headers['x-csrf-token']==='string'?req.headers['x-csrf-token']:undefined,now:d.clock(),requestId:req.id});
        if(action==='logout')return reply.header('set-cookie',sessionCookie('')).code(204).send();
        return {...view,requestId:req.id};
      }catch(error){if((error as {status?:number}).status===401)reply.header('set-cookie',sessionCookie(''));throw error;}
    }});
  }
  app.post('/api/v1/auth/password-reset-requests',limits,async(req,reply)=>{
    const started=performance.now(),{email}=emailRequest.parse(req.body);
    const mail=await d.repository.request({purpose:'PASSWORD_RESET',email,now:d.clock(),requestId:req.id,addressKey:createHmac('sha256',Buffer.from(d.config.ADDRESS_KEY_SECRET,'hex')).update(email).digest()});
    await d.delay(Math.max(0,200-(performance.now()-started)));
    reply.code(202).send({message:d.acceptedMessage,requestId:req.id});
    if(mail)d.dispatcher.dispatch(mail);
  });
  app.post('/api/v1/auth/password-resets',limits,async(req,reply)=>{
    const input=passwordReset.parse(req.body);
    await d.access.reset(digestToken(input.token),await d.hash(input.password),d.clock(),req.id);
    return reply.header('set-cookie',sessionCookie('')).code(204).send();
  });
}
