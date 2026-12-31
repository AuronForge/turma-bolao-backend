import {afterEach,describe,it,expect,vi} from 'vitest';
import nodemailer from 'nodemailer';
import {loadConfig,brevoSender} from '../src/config.js';
import {brevoApiMailer,createMailer,MailDispatcher} from '../src/mail.js';
import type {ActivationRepository} from '../src/ports.js';
const env={APP_ENV:'production',APP_ORIGIN:'https://turma.example.test',DATABASE_URL:'mysql://synthetic@localhost/test',ADDRESS_KEY_SECRET:'a'.repeat(64),MAIL_PROVIDER:'brevo-api',BREVO_API_KEY:'synthetic-api-secret',SMTP_FROM:'AuronForge <auron.forge@gmail.com>'};
const config=()=>loadConfig(env);
afterEach(()=>{vi.restoreAllMocks();vi.useRealTimers();});
describe('Brevo configuration',()=>{
 it('accepts API credentials without SMTP credentials and retains the local capture default',()=>{
  expect(config().MAIL_PROVIDER).toBe('brevo-api');
  const local=loadConfig({...env,APP_ENV:'local',MAIL_PROVIDER:'smtp',BREVO_API_KEY:undefined,SMTP_HOST:'mailpit'});expect(local.MAIL_PROVIDER).toBe('smtp');
  const sendMail=vi.fn().mockResolvedValue({});vi.spyOn(nodemailer,'createTransport').mockReturnValue({sendMail} as unknown as ReturnType<typeof nodemailer.createTransport>);expect(createMailer(local).send).toBeTypeOf('function');
 });
 it.each(['local','ci','homologation'])('prevents real API delivery and leaked API credentials in %s',APP_ENV=>{
  expect(()=>loadConfig({...env,APP_ENV,SMTP_HOST:'mailpit'})).toThrow('capture mailbox');
  expect(()=>loadConfig({...env,APP_ENV,MAIL_PROVIDER:'smtp',SMTP_HOST:'mailpit'})).toThrow('capture mailbox');
 });
 it('rejects missing secrets, SMTP hosts and malformed senders before delivery',()=>{
  expect(()=>loadConfig({...env,BREVO_API_KEY:undefined})).toThrow('API key');
  expect(()=>loadConfig({...env,BREVO_API_KEY:' '})).toThrow();
  expect(()=>loadConfig({...env,MAIL_PROVIDER:'smtp',SMTP_USER:'synthetic',SMTP_PASSWORD:'synthetic'})).toThrow('SMTP host');
  for(const SMTP_FROM of ['plain@example.test','Name <invalid>','Name\r\nInjected <a@example.test>','Name <>',' '.repeat(2)+'<a@example.test>','x'.repeat(71)+' <a@example.test>'])expect(()=>loadConfig({...env,SMTP_FROM})).toThrow('Sender');
  expect(brevoSender('Turma Bolão <sender@example.test>')).toEqual({name:'Turma Bolão',email:'sender@example.test'});
 });
 it('guards direct construction outside the selected production transport',()=>{
  expect(()=>brevoApiMailer({...config(),APP_ENV:'ci'})).toThrow();
  expect(()=>brevoApiMailer({...config(),MAIL_PROVIDER:'smtp'})).toThrow();
  expect(()=>brevoApiMailer({...config(),BREVO_API_KEY:undefined})).toThrow();
 });
});
describe('transactional API transport',()=>{
 it.each([undefined,'PASSWORD_RESET'] as const)('sends a single immediate message and the correct one-use fragment link (%s)',async purpose=>{
  const request=vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({messageId:'<synthetic@brevo.test>'}),{status:201}));
  await brevoApiMailer(config(),request).send('recipient@example.test','synthetic-token',purpose);
  expect(request).toHaveBeenCalledTimes(1);const [url,init]=request.mock.calls[0],body=JSON.parse(String(init!.body));
  expect(url).toBe('https://api.brevo.com/v3/smtp/email');expect(init).toMatchObject({method:'POST',redirect:'error',headers:{'api-key':'synthetic-api-secret','content-type':'application/json'}});expect(init!.signal).toBeInstanceOf(AbortSignal);
  expect(body.sender).toEqual({name:'AuronForge',email:'auron.forge@gmail.com'});expect(body.to).toEqual([{email:'recipient@example.test'}]);
  const link='https://turma.example.test/'+(purpose? 'redefinir':'ativar')+'#token=synthetic-token';expect(body.textContent).toContain(link);expect(body.htmlContent).toContain('<a href="'+link+'">');expect(body.textContent).toContain(purpose?'30 minutos':'24 horas');
  expect(body).not.toHaveProperty('scheduledAt');expect(body).not.toHaveProperty('recipients');expect(JSON.stringify(body)).not.toContain(env.BREVO_API_KEY);
 });
 it('wires the selected transport into the production factory',async()=>{
  const request=vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(JSON.stringify({messageId:'ok'}),{status:201}));await createMailer(config()).send('a@example.test','token');expect(request).toHaveBeenCalledTimes(1);
 });
 it.each([200,202,302,400,401,403,429,500])('rejects HTTP %i without retrying or exposing provider content',async status=>{
  const request=vi.fn<typeof fetch>().mockResolvedValue(new Response('private recipient, token, '+env.BREVO_API_KEY,{status}));
  await expect(brevoApiMailer(config(),request).send('a@example.test','private-token')).rejects.toThrow(/^BREVO_DELIVERY_FAILED$/);expect(request).toHaveBeenCalledTimes(1);
 });
 it.each(['not JSON','{}','null','{"messageId":42}','{"messageId":" "}'])('rejects malformed acceptance receipts (%s)',async body=>{
  const request=vi.fn<typeof fetch>().mockResolvedValue(new Response(body,{status:201}));await expect(brevoApiMailer(config(),request).send('a@example.test','token')).rejects.toThrow(/^BREVO_DELIVERY_FAILED$/);
 });
 it('sanitizes network errors and bounds the complete request',async()=>{
  const controller=new AbortController(),timeout=vi.spyOn(AbortSignal,'timeout').mockReturnValue(controller.signal);
  const request=vi.fn<typeof fetch>().mockImplementation((_url,init)=>new Promise((_resolve,reject)=>init!.signal!.addEventListener('abort',()=>reject(new Error('sensitive '+env.BREVO_API_KEY)),{once:true})));
  const sent=brevoApiMailer(config(),request).send('a@example.test','token');const rejected=expect(sent).rejects.toThrow(/^BREVO_DELIVERY_FAILED$/);controller.abort();await rejected;expect(timeout).toHaveBeenCalledWith(5000);expect(request).toHaveBeenCalledTimes(1);
 });
 it.each([201,429])('records only provider acceptance or a failure, never inbox delivery (%i)',async status=>{
  const delivery=vi.fn().mockResolvedValue(undefined),repository={delivery} as unknown as ActivationRepository;
  const request=vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({messageId:'ok'}),{status})),failed=vi.fn(),now=new Date('2026-12-30T12:00:00Z');
  const dispatcher=new MailDispatcher(repository,brevoApiMailer(config(),request),()=>now,failed);dispatcher.dispatch({attemptId:'attempt',email:'a@example.test',token:'token'});await dispatcher.drain();
  expect(delivery).toHaveBeenCalledWith('attempt',status===201?'ACCEPTED_BY_PROVIDER':'FAILED',now);expect(failed).toHaveBeenCalledTimes(status===201?0:1);
 });
});
