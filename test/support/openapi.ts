import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {Ajv2020} from 'ajv/dist/2020.js';
import {createRequire} from 'node:module';
import type {AnySchema,ValidateFunction} from 'ajv';
// CommonJS interop also works with NodeNext and the Vitest loader.
const addFormats=createRequire(import.meta.url)('ajv-formats') as (a:Ajv2020)=>void;
type Node=Record<string,unknown>;
export type Operation={key:string;document:string;path:string;method:string;value:Node};
const object=(v:unknown):Node=>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Expected contract object');return v as Node;};
export const documents=new Map<string,Node>();
export const operations=new Map<string,Operation>();
const ajv=new Ajv2020({allErrors:true,strict:true,validateFormats:true,coerceTypes:false,useDefaults:false,removeAdditional:false});
addFormats(ajv);
for(const keyword of ['components','x-password-policy'])ajv.addKeyword(keyword);
ajv.addFormat('binary',true);
const sources=JSON.parse(readFileSync('test/contracts/sources.json','utf8')) as {file:string;sha256:string}[];
for(const source of sources){
 const bytes=readFileSync('test/contracts/'+source.file);
 if(createHash('sha256').update(bytes).digest('hex')!==source.sha256)throw Error('Contract hash mismatch: '+source.file);
 const doc=object(JSON.parse(bytes.toString()));
 if(doc.openapi!=='3.1.2')throw Error('Unsupported OpenAPI version');
 documents.set(source.file,doc);
 ajv.addSchema({$id:source.file,components:doc.components});
 for(const [path,item] of Object.entries(object(doc.paths)))for(const [method,value] of Object.entries(object(item))){
  if(!['get','post','patch','delete','put'].includes(method))continue;
  const key=method.toUpperCase()+' /api/v1'+path;
  if(operations.has(key))throw Error('Duplicate operation: '+key);
  operations.set(key,{key,document:source.file,path,method,value:object(value)});
 }
}
export function resolve(document:string,value:unknown):Node{
 let current=object(value);const visited=new Set<string>();
 while(typeof current.$ref==='string'){
  const ref=current.$ref;
  if(!ref.startsWith('#/')||visited.has(ref))throw Error('Unsupported or cyclic contract reference');
  visited.add(ref);
  let target:unknown=documents.get(document);
  for(const part of ref.slice(2).split('/'))target=object(target)[part.replaceAll('~1','/').replaceAll('~0','~')];
  current=object(target);
 }
 return current;
}
const validators=new Map<string,ValidateFunction>();
export function validator(document:string,schema:unknown):ValidateFunction{
 const key=document+JSON.stringify(schema);let validate=validators.get(key);
 if(!validate){
  const rewrite=(v:unknown):unknown=>Array.isArray(v)?v.map(rewrite):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,k==='$ref'&&typeof x==='string'&&x.startsWith('#/')?document+x:rewrite(x)])):v;
  validate=ajv.compile(rewrite(schema) as AnySchema);validators.set(key,validate);
 }
 return validate;
}
export function assertSchema(document:string,schema:unknown,data:unknown,label:string){
 const validate=validator(document,schema);
 if(!validate(data))throw Error(label+': '+(validate.errors??[]).map(e=>e.instancePath+' '+e.keyword).join(', '));
}
export function compileContracts(){
 let count=0;
 for(const [name,doc] of documents){
  for(const schema of Object.values(object(object(doc.components).schemas))){validator(name,schema);count++;}
  for(const op of operations.values())if(op.document===name){
   for(const p of (op.value.parameters??[]) as unknown[])validator(name,resolve(name,p).schema);
   if(op.value.requestBody)for(const media of Object.values(object(resolve(name,op.value.requestBody).content)))validator(name,object(media).schema);
   for(const r of Object.values(object(op.value.responses))){
    const response=resolve(name,r);
    for(const h of Object.values(object(response.headers??{})))validator(name,resolve(name,h).schema);
    for(const media of Object.values(object(response.content??{})))validator(name,object(media).schema);
   }
  }
 }
 return count;
}
type Exchange={method:string;route:string;status:number;request:{headers:Node;query:Node;params:Node;body:unknown};headers:Node;body:string|Buffer};
function scalar(schema:Node,value:unknown){
 if(schema.type==='integer'&&typeof value==='string'&&/^-?(0|[1-9][0-9]*)$/.test(value))return Number(value);
 return value;
}
export function assertExchange(x:Exchange):string{
 const key=x.method+' '+x.route.replace(/:([A-Za-z]+)/g,'{$1}'),op=operations.get(key);
 if(!op)throw Error('Undocumented operation: '+key);
 const response=resolve(op.document,object(op.value.responses)[x.status]);
 for(const [name,value] of Object.entries(object(response.headers??{}))){
  const h=resolve(op.document,value),actual=x.headers[name.toLowerCase()];
  // Header Objects are optional unless required. These application guarantees
  // additionally require no-store, request ID and the success revision/ETag.
  const mandatory=['cache-control','x-request-id'].includes(name.toLowerCase())||(x.status<300&&['etag','x-pool-revision','set-cookie'].includes(name.toLowerCase()))||x.status===429&&name.toLowerCase()==='retry-after';
  if(actual===undefined){if(mandatory||h.required===true)throw Error(key+' missing header '+name);continue;}
  assertSchema(op.document,h.schema,scalar(object(h.schema),actual),key+' header '+name);
 }
 const content=object(response.content??{}),type=String(x.headers['content-type']??'').split(';')[0];
 if(x.status===204){if(x.body.length!==0)throw Error(key+' 204 has a body');}
 else{
  if(!content[type])throw Error(key+' undocumented response media type');
  if(type==='image/png'){
   if(!Buffer.isBuffer(x.body)||!x.body.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw Error(key+' invalid PNG signature');
  }else{
   const body=JSON.parse(x.body.toString()) as Node;
   assertSchema(op.document,object(content[type]).schema,body,key+' '+x.status+' response');
   if(body.requestId!==undefined&&body.requestId!==x.headers['x-request-id'])throw Error(key+' request ID mismatch');
  }
 }
 if(x.status<300){
  for(const parameter of (op.value.parameters??[]) as unknown[]){
   const p=resolve(op.document,parameter),name=String(p.name),where=String(p.in);
   const actual=where==='header'?x.request.headers[name.toLowerCase()]:where==='path'?x.request.params[name]:x.request.query[name];
   if(actual===undefined){if(p.required===true)throw Error(key+' missing request '+name);continue;}
   assertSchema(op.document,p.schema,scalar(object(p.schema),actual),key+' request '+name);
  }
  if(op.value.requestBody){
   const rb=resolve(op.document,op.value.requestBody);
   if(x.request.body===undefined){if(rb.required===true)throw Error(key+' missing request body');}
   else{
    const body=structuredClone(x.request.body) as Node;
    // Email is specified after normalization. Never normalize passwords,
    // response values, numbers, amounts, tokens or identifiers.
    if(typeof body.email==='string')body.email=body.email.trim().toLowerCase();
    if(body.participant&&typeof body.participant==='object'){
     const participant=object(body.participant);if(typeof participant.email==='string')participant.email=participant.email.trim().toLowerCase();
    }
    assertSchema(op.document,object(object(rb.content)['application/json']).schema,body,key+' request body');
   }
  }
  const security=(op.value.security??documents.get(op.document)!.security) as Node[];
  if(security.length&&!security.some(v=>Object.keys(v).every(s=>s==='sessionCookie'&&String(x.request.headers.cookie??'').includes('__Host-tb_session='))))throw Error(key+' missing security requirement');
 }
 return key;
}
