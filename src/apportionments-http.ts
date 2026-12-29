import type {FastifyInstance,FastifyRequest} from 'fastify';
import {poolId,pageQuery,observedRevision} from './pool-validation.js';
import {cookieDigest} from './access-http.js';
import {apportionmentRequest,type ApportionmentsRepository} from './apportionments.js';
export async function apportionmentRoutes(app:FastifyInstance,d:{repository:ApportionmentsRepository;clock:()=>Date}){
 const options={bodyLimit:65536,config:{rateLimit:{max:60,timeWindow:60000}}};
 const auth=(req:FastifyRequest)=>({digest:cookieDigest(req.headers.cookie),csrf:typeof req.headers['x-csrf-token']==='string'?req.headers['x-csrf-token']:undefined,now:d.clock(),requestId:req.id});
 const id=(req:FastifyRequest)=>poolId.parse((req.params as {poolId:string}).poolId);
 app.post('/api/v1/pools/:poolId/apportionments',options,async(req,reply)=>{const result=await d.repository.createApportionment(auth(req),id(req),observedRevision.parse(req.headers['x-pool-revision']),apportionmentRequest.parse(req.body));return reply.code(201).header('x-pool-revision',result.revision).send(result.data);});
 app.get('/api/v1/pools/:poolId/apportionments',options,async(req,reply)=>{const {revision,...data}=await d.repository.listApportionments(auth(req),id(req),pageQuery.parse(req.query));return reply.header('x-pool-revision',revision).send({...data,requestId:req.id});});
 app.get('/api/v1/pools/:poolId/apportionments/:apportionmentId',options,async(req,reply)=>{const result=await d.repository.getApportionment(auth(req),id(req),poolId.parse((req.params as {apportionmentId:string}).apportionmentId));return reply.header('x-pool-revision',result.revision).send(result.data);});
}
