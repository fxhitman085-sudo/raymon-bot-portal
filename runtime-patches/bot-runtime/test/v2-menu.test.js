'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {buildV2MenuText,prepareGroups}=require('../lib/v2-menu');

test('V2 menu is real WhatsApp text with separate readable category sections',()=>{
 const text=buildV2MenuText({name:'RAYMON V2',prefix:'.',commands:[
  {name:'menu',category:'General'},
  {name:'download',category:'Media tools'},
  {name:'restart',category:'Owner controls'},
  {name:'hidden-command',category:'General',hidden:true}
 ]});
 assert.match(text,/RAYMON V2 • COMMAND MENU/);
 assert.match(text,/V2 CONTROL CENTRE/);
 assert.match(text,/MEDIA & DOWNLOADS/);
 assert.match(text,/GENERAL/);
 assert.match(text,/│ \.download/);
 assert.doesNotMatch(text,/hidden-command/);
});

test('V2 menu preserves configured prefix and category ordering',()=>{
 const groups=prepareGroups([
  {name:'menu',category:'General'},
  {name:'restart',category:'Owner controls'},
  {name:'download',category:'Media tools'},
  {name:'hidden-command',category:'General',hidden:true}
 ],'.');
 assert.deepEqual(groups.map(([name])=>name),['V2 CONTROL CENTRE','MEDIA & DOWNLOADS','GENERAL']);
 assert.deepEqual(groups[0][1],['.restart']);
 assert.deepEqual(groups[1][1],['.download']);
 assert.deepEqual(groups[2][1],['.menu']);
});

test('V2 sends the original artwork image followed by a separate text menu',async()=>{
 const {sendList}=require('../lib/presentation');
 const sent=[];
 const db={get:(_key,fallback)=>fallback,set:()=>{}};
 const artwork=path.join(__dirname,'../assets/v2-menu-spiderman.jpg');
 assert.ok(fs.existsSync(artwork),'V2 artwork asset must exist');
 const ctx={config:{name:'RAYMON V2',prefix:'.'},prefix:'.',ai:{aiName:'Zimmy'},db,jid:'2348000000000@s.whatsapp.net',message:{key:{id:'menu-test'}},sock:{sendMessage:async(_jid,payload)=>{sent.push(payload);}},logger:{}};
 const result=await sendList(ctx,'ignored menu argument');
 assert.equal(result.sent,true);
 assert.equal(sent.length,2);
 assert.deepEqual(sent[0].image,{url:artwork});
 assert.equal(sent[0].caption,'RAYMON V2 • COMMAND MENU');
 assert.equal(typeof sent[1].text,'string');
 assert.match(sent[1].text,/V2 CONTROL CENTRE/);
 assert.match(sent[1].text,/MEDIA & DOWNLOADS/);
});
