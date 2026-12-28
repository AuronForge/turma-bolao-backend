import { z } from 'zod';
export const normalizedEmail = z.preprocess(v => typeof v === 'string' ? v.trim().toLowerCase() : v, z.email().max(254));
const password = z.string().superRefine((value, ctx) => {
  if (Array.from(value).length < 8 || Array.from(value).length > 64 ||
      !/\p{Lu}/u.test(value) || !/[0-9]/.test(value) ||
      !/[\u0021-\u002f\u003a-\u0040\u005b-\u0060\u007b-\u007e]/.test(value)) {
    ctx.addIssue({code:'custom',message:'Use de 8 a 64 caracteres, com maiúscula, número e caractere especial.'});
  }
});
export const registration = z.strictObject({
  name:z.string().trim().min(1).max(120), email:normalizedEmail,
  password, passwordConfirmation:z.string()
}).superRefine((value, ctx) => {
  if (value.password !== value.passwordConfirmation) ctx.addIssue({code:'custom',path:['passwordConfirmation'],message:'As senhas devem ser iguais.'});
});
export const emailRequest = z.strictObject({email:normalizedEmail});
export const activation = z.strictObject({token:z.string().regex(/^[A-Za-z0-9_-]{43}$/)});
export type Registration = z.infer<typeof registration>;

export const login = z.strictObject({email:normalizedEmail,password:z.string().min(1).refine(v=>Array.from(v).length<=64)});
export const passwordReset = z.strictObject({token:activation.shape.token,password,passwordConfirmation:z.string()}).superRefine((v,c)=>{if(v.password!==v.passwordConfirmation)c.addIssue({code:'custom',path:['passwordConfirmation'],message:'As senhas devem ser iguais.'});});
