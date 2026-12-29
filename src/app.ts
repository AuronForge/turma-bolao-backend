import {apportionmentRoutes} from './apportionments-http.js';
import type {ApportionmentsRepository} from './apportionments.js';
import Fastify,{LogController} from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { randomUUID,createHmac } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { z } from 'zod';
import argon2 from 'argon2';
import type { Config } from './config.js';
import type { ActivationRepository,Mailer } from './ports.js';
import { registration,emailRequest,activation } from './validation.js';
import { AppError,unavailable } from './errors.js';
import { digestToken } from './repository.js';
import { MailDispatcher } from './mail.js';
import {accessRoutes} from './access-http.js';
import type {AccessRepository} from './access.js';
import {poolRoutes} from './pool-http.js';
import type {PoolsRepository} from './pools.js';
import type {ParticipationsRepository,Receipt} from './participations.js';
import {participationRoutes} from './participation-http.js';
import {paymentRoutes} from './payment-http.js';
import type {PaymentsRepository} from './payments.js';
import type {ConferenceRepository} from './conference.js';
import {conferenceRoutes} from './conference-http.js';

export const acceptedMessage='Se a solicitação puder ser atendida, enviaremos as instruções ao e-mail informado.';
type Dependencies={config:Config;repository:ActivationRepository;access?:AccessRepository;pools?:PoolsRepository;participations?:ParticipationsRepository;payments?:PaymentsRepository;conference?:ConferenceRepository;apportionments?:ApportionmentsRepository;renderReceipt?:(r:Receipt)=>Promise<Buffer>;mailer:Mailer;clock?:()=>Date;hash?:(s:string)=>Promise<string>;verify?:(hash:string,password:string)=>Promise<boolean>;delay?:(ms:number)=>Promise<void>;logging?:boolean};
export async function buildApp(d:Dependencies){
  const clock=d.clock??(()=>new Date()),delay=d.delay??(ms=>wait(ms));
  const hash=d.hash??(password=>argon2.hash(password,{type:argon2.argon2id,memoryCost:65536,timeCost:3,parallelism:1}));
  const app=Fastify({bodyLimit:16384,genReqId:()=>randomUUID(),trustProxy:(_address:string,hop:number)=>hop<d.config.TRUST_PROXY_HOPS,logger:d.logging?{level:'info'}:false,logController:new LogController({disableRequestLogging:true})});
  const dispatcher=new MailDispatcher(d.repository,d.mailer,clock,()=>app.log.error({code:'MAIL_DELIVERY_FAILED'}));
  await app.register(rateLimit,{global:false,max:30,timeWindow:60000,errorResponseBuilder:(_req,context)=>new AppError(429,'RATE_LIMITED','Aguarde antes de tentar novamente.',undefined,Math.max(1,Math.ceil(context.ttl/1000)))});
  app.addHook('onRequest',async(req,reply)=>{
    reply.header('cache-control','no-store').header('x-request-id',req.id);
    if(['POST','PATCH','DELETE'].includes(req.method) && (req.url.startsWith('/api/v1/auth/')||req.url.startsWith('/api/v1/pools')||req.url.startsWith('/api/v1/public/pools/')) && req.headers.origin!==d.config.APP_ORIGIN)throw new AppError(403,'ORIGIN_REJECTED','Origem da solicitação não autorizada.');
  });
  app.addHook('onResponse',async(req,reply)=>{app.log.info({requestId:req.id,method:req.method,statusCode:reply.statusCode});});
  app.setErrorHandler((error,req,reply)=>{
    if(error instanceof z.ZodError){
      return reply.code(422).send({code:'VALIDATION_ERROR',message:'Revise os campos informados.',fields:error.issues.map(i=>({path:i.path.join('.'),code:'INVALID_FIELD',message:i.code==='custom'?i.message:'Revise este campo.'})),requestId:req.id});
    }
    if(error instanceof AppError){
      if(error.retryAfter)reply.header('retry-after',error.retryAfter);
      if(error.poolRevision!==undefined)reply.header('x-pool-revision',error.poolRevision);
      return reply.code(error.status).send({code:error.code,message:error.message,...error.fields?{fields:error.fields}:{},requestId:req.id});
    }
    const e=error as {code?:string;statusCode?:number};
    if(e.statusCode===429)return reply.code(429).send({code:'RATE_LIMITED',message:'Aguarde antes de tentar novamente.',requestId:req.id});
    if(e.code==='FST_ERR_CTP_BODY_TOO_LARGE')return reply.code(413).send({code:'REQUEST_TOO_LARGE',message:'Solicitação muito grande.',requestId:req.id});
    if(e.statusCode===415)return reply.code(415).send({code:'UNSUPPORTED_MEDIA_TYPE',message:'Envie os dados em JSON.',requestId:req.id});
    if(e.statusCode===400)return reply.code(400).send({code:'INVALID_JSON',message:'Solicitação inválida.',requestId:req.id});
    app.log.error({code:'OPERATION_FAILED',requestId:req.id});
    return reply.code(503).send({code:'SERVICE_UNAVAILABLE',message:unavailable().message,requestId:req.id});
  });
  app.setNotFoundHandler((req,reply)=>reply.code(404).send({code:'NOT_FOUND',message:'Recurso não encontrado.',requestId:req.id}));
  app.get('/api/v1/health',async()=>{await d.repository.ready();return {status:'ready'};});
  for(const [path,isRegistration] of [['registrations',true],['activation-requests',false]] as const){
    app.post('/api/v1/auth/'+path,{config:{rateLimit:{max:30,timeWindow:60000}}},async(req,reply)=>{
      const started=performance.now(),parsed=isRegistration?registration.parse(req.body):emailRequest.parse(req.body);
      const account=isRegistration?parsed as z.infer<typeof registration>:undefined;
      const passwordHash=account?await hash(account.password):undefined;
      const mail=await d.repository.request({email:parsed.email,...account?{name:account.name,passwordHash}: {},requestId:req.id,now:clock(),addressKey:createHmac('sha256',Buffer.from(d.config.ADDRESS_KEY_SECRET,'hex')).update(parsed.email).digest()});
      await delay(Math.max(0,200-(performance.now()-started)));
      reply.code(202).send({message:acceptedMessage,requestId:req.id});
      if(mail)dispatcher.dispatch(mail);
    });
  }
  app.post('/api/v1/auth/activations',{config:{rateLimit:{max:30,timeWindow:60000}}},async(req,reply)=>{
    const {token}=activation.parse(req.body);
    await d.repository.activate(digestToken(token),clock(),req.id);
    return reply.code(204).send();
  });
  app.addHook('onClose',async()=>{await dispatcher.drain();await d.repository.close();});
  if(d.access)await accessRoutes(app,{...d,access:d.access,dispatcher,clock,hash,delay,verify:d.verify??((stored,password)=>argon2.verify(stored,password)),acceptedMessage});
  if(d.pools)await poolRoutes(app,{repository:d.pools,clock});
  if(d.participations)await participationRoutes(app,{repository:d.participations,render:d.renderReceipt});
  if(d.payments)await paymentRoutes(app,{repository:d.payments,clock});
  if(d.conference)await conferenceRoutes(app,{repository:d.conference,clock});
  if(d.apportionments)await apportionmentRoutes(app,{repository:d.apportionments,clock});
  return app;
}
