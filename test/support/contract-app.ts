import {afterAll,expect} from 'vitest';
import {mkdirSync,writeFileSync} from 'node:fs';
import {basename} from 'node:path';
import {buildApp as realBuildApp} from '../../src/app.js';
import {assertExchange,compileContracts} from './openapi.js';
export {acceptedMessage} from '../../src/app.js';
const failures:string[]=[],coverage:Record<string,Record<string,number>>={};
compileContracts();
export async function buildApp(d:Parameters<typeof realBuildApp>[0]){
 const app=await realBuildApp(d);
 app.addHook('onSend',async(req,reply,payload)=>{
  const route=req.routeOptions.url;
  // Health and Fastify's not-found handler are outside these two contracts.
  if(route==='/api/v1/health'||!route)return payload;
  try{
   const key=assertExchange({method:req.method,route,status:reply.statusCode,request:{headers:req.headers,query:req.query as Record<string,unknown>,params:req.params as Record<string,unknown>,body:req.body},headers:reply.getHeaders(),body:(payload??'') as string|Buffer});
   const statuses=coverage[key]??={};statuses[reply.statusCode]=(statuses[reply.statusCode]??0)+1;
  }catch(error){failures.push(error instanceof Error?error.message:'Contract validation failed');}
  return payload;
 });
 return app;
}
afterAll(()=>{
 if(process.env.OPENAPI_REPORT_DIR){
  mkdirSync(process.env.OPENAPI_REPORT_DIR,{recursive:true});
  writeFileSync(process.env.OPENAPI_REPORT_DIR+'/'+basename(expect.getState().testPath??'unknown')+'.json',JSON.stringify({coverage,failures},null,2)+'\n');
 }
 expect([...new Set(failures)],'OpenAPI exchanges must conform').toEqual([]);
});
