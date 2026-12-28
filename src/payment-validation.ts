import {z} from 'zod';
const note=z.string().trim().min(1,'Informe uma observação.').max(2000);
export const contactReviewRequest=z.strictObject({observation:note});
export const paymentConfirmationRequest=z.strictObject({fullAmountReceived:z.literal(true,{error:'Confirme o recebimento integral no banco.'}),paidAt:z.iso.datetime({offset:true}).transform(v=>new Date(v).toISOString()),acceptLatePayment:z.boolean().optional()});
export const cancellationRequest=z.strictObject({reason:note,latePaymentRejected:z.boolean().optional()});
export type ContactReviewInput=z.infer<typeof contactReviewRequest>;
export type PaymentInput=z.infer<typeof paymentConfirmationRequest>;
export type CancellationInput=z.infer<typeof cancellationRequest>;
export const participationCursor=z.strictObject({scope:z.string(),issuedAt:z.string().regex(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d{1,6})?$/).refine(v=>z.iso.datetime().safeParse(v.replace(' ','T')+'Z').success),id:z.uuid()});
