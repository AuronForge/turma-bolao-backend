import mariadb from 'mariadb';
import { loadConfig } from './config.js';
import { MysqlApportionmentsRepository } from './apportionments.js';
import { createMailer } from './mail.js';
import { buildApp } from './app.js';
const config=loadConfig(process.env);
const url=new URL(config.DATABASE_URL);
const pool=mariadb.createPool({host:url.hostname,port:Number(url.port||3306),user:decodeURIComponent(url.username),password:decodeURIComponent(url.password),database:url.pathname.slice(1),connectionLimit:5,acquireTimeout:5000,timezone:'+00:00',dateStrings:true});
const repository=new MysqlApportionmentsRepository(pool);
const app=await buildApp({config,repository,access:repository,pools:repository,participations:repository,payments:repository,conference:repository,apportionments:repository,mailer:createMailer(config),logging:true});
try {await repository.ready();await app.listen({host:'0.0.0.0',port:config.PORT});}
catch {process.stderr.write('Não foi possível iniciar a API. Confira configuração e migrações.\n');await app.close();process.exitCode=1;}
for(const signal of ['SIGTERM','SIGINT'] as const)process.on(signal,()=>void app.close());
