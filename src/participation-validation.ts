import {createHash} from 'node:crypto';
import {z} from 'zod';
import {normalizedEmail} from './validation.js';
import {phone} from './pool-validation.js';
import {AppError} from './errors.js';
export const receiptSecret=z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const idempotencyKey=z.uuid().refine(v=>v[14]==='4','Use uma chave UUID v4.').transform(v=>v.toLowerCase());
export const participationRequest=z.strictObject({
 participant:z.strictObject({name:z.string().min(1).max(120).refine(v=>v.trim().length>0),whatsApp:z.string().max(32).pipe(phone),email:normalizedEmail}),
 games:z.array(z.strictObject({numbers:z.array(z.number().int().min(1).max(80)).min(5).max(15)})).min(1).max(10)
});
export const modalities={MEGA_SENA:{count:6,max:60,label:'Mega-Sena'},LOTOFACIL:{count:15,max:25,label:'Lotofácil'},QUINA:{count:5,max:80,label:'Quina'}} as const;
export function validatedGames(games:{numbers:number[]}[],modality:keyof typeof modalities,limit:number){
 const rule=modalities[modality];
 if(games.length>limit)throw new AppError(422,'VALIDATION_ERROR','Este bolão permite até '+limit+' jogos por envio.');
 const canonical=games.map((g,index)=>{
  if(g.numbers.length!==rule.count||new Set(g.numbers).size!==rule.count||g.numbers.some(n=>n>rule.max))throw new AppError(422,'VALIDATION_ERROR','Revise as dezenas do jogo '+(index+1)+': '+rule.count+' números distintos, de 1 a '+rule.max+'.');
  return [...g.numbers].sort((a,b)=>a-b).map(n=>String(n).padStart(2,'0')).join('-');
 });
 if(new Set(canonical).size!==canonical.length)throw new AppError(409,'DUPLICATE_GAME','Há jogos repetidos neste envio. A ordem das dezenas não muda a combinação.');
 return canonical;
}
// Version 1 sorts object keys only. Array order and all original strings remain significant.
function canonicalJson(value:unknown):string{
 if(Array.isArray(value))return '['+value.map(canonicalJson).join(',')+']';
 if(value!==null&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonicalJson((value as Record<string,unknown>)[k])).join(',')+'}';
 return JSON.stringify(value)??'null';
}
export const payloadDigest=(body:unknown)=>createHash('sha256').update('v1\n'+canonicalJson(body)).digest();
