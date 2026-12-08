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
 assert.ok(text.includes('╭ V2 CONTROL'));
 assert.ok(text.includes('╭ MEDIA & DL'));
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
 assert.deepEqual(groups.map(([name])=>name),['V2 CONTROL','MEDIA & DL','GENERAL']);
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
  assert.ok(sent[0].caption.includes('V2 CONTROL'));
  assert.ok(sent[0].caption.includes('MEDIA & DL'));
  assert.ok(sent[0].caption.length<=1024);
 }finally{
  Module._load=originalLoad;
  fs.existsSync=originalExists;
 }
});

test('V2 menu builder keeps a representative full command set under WhatsApp caption limit',()=>{
 const commands=[
  ...['say cheese','disable','enable','pair','statusview','statuslike','statusstats','owner','settings','mode','statusreact','setemoji','autoreply','statusexclude','botstats','restart','tagallaccess','delete msg'].map(name=>({name,category:'Owner controls'})),
  ...['updates','updatealerts'].map(name=>({name,category:'Bot information'})),
  ...['translate','ai'].map(name=>({name,category:'AI'})),
  ...['voicefx','quotesticker','poster','caption','songid','vv','sticker','toimage','mediainfo','savestatus','status','gif','movie','music','identify','audio','audioconvert','media','describe','convert','compress','background','edit','imagine','batch','download','mediahelp'].map(name=>({name,category:'Media tools'})),
  ...['menu','help','prefix','ping','uptime','botinfo','groups'].map(name=>({name,category:'General'}))
 ];
 const text=buildV2MenuText({name:'RAYMON V2',prefix:'.',commands});
 assert.ok(text.length<=1024,'V2 menu caption is '+text.length+' characters; WhatsApp image captions allow at most 1024.');
 for(const command of commands)assert.ok(text.includes('.'+command.name),'Missing menu command: '+command.name);
});

test('worker preserves legacy gallery state and routes V2 around legacy split delivery',()=>{
 const worker=require('node:fs').readFileSync(require('node:path').join(__dirname,'../../../worker.js'),'utf8');
 assert.match(worker,/const galleryByDb=new WeakMap\(\)/);
 assert.match(worker,/if\(ctx\.config\?\.name==='RAYMON V2'\)return currentMenu\.execute\(ctx,args\)/);
});
