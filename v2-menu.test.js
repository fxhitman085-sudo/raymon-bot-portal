'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {deliverV2Menu}=require('./worker');

function context({sendMessage,db={}}={}){
 const sent=[];
 return {
  sent,
  ctx:{
   config:{name:'RAYMON V2',prefix:'.'},
   prefix:'.',
   jid:'2348000000000@s.whatsapp.net',
   db,
   message:{key:{remoteJid:'2348000000000@s.whatsapp.net',id:'menu-test'}},
   sock:{sendMessage:async(...args)=>{sent.push(args);return sendMessage?sendMessage(...args):{};}},
   logger:{warn(){}}
  }
 };
}

test('V2 menu sends artwork and command list as separate messages and safely chunks long text',async()=>{
 const db={};
 const {ctx,sent}=context({db});
 const gallery=new Map([[db,{mode:'fixed',images:[Buffer.from('v2-artwork')]}]]);
 await deliverV2Menu(ctx,{galleryStore:gallery,helpTextFn:()=>'.menu\n'+'.ping\n'.repeat(2200)});
 assert.equal(sent[0][0],ctx.jid);
 assert.deepEqual(Object.keys(sent[0][1]),['image']);
 assert.deepEqual(sent[0][1].image,Buffer.from('v2-artwork'));
 assert.equal(sent[1][1].text.length,3500);
 assert.equal(sent[2][1].text.length>0,true);
 assert.equal(sent[1][2].quoted,ctx.message);
 assert.deepEqual(sent[2][2],{});
 assert.ok(sent.every(call=>!Object.hasOwn(call[1],'caption')));
});

test('V2 menu still sends its text if artwork delivery fails',async()=>{
 const {ctx,sent}=context({sendMessage:async(_jid,payload)=>{if(payload.image)throw Error('image rejected');}});
 const result=await deliverV2Menu(ctx,{galleryStore:new Map(),helpTextFn:()=>'.ping'});
 assert.equal(result.ok,true);
 assert.equal(sent.length,2);
 assert.ok(sent[0][1].image);
 assert.match(sent[1][1].text,/RAYMON V2/);
 assert.match(sent[1][1].text,/\.ping/);
});
