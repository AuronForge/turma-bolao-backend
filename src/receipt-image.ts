import sharp from 'sharp';
import type {Receipt} from './participations.js';
import {modalities} from './participation-validation.js';
const escape=(value:string)=>Array.from(value,c=>c.charCodeAt(0)<32&&!['\t','\n','\r'].includes(c)?'�':c).join('').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!));
const instant=(value:string)=>new Date(value).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'});
const money=(value:string)=>{const n=BigInt(value);return 'R$ '+(n/100n).toLocaleString('pt-BR')+','+(n%100n).toString().padStart(2,'0');};
export function receiptMarkup(r:Receipt){
 const p=r.poolSnapshot,lines=[
  '<span font_desc="DejaVu Sans Bold 42" foreground="#075e50">TurmaBolão</span>',
  '<b>Comprovante de participação</b>',
  '<b>Aguardando confirmação de pagamento</b>',
  '', 'Identificador: '+escape(r.id.toUpperCase()), 'Emitido em: '+instant(r.issuedAt),
  'Horários: America/Sao_Paulo', '',
  '<b>'+escape(p.nickname||'Bolão da turma')+'</b>',
  modalities[p.modality].label+' · Concurso '+p.contestNumber,
  'Sorteio: '+instant(p.drawAt), '', '<b>Participante</b>',
  escape(r.participant.name.trim()),escape(r.participant.email.trim()),escape(r.participant.whatsApp), '', '<b>Jogos registrados</b>',
  ...r.games.map((g,i)=>'Jogo '+(i+1)+': '+g.numbers.map(n=>String(n).padStart(2,'0')).join(' ')), '',
  'Preço por jogo: '+money(p.pricePerGameCents), '<b>Total: '+money(r.totalCents)+'</b>',
  'Rateio: '+(p.sharingRule==='EQUAL_PER_PERSON'?'Igual por pessoa confirmada':'Proporcional aos jogos pagos'), '',
  '<b>Pagamento via Pix</b>','Chave: '+escape(p.pixKey),'Favorecido: '+escape(p.pixBeneficiary),
  'Prazo de pagamento: '+instant(p.paymentDeadline),'Prazo de envio: '+instant(p.submissionDeadline),
  ...(p.instructions?['','<b>Instruções de pagamento</b>',escape(p.instructions)]:[]), '',
  'Encaminhe esta imagem ao organizador junto ao comprovante de pagamento.',
  'Este registro não confirma pagamento nem substitui o recibo oficial da loteria.'
 ];
 return '<span insert_hyphens="false">'+lines.join('\n')+'</span>';
}
export async function renderReceipt(r:Receipt):Promise<Buffer>{
 const text=await sharp({text:{text:receiptMarkup(r),font:'DejaVu Sans 30',width:1000,rgba:true,spacing:10,wrap:'word-char'}}).png().toBuffer({resolveWithObject:true});
 return sharp({create:{width:1080,height:text.info.height+80,channels:4,background:'#ffffff'}}).composite([{input:text.data,left:40,top:40}]).png().toBuffer();
}
