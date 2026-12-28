import type {FastifyInstance,FastifyRequest} from 'fastify';
import {poolId,pageQuery,observedRevision} from './pool-validation.js';
import {cookieDigest} from './access-http.js';
import {contactReviewRequest,paymentConfirmationRequest,cancellationRequest} from './payment-validation.js';
import type {PaymentsRepository} from './payments.js';
export async function paymentRoutes(app:FastifyInstance,d:{repository:PaymentsRepository;clock:()=>Date}){
 const options={bodyLimit:65536,config:{rateLimit:{max:60,timeWindow:60000}}};
 const auth=(req:FastifyRequest)=>({digest:cookieDigest(req.headers.cookie),csrf:typeof req.headers['x-csrf-token']==='string'?req.headers['x-csrf-token']:undefined,now:d.clock(),requestId:req.id});
 const ids=(req:FastifyRequest)=>{const p=req.params as {poolId:string;receiptId:string};return {pool:poolId.parse(p.poolId),receipt:poolId.parse(p.receiptId)};};
 app.get('/api/v1/pools/:poolId/participations',options,async(req,reply)=>{const id=poolId.parse((req.params as {poolId:string}).poolId),result=await d.repository.listParticipations(auth(req),id,pageQuery.parse(req.query));return reply.header('x-pool-revision',result.poolRevision).send({...result,requestId:req.id});});
 app.get('/api/v1/pools/:poolId/participations/:receiptId',options,async(req,reply)=>{const p=ids(req),result=await d.repository.getParticipation(auth(req),p.pool,p.receipt);return reply.header('x-pool-revision',result.revision).send(result.data);});
 for(const action of ['contact-review','payment-confirmation','cancellation'] as const)app.post('/api/v1/pools/:poolId/participations/:receiptId/'+action,options,async(req,reply)=>{
  const p=ids(req),revision=observedRevision.parse(req.headers['x-pool-revision']);
  const result=action==='contact-review'?await d.repository.reviewContact(auth(req),p.pool,p.receipt,revision,contactReviewRequest.parse(req.body)):action==='payment-confirmation'?await d.repository.confirmPayment(auth(req),p.pool,p.receipt,revision,paymentConfirmationRequest.parse(req.body)):await d.repository.cancelParticipation(auth(req),p.pool,p.receipt,revision,cancellationRequest.parse(req.body));
  return reply.header('x-pool-revision',result.revision).send(result.data);
 });
}
