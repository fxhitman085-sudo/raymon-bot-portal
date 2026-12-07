const path=require('node:path');
const fs=require('node:fs');
function chunks(value,max=900){const text=String(value??''),parts=[];for(let i=0;i<text.length;i+=max)parts.push(text.slice(i,i+max));return parts;}
const assets={announcement:path.join(__dirname,'../assets/announcements.jpg'),still:path.join(__dirname,'../assets/menu-still.jpg'),animation:path.join(__dirname,'../assets/menu-animation.mp4'),v2:[path.join(__dirname,'../assets/v2-menu-spiderman.jpg'),path.join(__dirname,'../assets/v2-menu-sukuna.jpg'),path.join(__dirname,'../assets/v2-menu-red-eyes.jpg')]};
const lists=new Set(['menu','help','dashboard','settings','groups','groupinfo','botinfo','botstats','status','statusstats','leaderboard']);
const queues=new WeakMap();
const channelLookups=new WeakMap();

async function listChannelContext({sock,config,logger}){
 const invite=/^https:\/\/(?:www\.)?whatsapp\.com\/channel\/([A-Za-z0-9]+)\/?(?:[?#].*)?$/.exec(config?.channelUrl?.trim()||'')?.[1];
 if(!invite||!sock?.newsletterMetadata)return undefined;
 const previous=channelLookups.get(sock);
 if(previous?.invite===invite&&previous.expires>Date.now())return previous.promise;
 const lookup={invite,expires:Infinity};
 lookup.promise=(async()=>{
  let timer;
  try{
   const timeout=new Promise(resolve=>{timer=setTimeout(resolve,2000);});
   const channel=await Promise.race([sock.newsletterMetadata('invite',invite),timeout]);
   if(/^\d+@newsletter$/.test(channel?.id||'')){
    const newsletterName=channel.thread_metadata?.name?.text||channel.name;
    lookup.expires=Date.now()+60*60_000;
    return {isForwarded:true,forwardingScore:1,forwardedNewsletterMessageInfo:{
     newsletterJid:channel.id,...(typeof newsletterName==='string'&&newsletterName?{newsletterName}:{})
    }};
   }
  }catch{
   // Lists remain usable during a WhatsApp channel metadata outage.
  }finally{
   clearTimeout(timer);
  }
  lookup.expires=Date.now()+60_000;
  logger?.warn?.('WhatsApp channel details are unavailable. Sending the list without channel attribution.');
  return undefined;
 })();
 channelLookups.set(sock,lookup);
 return lookup.promise;
}
function noticeParts(text){
 const parts=chunks(String(text),900),caption=parts.shift()||'RAYMON BOT';
 const first=fs.existsSync(assets.announcement)?{image:{url:assets.announcement},caption}:{text:caption};
 return [first,...chunks(parts.join('')).map(text=>({text}))];
}
async function sendNotice(ctx,text){for(const body of noticeParts(text))await ctx.sock.sendMessage(ctx.jid,body);return {ok:true,sent:true};}
function sendList(ctx,text,{target=ctx.jid,mentions=[],artwork=true}={}){
 if(!artwork){
  return listChannelContext(ctx).then(async contextInfo=>{
   const opts=target===ctx.jid&&ctx.message?{quoted:ctx.message}:{};
   await ctx.sock.sendMessage(target,{text,mentions,...(contextInfo?{contextInfo}:{})},opts);
   return {ok:true,sent:true};
  });
 }
 const previous=queues.get(ctx.db)||Promise.resolve();
 const pending=previous.catch(()=>{}).then(async()=>{
  const isV2=ctx.config?.name==='RAYMON V2',caption=String(text)||(isV2?'RAYMON V2':'RAYMON BOT');
  const opts=target===ctx.jid&&ctx.message?{quoted:ctx.message}:{},contextInfo=await listChannelContext(ctx);
  if(isV2){
   const images=assets.v2.filter(file=>fs.existsSync(file));
   const saved=Number(ctx.db.get('presentation.v2.next',0)),index=Number.isInteger(saved)&&saved>=0?saved%Math.max(images.length,1):0;
   const artwork=images.length?images[index]:null;
   if(!artwork)throw new Error('RAYMON V2 menu artwork is missing.');
   const {buildV2MenuText}=require('./v2-menu');
   const {commandMap}=require('./commands');
   const commands=[...commandMap.values()].filter(command=>!command.hidden&&(!command.v2Only||isV2));
   const menuText=buildV2MenuText({name:'RAYMON V2',prefix:ctx.prefix||'.',commands});
   if(menuText.length>1024)throw new Error('RAYMON V2 menu is too long for a single WhatsApp image caption (maximum 1024 characters). Shorten the menu before sending.');
   await ctx.sock.sendMessage(target,{image:{url:artwork},caption:menuText,mentions,...(contextInfo?{contextInfo}:{})},opts);
   if(images.length)ctx.db.set('presentation.v2.next',(index+1)%images.length);
   return {ok:true,sent:true};
  }
  const index=ctx.db.get('presentation.next',0)===1?1:0,file=index?assets.animation:assets.still;
  if(fs.existsSync(file)){
   const body=index?{video:{url:file},gifPlayback:true,mimetype:'video/mp4',seconds:6,width:540,height:304,jpegThumbnail:fs.readFileSync(path.join(__dirname,'../assets/menu-animation-thumb.jpg')),caption,mentions}:{image:{url:file},caption,mentions};
   await ctx.sock.sendMessage(target,contextInfo?{...body,contextInfo}:body,opts);
   ctx.db.set('presentation.next',index?0:1);
  }else await ctx.sock.sendMessage(target,{text:caption,mentions,...(contextInfo?{contextInfo}:{})},opts);
  return {ok:true,sent:true};
 });
 queues.set(ctx.db,pending);return pending;
}
module.exports={assets,lists,listChannelContext,noticeParts,sendList,sendNotice};
