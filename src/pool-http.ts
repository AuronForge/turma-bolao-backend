import type {FastifyInstance,FastifyRequest} from 'fastify';
import {poolConfiguration,poolPatch,poolId,pageQuery,observedRevision,emptyAction} from './pool-validation.js';
import {poolEtag,type PoolsRepository,type PoolDetail} from './pools.js';
import {cookieDigest} from './access-http.js';
type Dependencies={repository:PoolsRepository;clock:()=>Date};
export async function poolRoutes(app:FastifyInstance,d:Dependencies){
  const options={bodyLimit:65536,config:{rateLimit:{max:60,timeWindow:60000}}};
  const auth=(req:FastifyRequest)=>({digest:cookieDigest(req.headers.cookie),csrf:typeof req.headers['x-csrf-token']==='string'?req.headers['x-csrf-token']:undefined,now:d.clock(),requestId:req.id});
  const id=(req:FastifyRequest)=>poolId.parse((req.params as {poolId:string}).poolId);
  const headers=(p:PoolDetail)=>({'etag':poolEtag(p),'x-pool-revision':p.revision});
  for(const [suffix,action] of [['opening','openPool'],['submission-closure','closeSubmissions']] as const)app.post('/api/v1/pools/:poolId/'+suffix,options,async(req,reply)=>{
    emptyAction.parse(req.body??{});const revision=observedRevision.parse(req.headers['x-pool-revision']);
    const p=await d.repository[action](auth(req),id(req),revision);return reply.headers(headers(p)).send(p);
  });
  app.get('/api/v1/public/pools/:publicCode',options,async(req)=>d.repository.publicPool(poolId.parse((req.params as {publicCode:string}).publicCode),d.clock(),req.id));
  app.get('/api/v1/pools',options,async(req)=>{const result=await d.repository.listPools(auth(req),pageQuery.parse(req.query));return {...result,requestId:req.id};});
  app.post('/api/v1/pools',options,async(req,reply)=>{const p=await d.repository.createPool(auth(req),poolConfiguration.parse(req.body));return reply.headers(headers(p)).code(201).send(p);});
  app.get('/api/v1/pools/:poolId',options,async(req,reply)=>{const p=await d.repository.getPool(auth(req),id(req));return reply.headers(headers(p)).send(p);});
  app.patch('/api/v1/pools/:poolId',options,async(req,reply)=>{const p=await d.repository.updatePool(auth(req),id(req),poolPatch.parse(req.body),req.headers['if-match']);return reply.headers(headers(p)).send(p);});
  app.get('/api/v1/pools/:poolId/history',options,async(req,reply)=>{const {revision,...result}=await d.repository.history(auth(req),id(req),pageQuery.parse(req.query));return reply.header('x-pool-revision',revision).send({...result,requestId:req.id});});
}
