import { z } from 'zod';
const schema=z.object({
  APP_ENV:z.enum(['local','ci','homologation','production']).default('local'),
  APP_ORIGIN:z.url(),
  DATABASE_URL:z.string().startsWith('mysql://'),
  ADDRESS_KEY_SECRET:z.string().regex(/^[a-f0-9]{64}$/),
  PORT:z.coerce.number().int().min(1).max(65535).default(3000),
  TRUST_PROXY_HOPS:z.coerce.number().int().min(0).max(1).default(0),
  MAIL_PROVIDER:z.enum(['smtp','brevo-api']).default('smtp'),
  BREVO_API_KEY:z.string().trim().min(1).optional(),
  SMTP_HOST:z.string().min(1).optional(), SMTP_PORT:z.coerce.number().int().min(1).max(65535).default(1025),
  SMTP_SECURE:z.enum(['true','false']).default('false'),
  SMTP_USER:z.string().optional(), SMTP_PASSWORD:z.string().optional(),
  SMTP_FROM:z.string().default('TurmaBolão <nao-responda@turmabolao.test>')
});
export type Config=z.infer<typeof schema>;
export function loadConfig(env:NodeJS.ProcessEnv):Config {
  const c=schema.parse(env), origin=new URL(c.APP_ORIGIN);
  if (origin.origin!==c.APP_ORIGIN || origin.protocol!=='https:') throw new Error('APP_ORIGIN must be an HTTPS origin without trailing slash.');
  if (c.APP_ENV!=='production' && (c.MAIL_PROVIDER!=='smtp'||c.BREVO_API_KEY||!c.SMTP_HOST||!['mailpit','localhost','127.0.0.1','::1','[::1]'].includes(c.SMTP_HOST))) throw new Error('Test environments require a local capture mailbox.');
  if (c.MAIL_PROVIDER==='smtp' && !c.SMTP_HOST) throw new Error('SMTP host is required.');
  if (c.APP_ENV==='production' && c.MAIL_PROVIDER==='smtp' && (!c.SMTP_USER || !c.SMTP_PASSWORD)) throw new Error('Production SMTP credentials are required.');
  if (c.MAIL_PROVIDER==='brevo-api') {
    if (!c.BREVO_API_KEY) throw new Error('Brevo API key is required.');
    brevoSender(c.SMTP_FROM);
  }
  return c;
}
export function brevoSender(from:string){
  const match=from.match(/^([^<>\r\n]+)\s+<([^<>\s]+)>$/u);
  if(!match||!match[1].trim()||match[1].trim().length>70||!z.email().safeParse(match[2]).success)throw new Error('Sender must use Name <email> format.');
  return {name:match[1].trim(),email:match[2]};
}
