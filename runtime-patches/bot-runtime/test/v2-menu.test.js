'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const Module=require('node:module');
const {buildV2MenuText,prepareGroups}=require('../lib/v2-menu');

test('V2 menu follows Raymon category names and lists each command on its own line',()=>{
 const text=buildV2MenuText({name:'RAYMON V2',prefix:'.',commands:[
  {name:'menu',category:'General'},
  {name:'download',category:'Media tools'},
  {name:'restart',category:'Owner controls'},
  {name:'hidden-command',category:'General',hidden:true}
 ]});
 assert.ok(text.startsWith('RAYMON V2'));
 assert.ok(text.includes('╭ V2 CONTROL CENTRE'));
 assert.ok(text.includes('╭ MEDIA & DOWNLOADS'));
 assert.ok(text.includes('╭ GENERAL'));
 assert.ok(text.includes('.restart'));
 assert.ok(text.includes('.download'));
 assert.ok(text.includes('.menu'));
 assert.ok(!text.includes('hidden-command'));
 assert.ok(!text.includes('.menu · .download'));
});

test('V2 menu preserves prefix and category order',()=>{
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

test('V2 sends artwork and complete menu caption in ONE WhatsApp message',async()=>{
 const originalLoad=Module._load,originalExists=fs.existsSync;
 const sent=[],artwork=require('node:path').join(__dirname,'../assets/v2-menu-spiderman.jpg');
 const db={get:(_key,fallback)=>fallback,set:()=>{}};
 try{
  fs.existsSync=function(file){return String(file).includes('v2-menu-')?true:originalExists.call(this,file);};
  Module._load=function(request,parent,isMain){
   if(request==='./commands'&&parent?.filename?.endsWith('/lib/presentation.js'))return {commandMap:new Map([
    ['menu',{name:'menu',category:'General'}],
    ['restart',{name:'restart',category:'Owner controls'}],
    ['download',{name:'download',category:'Media tools'}]
   ])};
   return originalLoad.call(this,request,parent,isMain);
  };
  const {sendList}=require('../lib/presentation');
  const ctx={config:{name:'RAYMON V2',prefix:'.'},prefix:'.',db,jid:'2348000000000@s.whatsapp.net',message:{key:{id:'menu-test'}},sock:{sendMessage:async(_jid,payload)=>{sent.push(payload);}},logger:{}};
  const result=await sendList(ctx,'ignored menu argument');
  assert.equal(result.sent,true);
  assert.equal(sent.length,1);
  assert.deepEqual(sent[0].image,{url:artwork});
  assert.ok(sent[0].caption.startsWith('RAYMON V2'));
  assert.ok(sent[0].caption.includes('V2 CONTROL CENTRE'));
  assert.ok(sent[0].caption.includes('MEDIA & DOWNLOADS'));
  assert.ok(sent[0].caption.length<=1024);
 }finally{
  Module._load=originalLoad;
  fs.existsSync=originalExists;
 }
});

test('every visible V2 command is included and fits in the WhatsApp image caption',()=>{
 const {commandMap}=require('../../../bot-runtime/lib/commands');
 const commands=[...commandMap.values()].filter(command=>!command.hidden);
 const text=buildV2MenuText({name:'RAYMON V2',prefix:'.',commands});
 assert.ok(commands.length>0);
 assert.ok(text.length<=1024,'V2 menu caption is '+text.length+' characters for '+commands.length+' commands; raw names total '+commands.reduce((n,c)=>n+c.name.length,0)+' characters; groups '+prepareGroups(commands).map(([name])=>name).join(', ')+'.');
 for(const command of commands)assert.ok(text.includes('.'+command.name),'Missing command: '+command.name);
});
