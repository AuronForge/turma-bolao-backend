import {it,expect} from 'vitest';
import sharp from 'sharp';
import {renderReceipt,receiptMarkup} from '../src/receipt-image.js';
import type {Receipt} from '../src/participations.js';
import {modalities,payloadDigest} from '../src/participation-validation.js';
const receipt=(modality:keyof typeof modalities,games:number):Receipt=>({id:'11111111-1111-4111-8111-111111111111',issuedAt:'2026-12-28T12:00:00Z',participant:{name:'José & Ana <teste>',email:'pessoa@example.test',whatsApp:'(11) 99999-0000'},poolSnapshot:{modality,contestNumber:1234,drawAt:'2026-12-31T22:00:00Z',pricePerGameCents:'1250',sharingRule:'EQUAL_PER_PERSON',maxGamesPerSubmission:10,submissionDeadline:'2026-12-28T15:00:00Z',paymentDeadline:'2026-12-28T16:00:00Z',pixKey:'synthetic@example.test',pixBeneficiary:'Pessoa de teste',organizerWhatsApp:'11999990000',instructions:'Envie a imagem. '.repeat(250)},games:Array.from({length:games},(_,i)=>({id:String(i),numbers:Array.from({length:modalities[modality].count},(_,n)=>n+1+i)})),totalCents:String(games*1250),issuedPaymentStatus:'PENDING'});
it.each(['MEGA_SENA','LOTOFACIL','QUINA'] as const)('renders legible bounded PNGs with one and ten %s games and long instructions',async modality=>{
 for(const games of [1,10]){const r=receipt(modality,games),png=await renderReceipt(r),metadata=await sharp(png).metadata();expect(metadata.format).toBe('png');expect(metadata.width).toBe(1080);expect(metadata.height).toBeGreaterThan(1000);expect(metadata.height).toBeLessThan(15000);expect(png.length).toBeGreaterThan(10000);expect(receiptMarkup(r)).toContain('Jogo '+games+':');}
});
it('escapes all untrusted Pango markup and controls and uses fixed, explicit timezone/exact money',()=>{
 const r=receipt('MEGA_SENA',1);r.participant.name='José & <b> " \'\u0001';r.poolSnapshot.nickname='Turma';r.poolSnapshot.instructions=undefined;r.poolSnapshot.sharingRule='PROPORTIONAL_TO_PAID_GAMES';r.totalCents='999999999999999999';const text=receiptMarkup(r);expect(text).toContain('José &amp; &lt;b&gt; &quot; &apos;�');expect(text).toContain('9.999.999.999.999.999,99');expect(text).toContain('America/Sao_Paulo');expect(text).toContain('Proporcional aos jogos pagos');expect(text).not.toContain('Instruções de pagamento');
});
it('canonicalizes nested object keys while preserving arrays, nulls and primitive values',()=>{expect(payloadDigest({b:[2,null,{d:true,c:'x'}],a:1})).toEqual(payloadDigest({a:1,b:[2,null,{c:'x',d:true}]}));expect(payloadDigest({a:[1,2]})).not.toEqual(payloadDigest({a:[2,1]}));expect(payloadDigest(undefined)).toEqual(payloadDigest(null));});
