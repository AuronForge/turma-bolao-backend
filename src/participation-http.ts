import type {FastifyInstance} from 'fastify';
import type {ParticipationsRepository,Receipt} from './participations.js';
import {receiptSecret,idempotencyKey} from './participation-validation.js';
import {poolId,emptyAction} from './pool-validation.js';
import {renderReceipt} from './receipt-image.js';
import {AppError} from './errors.js';
export async function participationRoutes(app:FastifyInstance,d:{repository:ParticipationsRepository;render?:(r:Receipt)=>Promise<Buffer>}){
 const options={bodyLimit:65536,config:{rateLimit:{max:30,timeWindow:60000}}};
 app.post('/api/v1/public/pools/:publicCode/participations',options,async(req,reply)=>{
  const code=poolId.parse((req.params as {publicCode:string}).publicCode),key=idempotencyKey.parse(req.headers['idempotency-key']),secret=receiptSecret.parse(req.headers['x-receipt-secret']);
  const result=await d.repository.submit(code,key,secret,req.body,req.id);
  return reply.code(result.created?201:200).send(result.receipt);
 });
 app.post('/api/v1/public/pools/:publicCode/receipts/:receiptId/image',options,async(req,reply)=>{
  const p=req.params as {publicCode:string;receiptId:string};emptyAction.parse(req.body??{});
  const receipt=await d.repository.receipt(poolId.parse(p.publicCode),poolId.parse(p.receiptId),receiptSecret.parse(req.headers['x-receipt-secret']));
  let image:Buffer;
  try{image=await (d.render??renderReceipt)(receipt);}catch{throw new AppError(503,'IMAGE_GENERATION_FAILED','O envio está registrado. Não foi possível gerar a imagem; tente gerar novamente.');}
  return reply.type('image/png').header('content-disposition','attachment; filename="comprovante-'+receipt.id+'.png"').send(image);
 });
}
