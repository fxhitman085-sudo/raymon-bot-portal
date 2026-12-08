'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const Module=require('node:module');
const {buildV2MenuText,prepareGroups}=require('../lib/v2-menu');

test('V2 menu is readable caption text with separate category sections',()=>{
 const text=buildV2MenuText({name:'RAYMON V2',prefix:'.',commands:[
  {name:'menu',category:'General'},
  {name:'download',category:'Media tools'},
  {name:'restart',category:'Owner controls'},
  {name:'hidden-command',category:'General',hidden:true}
 ]});
 assert.match(text,/RAYMON V2 — COMMAND MENU/);
 assert.match(text,/V2 CONTROL CENTRE/);
 assert.match(text,/MEDIA & DOWNLOADS/);
 assert.match(text,/GENERAL/);
 assert.ok(text.includes('.download'));\n assert.match(text,/╭──〈 MEDIA & DOWNLOADS 〉[\\s\\S]*│ \\.download[\\s\\S]*╰/);\n assert.doesNotMatch(text,/\\.menu\\s+·\\s+\\.download/);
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

test('V2 sends artwork and the complete menu caption in ONE WhatsApp message',async()=>{
 const originalLoad=Module._load,originalExists=fs.existsSync,originalRead=fs.readFileSync;
 const sent=[],artwork=require('node:path').join(__dirname,'../assets/v2-menu-spiderman.jpg');
 const db={get:(_key,fallback)=>fallback,set:()=>{}};
 try{
  fs.existsSync=function(file){return String(file).includes('v2-menu-')?true:originalExists.call(this,file);};
  fs.readFileSync=function(file,...args){return String(file).includes('v2-menu-')?Buffer.from('test artwork'):originalRead.call(this,file,...args);};
  Module._load=function(request,parent,isMain){
   if(request==='./commands'&&parent?.filename?.endsWith('/lib/presentation.js'))return {commandMap:new Map([
    ['menu',{name:'menu',category:'General'}],
    ['restart',{name:'restart',category:'Owner controls'}],
    ['download',{name:'download',category:'Media tools'}]
   ])};
   return originalLoad.call(this,request,parent,isMain);
  };
  const {sendList}=require('../lib/presentation');
  const ctx={config:{name:'RAYMON V2',prefix:'.'},prefix:'.',ai:{aiName:'Zimmy'},db,jid:'2348000000000@s.whatsapp.net',message:{key:{id:'menu-test'}},sock:{sendMessage:async(_jid,payload)=>{sent.push(payload);}},logger:{}};
  const result=await sendList(ctx,'ignored menu argument');
  assert.equal(result.sent,true);
  assert.equal(sent.length,1);
  assert.deepEqual(sent[0].image,{url:artwork});
  assert.match(sent[0].caption,/RAYMON V2 • COMMAND MENU/);
  assert.match(sent[0].caption,/V2 CONTROL CENTRE/);
  assert.match(sent[0].caption,/MEDIA & DOWNLOADS/);
  assert.equal(sent[0].caption.length<=1024,true);
 }finally{
  Module._load=originalLoad;
  fs.existsSync=originalExists;
  fs.readFileSync=originalRead;
 }
});

test('all visible V2 commands fit in the single WhatsApp image caption',()=>{
 const {commandMap}=require('../lib/commands');
 const commands=[...commandMap.values()].filter(command=>!command.hidden&&(!command.v2Only||true));
 const text=buildV2MenuText({name:'RAYMON V2',prefix:'.',commands});
 assert.ok(commands.length>0);
 assert.ok(text.length<=1024,'V2 menu caption is '+text.length+' characters; WhatsApp image captions allow at most 1024.');
 for(const command of commands)assert.ok(text.includes('.'+command.name),'Missing V2 menu command: '+command.name);
});
