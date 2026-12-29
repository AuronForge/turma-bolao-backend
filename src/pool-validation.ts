import {z} from 'zod';
import {AppError} from './errors.js';
const instant=z.iso.datetime({offset:true}).transform(v=>new Date(v).toISOString());
export const phoneDigits=(v:string)=>v.replace(/\D/g,'');
export const phone=z.string().trim().min(8).max(32).refine(v=>{
  if(!/^\+?[0-9\s().-]+$/.test(v))return false;
  const digits=phoneDigits(v),national=digits.length>11&&digits.startsWith('55')?digits.slice(2):digits;
  return /^[1-9][0-9][2-9][0-9]{7,8}$/.test(national);
},'Informe um WhatsApp com DDD válido.');
export const poolConfiguration=z.strictObject({
  modality:z.enum(['MEGA_SENA','LOTOFACIL','QUINA']).optional(),
  contestNumber:z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  drawAt:instant.optional(),nickname:z.string().trim().max(120).optional(),
  description:z.string().trim().max(2000).optional(),instructions:z.string().trim().max(4000).optional(),
  pricePerGameCents:z.string().regex(/^[1-9][0-9]{0,17}$/).optional(),
  sharingRule:z.enum(['EQUAL_PER_PERSON','PROPORTIONAL_TO_PAID_GAMES']).optional(),
  maxGamesPerSubmission:z.number().int().min(1).max(10).optional(),
  submissionDeadline:instant.optional(),paymentDeadline:instant.optional(),
  pixKey:z.string().trim().min(1).max(254).optional(),pixBeneficiary:z.string().trim().min(1).max(120).optional(),
  organizerWhatsApp:phone.optional()
});
export const completePoolConfiguration=poolConfiguration.required({modality:true,contestNumber:true,drawAt:true,pricePerGameCents:true,sharingRule:true,maxGamesPerSubmission:true,submissionDeadline:true,paymentDeadline:true,pixKey:true,pixBeneficiary:true,organizerWhatsApp:true});
export type CompletePoolConfiguration=z.infer<typeof completePoolConfiguration>;
export const observedRevision=z.string().regex(/^[1-9][0-9]*$/).transform(Number).refine(Number.isSafeInteger);
export const emptyAction=z.strictObject({});
export type PoolConfiguration=z.infer<typeof poolConfiguration>;
export const poolPatch=poolConfiguration.refine(v=>Object.keys(v).length>0,'Informe ao menos um campo para alterar.');
export const pageQuery=z.strictObject({limit:z.coerce.number().int().min(1).max(100).default(20),cursor:z.string().min(1).max(512).optional()});
export const poolId=z.uuid().transform(value=>value.toLowerCase());
export function checkDeadlines(c:PoolConfiguration){
  if((c.submissionDeadline&&c.paymentDeadline&&Date.parse(c.submissionDeadline)>Date.parse(c.paymentDeadline)) || (c.paymentDeadline&&c.drawAt&&Date.parse(c.paymentDeadline)>=Date.parse(c.drawAt)))throw new AppError(422,'INVALID_DEADLINES','Os prazos devem respeitar: envios até o pagamento, e pagamento antes do sorteio.');
}
