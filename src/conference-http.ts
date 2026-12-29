import type {FastifyInstance,FastifyRequest} from 'fastify';
import {z} from 'zod';
import {poolId,pageQuery,observedRevision,emptyAction} from './pool-validation.js';
import {cookieDigest} from './access-http.js';
import {poolEtag} from './pools.js';
import type {ConferenceRepository} from './conference.js';
const version=z.string().regex(/^[1-9][0-9]*$/).transform(Number).refine(Number.isSafeInteger);
export async function conferenceRoutes(app:FastifyInstance,d:{repository:ConferenceRepository;clock:()=>Date}){
 const options={bodyLimit:65536,config:{rateLimit:{max:60,timeWindow:60000}}};
 const auth=(req:FastifyRequest)=>({digest:cookieDigest(req.headers.cookie),csrf:typeof req.headers['x-csrf-token']==='string'?req.headers['x-csrf-token']:undefined,now:d.clock(),requestId:req.id});
 const id=(req:FastifyRequest)=>poolId.parse((req.params as {poolId:string}).poolId);
 app.post('/api/v1/pools/:poolId/conference/finalizations',options,async(req,reply)=>{emptyAction.parse(req.body??{});const result=await d.repository.finalizeConference(auth(req),id(req),observedRevision.parse(req.headers['x-pool-revision']));return reply.code(201).header('x-pool-revision',result.revision).send(result.data);});
 app.post('/api/v1/pools/:poolId/conference/reopening',options,async(req,reply)=>{emptyAction.parse(req.body??{});const p=await d.repository.reopenConference(auth(req),id(req),observedRevision.parse(req.headers['x-pool-revision']));return reply.headers({'etag':poolEtag(p),'x-pool-revision':p.revision}).send(p);});
 app.get('/api/v1/pools/:poolId/compositions',options,async(req,reply)=>{const {revision,...result}=await d.repository.listCompositions(auth(req),id(req),pageQuery.parse(req.query));return reply.header('x-pool-revision',revision).send({...result,requestId:req.id});});
 app.get('/api/v1/pools/:poolId/compositions/:version',options,async(req,reply)=>{const result=await d.repository.getComposition(auth(req),id(req),version.parse((req.params as {version:string}).version));return reply.header('x-pool-revision',result.revision).send(result.data);});
}
