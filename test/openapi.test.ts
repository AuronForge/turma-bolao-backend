import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {assertSchema,assertExchange,compileContracts,documents,operations,validator} from './support/openapi.js';
const access='openapi-acesso.json',domain='openapi-dominio.json';
const schema=(name:string)=>({$ref:'#/components/schemas/'+name});
const id='12345678-1234-4234-8234-123456789abc';
const base={method:'POST',route:'/api/v1/auth/registrations',status:202,request:{headers:{origin:'https://localhost:9443'},query:{},params:{},body:{name:'Pessoa',email:'teste@example.test',password:'Abcdef1!',passwordConfirmation:'Abcdef1!'}},headers:{'cache-control':'no-store','x-request-id':'request','content-type':'application/json'},body:JSON.stringify({message:'Se a solicitação puder ser atendida, enviaremos as instruções ao e-mail informado.',requestId:'request'})};
describe('OpenAPI conformance gate',()=>{
 it('compiles every component and operation schema from both frozen contracts',()=>{expect(compileContracts()).toBe(47);expect(operations.size).toBe(31);});
 it('rejects null against every named schema',()=>{
  for(const [file,d] of documents)for(const [name,value] of Object.entries((d.components as {schemas:Record<string,unknown>}).schemas))expect(validator(file,value)(null),file+' '+name).toBe(false);
 });
 it('accepts a complete wire exchange and preserves it',()=>{const before=structuredClone(base);expect(assertExchange(base)).toBe('POST /api/v1/auth/registrations');expect(base).toEqual(before);});
 it.each([
  ['undeclared status',{status:299}],
  ['undeclared media',{headers:{...base.headers,'content-type':'text/plain'}}],
  ['missing no-store',{headers:{...base.headers,'cache-control':undefined}}],
  ['wrong no-store',{headers:{...base.headers,'cache-control':'public'}}],
  ['missing request ID',{headers:{...base.headers,'x-request-id':undefined}}],
  ['correlation mismatch',{headers:{...base.headers,'x-request-id':'other'}}],
  ['extra private response field',{body:JSON.stringify({...JSON.parse(base.body),organizerId:id})}],
  ['missing response field',{body:JSON.stringify({requestId:'request'})}],
  ['wrong response type',{body:JSON.stringify({...JSON.parse(base.body),requestId:9})}],
  ['malformed JSON',{body:'{'}],
  ['unknown operation',{route:'/api/v1/unregistered'}],
  ['missing required Origin',{request:{...base.request,headers:{}}}],
  ['invalid accepted body',{request:{...base.request,body:{...base.request.body,password:5}}}],
  ['extra accepted body field',{request:{...base.request,body:{...base.request.body,ownerId:id}}}],
 ])('fails on %s',(_label,patch)=>{expect(()=>assertExchange({...base,...patch})).toThrow();});
 it.each([
  ['MoneyCents',123],['MoneyCents','01'],['MoneyCents','1000000000000000000'],
  ['Email','invalid'],['Organizer',{id:'invalid',name:'Pessoa',email:'a@example.test'}],
  ['PoolConfiguration',{drawAt:'not-a-date'}],['PoolConfiguration',{maxGamesPerSubmission:11}],
  ['GameInput',{numbers:[1,1,2,3,4,5]}],
  ['ApportionmentRequest',{compositionVersion:1,result:{modality:'MEGA_SENA',numbers:[1,2,3,4,5,80]}}],
  ['ApiError',{code:'VALIDATION_ERROR',message:'Revise',requestId:'r',fields:[{path:'email',code:1,message:'Revise'}]}],
 ])('rejects schema violation in %s',(name,value)=>{expect(()=>assertSchema(domain,schema(name),value,name)).toThrow();});
 it('validates exact cents and nullable UUIDs without coercing or deleting values',()=>{
  assertSchema(domain,schema('MoneyCents'),'999999999999999999','exact cents');
  assertSchema(domain,{type:['string','null'],format:'uuid'},null,'nullable');
  const value={name:'Pessoa',email:'a@example.test',password:'Abcdef1!',passwordConfirmation:'Abcdef1!',extra:true};
  expect(()=>assertSchema(access,schema('RegistrationRequest'),value,'request')).toThrow();expect(value.extra).toBe(true);
 });
 it('limits request email normalization to the documented request field',()=>{
  const changed={...base,request:{...base.request,body:{...base.request.body,email:'  TESTE@EXAMPLE.TEST  '}}};expect(()=>assertExchange(changed)).not.toThrow();expect(changed.request.body.email).toBe('  TESTE@EXAMPLE.TEST  ');
  expect(()=>assertSchema(access,schema('Email'),'  TESTE@EXAMPLE.TEST  ','response')).toThrow();
 });
 it('checks 204 emptiness',()=>{
  const empty={...base,route:'/api/v1/auth/activations',status:204,request:{...base.request,body:{token:'x'.repeat(43)}},body:''};expect(()=>assertExchange(empty)).not.toThrow();expect(()=>assertExchange({...empty,body:'{}'})).toThrow();
 });
 it('permits anonymous idempotent logout with the required CSRF header',()=>{
  const x={...base,method:'DELETE',route:'/api/v1/auth/session',status:204,request:{headers:{origin:'https://localhost:9443','x-csrf-token':'inactive-session'},query:{},params:{},body:undefined},headers:{...base.headers,'set-cookie':'__Host-tb_session=; Max-Age=0'},body:''};
  expect(()=>assertExchange(x)).not.toThrow();expect(()=>assertExchange({...x,request:{...x.request,headers:{origin:'https://localhost:9443'}}})).toThrow();
 });
 it('checks binary PNG independently of JSON schemas',()=>{
  const x={...base,route:'/api/v1/public/pools/:publicCode/receipts/:receiptId/image',status:200,request:{headers:{origin:'https://localhost:9443','x-receipt-secret':'x'.repeat(43)},query:{},params:{publicCode:id,receiptId:id},body:undefined},headers:{...base.headers,'content-type':'image/png'},body:Buffer.from([137,80,78,71,13,10,26,10])};
  expect(()=>assertExchange(x)).not.toThrow();expect(()=>assertExchange({...x,body:Buffer.from('not PNG')})).toThrow();
 });
 it('keeps all HTTP integration suites on the validated application wrapper',()=>{
  for(const file of ['app.test.ts','access.integration.test.ts','pools.integration.test.ts','participations.integration.test.ts','payments.integration.test.ts','conference.integration.test.ts','apportionments.integration.test.ts']){
   const source=readFileSync('test/'+file,'utf8');expect(source).toContain("from './support/contract-app.js'");expect(source).not.toContain("from '../src/app.js'");
  }
 });
});
