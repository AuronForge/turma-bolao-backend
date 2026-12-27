import { z } from 'zod';
const schema=z.object({
  APP_ENV:z.enum(['local','ci','homologation','production']).default('local'),
  APP_ORIGIN:z.url(),
  DATABASE_URL:z.string().startsWith('mysql://'),
  ADDRESS_KEY_SECRET:z.string().regex(/^[a-f0-9]{64}$/),
  PORT:z.coerce.number().int().min(1).max(65535).default(3000),
  TRUST_PROXY_HOPS:z.coerce.number().int().min(0).max(1).default(0),
  SMTP_HOST:z.string().min(1), SMTP_PORT:z.coerce.number().int().min(1).max(65535).default(1025),
  SMTP_SECURE:z.enum(['true','false']).default('false'),
  SMTP_USER:z.string().optional(), SMTP_PASSWORD:z.string().optional(),
  SMTP_FROM:z.string().default('TurmaBolão <nao-responda@turmabolao.test>')
});
export type Config=z.infer<typeof schema>;
export function loadConfig(env:NodeJS.ProcessEnv):Config {
  const c=schema.parse(env), origin=new URL(c.APP_ORIGIN);
  if (origin.origin!==c.APP_ORIGIN || origin.protocol!=='https:') throw new Error('APP_ORIGIN must be an HTTPS origin without trailing slash.');
  if (c.APP_ENV!=='production' && !['mailpit','localhost','127.0.0.1','::1','[::1]'].includes(c.SMTP_HOST)) throw new Error('Test environments require a local capture mailbox.');
  if (c.APP_ENV==='production' && (!c.SMTP_USER || !c.SMTP_PASSWORD)) throw new Error('Production SMTP credentials are required.');
  return c;
}
