'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const sharp=require('sharp');
const {renderV2Menu}=require('../lib/v2-menu');
test('V2 menu renders one complete PNG with artwork and categorized commands',async()=>{
 const artwork=await sharp({create:{width:32,height:24,channels:3,background:'#182b3c'}}).jpeg().toBuffer();
 const image=await renderV2Menu({name:'RAYMON V2',aiName:'Zimmy',prefix:'.',commands:[{name:'menu',category:'General',description:'Open the command menu'},{name:'download',category:'Media tools',description:'Download public social media'}],artwork});
 const metadata=await sharp(image).metadata();
 assert.equal(metadata.format,'png');
 assert.equal(metadata.width,1080);
 assert.ok(metadata.height>=900);
 assert.ok(image.length>1000);
});

test('V2 menu sends artwork and command list in exactly one WhatsApp message',async()=>{
 const {sendList}=require('../../../bot-runtime/lib/presentation');
 const sent=[];
 const db={get:(_key,fallback)=>fallback,set:()=>{}};
 const ctx={config:{name:'RAYMON V2',prefix:'.'},prefix:'.',ai:{aiName:'Zimmy'},db,jid:'2348000000000@s.whatsapp.net',message:{key:{id:'menu-test'}},sock:{sendMessage:async(_jid,payload)=>{sent.push(payload);}},logger:{}};
 const result=await sendList(ctx,'*RAYMON V2 — COMMAND MENU*\\n. ping');
 assert.equal(result.sent,true);
 assert.equal(sent.length,1);
 assert.ok(Buffer.isBuffer(sent[0].image));
 assert.match(sent[0].caption,/RAYMON V2/);
});
