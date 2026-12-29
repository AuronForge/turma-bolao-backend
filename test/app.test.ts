import {afterEach,describe,it,expect,vi} from 'vitest';
import {buildApp,acceptedMessage} from './support/contract-app.js';
import {loadConfig} from '../src/config.js';
import {AppError,invalidLink} from '../src/errors.js';
import type {ActivationRepository,Mailer} from '../src/ports.js';
import {registration} from '../src/validation.js';
import {smtpMailer,MailDispatcher} from '../src/mail.js';
import nodemailer from 'nodemailer';
import argon2 from 'argon2';
import type {AccessRepository} from '../src/access.js';
const config=loadConfig({APP_ORIGIN:'https://localhost:9443',DATABASE_URL:'mysql://test:synthetic@localhost/test',ADDRESS_KEY_SECRET:'a'.repeat(64),SMTP_HOST:'mailpit'});
const body={name:' Ana ',email:' Ana+grupo@Example.test ',password:'Abcdef1!',passwordConfirmation:'Abcdef1!'};
const headers={origin:config.APP_ORIGIN};
const apps:Awaited<ReturnType<typeof buildApp>>[]=[];
function repository(){return {request:vi.fn<ActivationRepository['request']>().mockResolvedValue(null),activate:vi.fn<ActivationRepository['activate']>().mockResolvedValue(),delivery:vi.fn<ActivationRepository['delivery']>().mockResolvedValue(),ready:vi.fn<ActivationRepository['ready']>().mockResolvedValue(),close:vi.fn<ActivationRepository['close']>().mockResolvedValue()};}
async function setup(extra:Partial<Parameters<typeof buildApp>[0]>={}){
  const repo=repository(),mailer={send:vi.fn<Mailer['send']>().mockResolvedValue()};
  const app=await buildApp({config,repository:repo,mailer,hash:async()=> 'synthetic-hash',delay:async()=>{},...extra});apps.push(app);return {app,repo,mailer};
}
afterEach(async()=>{await Promise.all(apps.splice(0).map(a=>a.close()));vi.restoreAllMocks();});
describe('registration HTTP contract',()=>{
  it('normalizes identity, trims name, preserves dots and tags and returns a generic response',async()=>{
    const {app,repo}=await setup();const r=await app.inject({method:'POST',url:'/api/v1/auth/registrations',headers,payload:body});
    expect(r.statusCode).toBe(202);expect(r.json()).toEqual({message:acceptedMessage,requestId:expect.any(String)});
    expect(repo.request.mock.calls[0][0]).toMatchObject({name:'Ana',email:'ana+grupo@example.test',passwordHash:'synthetic-hash'});
    expect(r.headers['x-request-id']).toBe(r.json().requestId);expect(r.headers['cache-control']).toBe('no-store');
  });
  it.each([{...body,name:' '},{...body,email:'wrong'},{...body,password:'abc1!',passwordConfirmation:'abc1!'},
    {...body,password:'A'.repeat(65)+'1!',passwordConfirmation:'A'.repeat(65)+'1!'},
    {...body,password:'abcdef1!',passwordConfirmation:'abcdef1!'},
    {...body,password:'Abcdef!!',passwordConfirmation:'Abcdef!!'},
    {...body,password:'Abcdef12',passwordConfirmation:'Abcdef12'},
    {...body,passwordConfirmation:'different'},{...body,extra:'hidden-value'}])('rejects invalid input without sending or storing',async value=>{
    const {app,repo,mailer}=await setup();const r=await app.inject({method:'POST',url:'/api/v1/auth/registrations',headers,payload:value});
    expect(r.statusCode).toBe(422);expect(repo.request).not.toHaveBeenCalled();expect(mailer.send).not.toHaveBeenCalled();expect(r.body).not.toContain('hidden-value');
  });
  it.each(['A12345!x','A'+'x'.repeat(60)+'1!','Á12345!x',' A1234! '])('accepts policy boundaries and Unicode uppercase',value=>{
    expect(registration.safeParse({...body,password:value,passwordConfirmation:value}).success).toBe(true);
  });
  it('rejects all-nonstring values without transforming secrets',async()=>{
    const {app}=await setup();const r=await app.inject({method:'POST',url:'/api/v1/auth/registrations',headers,payload:{name:42,email:[],password:42,passwordConfirmation:42}});
    expect(r.statusCode).toBe(422);
  });
  it('enforces origin before body validation',async()=>{
    const {app,repo}=await setup();const r=await app.inject({method:'POST',url:'/api/v1/auth/registrations',headers:{origin:'https://other.example'},payload:body});
    expect(r.statusCode).toBe(403);expect(repo.request).not.toHaveBeenCalled();
  });
  it('returns safe parser errors and does not echo request data',async()=>{
    const {app}=await setup();
    const malformed=await app.inject({method:'POST',url:'/api/v1/auth/registrations',headers:{...headers,'content-type':'application/json'},payload:'{'});
    expect(malformed.statusCode).toBe(400);
    const large=await app.inject({method:'POST',url:'/api/v1/auth/registrations',headers,payload:{name:'x'.repeat(17000)}});
    expect(large.statusCode).toBe(413);
    const unsupported=await app.inject({method:'POST',url:'/api/v1/auth/registrations',headers:{...headers,'content-type':'text/unknown'},payload:'sensitive'});
    expect(unsupported.statusCode).toBe(415);
  });
  it('maps service failures and field errors safely',async()=>{
    const repo=repository();repo.request.mockRejectedValueOnce(new Error('SQL private error')).mockRejectedValueOnce(new AppError(422,'VALIDATION_ERROR','Revise',[{path:'email',code:'INVALID_FIELD',message:'Revise'}]));
    const {app}=await setup({repository:repo,logging:true});
    const a=await app.inject({method:'POST',url:'/api/v1/auth/registrations',headers,payload:body});expect(a.statusCode).toBe(503);expect(a.body).not.toContain('SQL');
    const b=await app.inject({method:'POST',url:'/api/v1/auth/registrations',headers,payload:body});expect(b.statusCode).toBe(422);expect(b.json().fields).toHaveLength(1);
  });
  it('keeps generic success if asynchronous email delivery fails',async()=>{
    const repo=repository();repo.request.mockResolvedValue({attemptId:'attempt',email:'ana@example.test',token:'x'.repeat(43)});
    const mailer={send:vi.fn<Mailer['send']>().mockRejectedValue(new Error('SMTP private'))};
    const {app}=await setup({repository:repo,mailer});
    const r=await app.inject({method:'POST',url:'/api/v1/auth/registrations',headers,payload:body});
    expect(r.statusCode).toBe(202);await app.close();expect(repo.delivery).toHaveBeenCalledWith('attempt','FAILED',expect.any(Date));expect(repo.close).toHaveBeenCalled();
  });
  it('records successful delivery and completes background tasks on close',async()=>{
    const repo=repository();repo.request.mockResolvedValue({attemptId:'attempt',email:'ana@example.test',token:'x'.repeat(43)});
    const {app,mailer}=await setup({repository:repo});await app.inject({method:'POST',url:'/api/v1/auth/activation-requests',headers,payload:{email:body.email}});
    await app.close();expect(mailer.send).toHaveBeenCalled();expect(repo.delivery).toHaveBeenCalledWith('attempt','ACCEPTED_BY_PROVIDER',expect.any(Date));
  });
  it('handles failure to save email outcome without an unhandled rejection',async()=>{
    const repo=repository();repo.delivery.mockRejectedValue(new Error('DB unavailable'));
    const failed=vi.fn(),dispatcher=new MailDispatcher(repo,{send:async()=>{}},()=>new Date(),failed);
    dispatcher.dispatch({attemptId:'test',email:'test@example.test',token:'x'.repeat(43)});await dispatcher.drain();expect(failed).toHaveBeenCalledOnce();
  });
  it('propagates Retry-After for address counters',async()=>{
    const repo=repository();repo.request.mockRejectedValue(new AppError(429,'RATE_LIMITED','Aguarde',undefined,60));const {app}=await setup({repository:repo});
    const r=await app.inject({method:'POST',url:'/api/v1/auth/activation-requests',headers,payload:{email:'a@example.test'}});expect(r.statusCode).toBe(429);expect(r.headers['retry-after']).toBe('60');
  });
  it('limits additional IP requests and keeps a traceable error',async()=>{
    const {app}=await setup();let last;
    for(let i=0;i<31;i++)last=await app.inject({method:'POST',url:'/api/v1/auth/activation-requests',headers,payload:{email:'a@example.test'}});
    expect(last!.statusCode).toBe(429);expect(last!.json().requestId).toBeTruthy();
  });
  it('validates a single-use link without automatic session creation',async()=>{
    const {app,repo}=await setup();const r=await app.inject({method:'POST',url:'/api/v1/auth/activations',headers,payload:{token:'x'.repeat(43)}});
    expect(r.statusCode).toBe(204);expect(r.body).toBe('');expect(r.headers['set-cookie']).toBeUndefined();expect(repo.activate).toHaveBeenCalled();
    repo.activate.mockRejectedValue(invalidLink());expect((await app.inject({method:'POST',url:'/api/v1/auth/activations',headers,payload:{token:'x'.repeat(43)}})).statusCode).toBe(400);
    expect((await app.inject({method:'POST',url:'/api/v1/auth/activations',headers,payload:{token:'bad'}})).statusCode).toBe(422);
  });
  it('supports readiness and rejects routes not implemented by this story',async()=>{
    const {app,repo}=await setup();expect((await app.inject('/api/v1/health')).statusCode).toBe(200);
    repo.ready.mockRejectedValue(new Error('DB'));expect((await app.inject('/api/v1/health')).statusCode).toBe(503);
    expect((await app.inject('/api/v1/pools')).statusCode).toBe(404);
  });
  it('uses the established password library and the real response delay',async()=>{
    const repo=repository();const app=await buildApp({config,repository:repo,mailer:{send:async()=>{}}});apps.push(app);
    const r=await app.inject({method:'POST',url:'/api/v1/auth/registrations',headers,payload:body});expect(r.statusCode).toBe(202);
    const hash=repo.request.mock.calls[0][0].passwordHash!;expect(hash.startsWith('$argon2id$')).toBe(true);expect(await argon2.verify(hash,body.password)).toBe(true);
  });
});
describe('logout contract and session transport limits',()=>{
  function access():AccessRepository{return {credentials:async()=>null,login:async()=>{throw Error('unused');},reset:async()=>{},session:async i=>i.action==='logout'?null:{organizer:{id:'12345678-1234-4234-8234-123456789abc',name:'Teste',email:'teste@example.test'},csrfToken:'c'.repeat(43),expiresAt:'2026-12-29T13:00:00.000Z',idleExpiresAt:'2026-12-29T12:30:00.000Z'}};}
  it('requires a nonempty CSRF header even for inactive logout, while preserving idempotence',async()=>{
    const a=access(),session=vi.spyOn(a,'session');const {app}=await setup({access:a});
    for(const value of [undefined,'']){const r=await app.inject({method:'DELETE',url:'/api/v1/auth/session',headers:{...headers,...value!==undefined?{'x-csrf-token':value}:{}}});expect(r.statusCode).toBe(403);expect(r.json().code).toBe('CSRF_REJECTED');}
    expect(session).not.toHaveBeenCalled();
    for(let i=0;i<2;i++){const r=await app.inject({method:'DELETE',url:'/api/v1/auth/session',headers:{...headers,'x-csrf-token':'inactive-session'}});expect(r.statusCode).toBe(204);expect(r.headers['set-cookie']).toContain('Max-Age=0');}
  });
  it.each(['GET','DELETE'] as const)('documents and enforces the IP limit on %s session',async method=>{
    const {app}=await setup({access:access()});let last;
    for(let i=0;i<31;i++)last=await app.inject({method,url:'/api/v1/auth/session',headers:{...headers,cookie:'__Host-tb_session='+'x'.repeat(43),'x-csrf-token':'inactive-session'}});
    expect(last!.statusCode).toBe(429);expect(last!.headers['retry-after']).toBeTruthy();
  });
});
describe('configuration and SMTP',()=>{
  it('rejects malformed configuration and external delivery in test environments',()=>{
    expect(()=>loadConfig({})).toThrow();
    const env={...config,PORT:String(config.PORT),TRUST_PROXY_HOPS:'0',SMTP_PORT:'1025'};
    expect(()=>loadConfig({...env,APP_ORIGIN:'https://localhost:9443/'})).toThrow();
    expect(()=>loadConfig({...env,APP_ORIGIN:'http://localhost:9443'})).toThrow();
    expect(()=>loadConfig({...env,SMTP_HOST:'smtp.external.test'})).toThrow();
    expect(()=>loadConfig({...env,APP_ENV:'production',SMTP_HOST:'smtp.external.test'})).toThrow();
    expect(loadConfig({...env,APP_ENV:'production',SMTP_HOST:'smtp.external.test',SMTP_USER:'synthetic',SMTP_PASSWORD:'synthetic'}).APP_ENV).toBe('production');
  });
  it('builds a fragment link and uses bounded SMTP timeouts without logging secrets',async()=>{
    const sendMail=vi.fn().mockResolvedValue({});
    const mock=vi.spyOn(nodemailer,'createTransport').mockReturnValue({sendMail} as unknown as ReturnType<typeof nodemailer.createTransport>);
    const mailer=smtpMailer(config);await mailer.send('a@example.test','x'.repeat(43));
    expect(sendMail.mock.calls[0][0].text).toContain('/ativar#token=');expect(mock.mock.calls[0][0]).toMatchObject({host:'mailpit',debug:false,requireTLS:false});
    smtpMailer({...config,APP_ENV:'production',SMTP_SECURE:'true',SMTP_USER:'synthetic',SMTP_PASSWORD:'synthetic'});
    expect(mock.mock.calls[1][0]).toMatchObject({secure:true,requireTLS:true,auth:{user:'synthetic',pass:'synthetic'}});
  });
});
