'use strict';

const fs=require('node:fs/promises');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const sharp=require('sharp');
const {downloadContentFromMessage}=require('@whiskeysockets/baileys');

const MB=1024*1024,MAX_IMAGE=12*MB,MAX_VIDEO=35*MB,MAX_BATCH=5,MAX_BATCH_BYTES=30*MB;
const jobs=new Map(),batches=new Map(),downloadHistory=new Map(),downloadQueues=new Map(),downloadWorkers=new Map();
const cmd=(name,description,usage,execute)=>({name,description,usage:String(usage||'').replace(/^,/ ,'.'),category:'Media tools',prefixOnly:true,v2Only:true,execute});
const fail=message=>({ok:false,message});
const who=ctx=>String(ctx.senderNumber||ctx.sender||ctx.senderJid||ctx.jid||'unknown');
const prefix=ctx=>ctx.prefix||ctx.config.prefix||'.';
function unwrap(message){
 let m=message;
 for(let i=0;m&&i<8;i++){
  if(m.viewOnceMessage||m.viewOnceMessageV2||m.viewOnceMessageV2Extension)throw Error('View-once media is not supported.');
  const next=m.ephemeralMessage?.message;
  if(next){m=next;continue;}
  return m;
 }
 return null;
}
function quoted(ctx){
 const m=unwrap(ctx.quoted?.message||ctx.quotedMessage);
 if(!m)return null;
 for(const [key,type] of [['imageMessage','image'],['videoMessage','video'],['audioMessage','audio'],['documentMessage','document'],['stickerMessage','sticker']]){
  if(m[key])return {message:m[key],type};
 }
 return null;
}
async function readMedia(media,limit){
 if(Number(media.message.fileLength)>limit)throw Error('This file is larger than the limit for this tool.');
 const stream=await downloadContentFromMessage(media.message,media.type);
 const chunks=[];let size=0;
 for await(const chunk of stream){size+=chunk.length;if(size>limit)throw Error('This file is larger than the limit for this tool.');chunks.push(chunk);}
 if(!size)throw Error('WhatsApp returned an empty media file.');
 return Buffer.concat(chunks);
}
async function temp(ctx,ext){
 const dir=path.resolve(ctx.config.tempDir||path.join(process.cwd(),'tmp'));
 await fs.mkdir(dir,{recursive:true,mode:0o700});
 return path.join(dir,'v2-'+process.pid+'-'+randomUUID()+'.'+ext);
}
function run(program,args,timeout=90000){
 return new Promise((resolve,reject)=>{
  const child=spawn(program,args,{stdio:['ignore','ignore','pipe']});
  let stderr='',settled=false;
  const timer=setTimeout(()=>{child.kill('SIGKILL');},timeout);
  child.stderr.on('data',chunk=>{stderr=(stderr+chunk.toString()).slice(-900);});
  child.once('error',error=>{if(settled)return;settled=true;clearTimeout(timer);reject(error.code==='ENOENT'?Error(program+' is not installed on this host.'):error);});
  child.once('close',(code,signal)=>{if(settled)return;settled=true;clearTimeout(timer);if(code===0)resolve();else reject(Error(program+' failed'+(signal?' ('+signal+')':'')+': '+stderr.slice(-700)));});
 });
}
function runCapture(program,args,timeout=60000){
 return new Promise((resolve,reject)=>{
  const child=spawn(program,args,{stdio:['ignore','pipe','pipe']});
  let stdout='',stderr='',overflow=false,settled=false;
  const timer=setTimeout(()=>child.kill('SIGKILL'),timeout);
  child.stdout.on('data',chunk=>{stdout+=chunk.toString();if(stdout.length>2*1024*1024){overflow=true;child.kill('SIGKILL');}});
  child.stderr.on('data',chunk=>{stderr=(stderr+chunk.toString()).slice(-1200);});
  child.once('error',error=>{if(settled)return;settled=true;clearTimeout(timer);reject(error.code==='ENOENT'?Error(program+' is not installed on this host.'):error);});
  child.once('close',code=>{if(settled)return;settled=true;clearTimeout(timer);if(code===0&&!overflow)resolve(stdout.trim());else reject(Error(overflow?'Downloader metadata was too large.':program+' failed: '+stderr.slice(-700)));});
 });
}
async function send(ctx,payload){
 await ctx.sock.sendMessage(ctx.jid,payload,{quoted:ctx.message});
 return {ok:true,sent:true};
}
function mimeExt(format){
 return ({jpg:'jpg',jpeg:'jpg',png:'png',webp:'webp',mp4:'mp4',mp3:'mp3',ogg:'ogg'})[format]||format;
}
async function imageConvert(input,format,quality=82){
 const image=sharp(input,{limitInputPixels:40_000_000}).rotate();
 if(format==='jpg'||format==='jpeg')return image.flatten({background:'#ffffff'}).jpeg({quality,mozjpeg:true}).toBuffer();
 if(format==='png')return image.png({compressionLevel:9}).toBuffer();
 if(format==='webp')return image.webp({quality,effort:4}).toBuffer();
 throw Error('Choose jpg, png, or webp for image conversion.');
}
async function imageInfo(input){
 const m=await sharp(input,{limitInputPixels:40_000_000}).metadata();
 return {format:m.format||'unknown',width:m.width||0,height:m.height||0,channels:m.channels||0,hasAlpha:!!m.hasAlpha,size:input.length};
}
function safePrompt(text,max=500){return String(text||'').replace(/[\u0000-\u001f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);}
async function falImage(ctx,model,input,prompt,usageKind){
 const key=process.env.FAL_KEY||process.env.FAL_API_KEY;
 if(!key)throw Error('AI image tools are not enabled yet. The Founder must configure FAL_KEY on the bot runtime.');
 const dataUri='data:image/jpeg;base64,'+(await sharp(input,{limitInputPixels:40_000_000}).rotate().jpeg({quality:88}).toBuffer()).toString('base64');
 const response=await fetch('https://fal.run/'+model,{method:'POST',headers:{Authorization:'Key '+key,'Content-Type':'application/json'},body:JSON.stringify(model==='fal-ai/bria/background/replace'?{image_url:dataUri,bg_prompt:prompt,refine_prompt:true,fast:true,num_images:1}:{image_url:dataUri,prompt,num_images:1,output_format:'jpeg',enable_safety_checker:true}),signal:AbortSignal.timeout(90000)});
 const result=await response.json().catch(()=>({}));
 if(!response.ok)throw Error(result.detail||result.error||'Image provider request failed ('+response.status+').');
 const item=result.images?.[0]||result.image;
 if(!item?.url)throw Error('The image provider returned no output image.');
 const outUrl=new URL(item.url);
 if(outUrl.protocol!=='https:'||!['fal.media','v3.fal.media','v3b.fal.media','storage.googleapis.com'].includes(outUrl.hostname))throw Error('The image provider returned an untrusted output location.');
 const file=await fetch(outUrl,{signal:AbortSignal.timeout(30000)});
 if(!file.ok)throw Error('Could not retrieve the generated image.');
 const bytes=Buffer.from(await file.arrayBuffer());
 if(bytes.length>MAX_IMAGE)throw Error('The generated image exceeds the WhatsApp delivery limit.');
 if(!bytes.length)throw Error('The image provider returned an empty file.');
 await ctx.ai?.onUsage?.(usageKind);
 return bytes;
}
async function falGenerate(ctx,prompt){
 const key=process.env.FAL_KEY||process.env.FAL_API_KEY;
 if(!key)throw Error('AI image generation is not enabled yet. The Founder must configure FAL_KEY on the bot runtime.');
 const response=await fetch('https://fal.run/fal-ai/flux-pro/kontext/text-to-image',{method:'POST',headers:{Authorization:'Key '+key,'Content-Type':'application/json'},body:JSON.stringify({prompt,num_images:1,output_format:'jpeg',enable_safety_checker:true}),signal:AbortSignal.timeout(90000)});
 const result=await response.json().catch(()=>({}));
 if(!response.ok)throw Error(result.detail||result.error||'Image generation failed ('+response.status+').');
 const item=result.images?.[0];if(!item?.url)throw Error('The image provider returned no generated image.');
 const url=new URL(item.url);if(url.protocol!=='https:'||!['fal.media','v3.fal.media','v3b.fal.media','storage.googleapis.com'].includes(url.hostname))throw Error('The image provider returned an untrusted output location.');
 const download=await fetch(url,{signal:AbortSignal.timeout(30000)});if(!download.ok)throw Error('Could not retrieve the generated image.');
 const bytes=Buffer.from(await download.arrayBuffer());if(!bytes.length||bytes.length>MAX_IMAGE)throw Error('Generated image is empty or too large.');
 await ctx.ai?.onUsage?.('image_generation');return bytes;
}
async function performDownload(ctx,detected,quality,format){
 const base=path.resolve(ctx.config.tempDir||path.join(process.cwd(),'tmp'));
 await fs.mkdir(base,{recursive:true,mode:0o700});
 const dir=await fs.mkdtemp(path.join(base,'v2-download-'));
 try{
  const output=path.join(dir,'%(id)s.%(ext)s');
  const selector=quality==='low'?'worst[ext=mp4]/worst':quality==='high'?'bestvideo[height<=1080]+bestaudio/best[height<=1080]/best':'bestvideo[height<=720]+bestaudio/best[height<=720]/best';
  const args=['--no-warnings','--no-progress','--no-playlist','--no-part','--no-mtime','--restrict-filenames','--socket-timeout','25','--retries','2','--fragment-retries','2','--extractor-retries','2','--max-filesize','35M','--merge-output-format','mp4','--output',output,'--format',selector,detected.url];
  await run('yt-dlp',args,120000);
  const names=await fs.readdir(dir);
  const file=names.find(name=>/\\.(mp4|m4v|mov|webm|jpg|jpeg|png|webp)$/i.test(name));
  if(!file)throw Error('No supported public media file was returned. The post may be private, removed or temporarily unavailable.');
  const full=path.join(dir,file),stat=await fs.stat(full);
  if(!stat.isFile()||stat.size>MAX_VIDEO)throw Error('The downloaded file exceeds the 35 MB WhatsApp delivery limit.');
  let bytes=await fs.readFile(full),ext=path.extname(file).toLowerCase();
  if(['.jpg','.jpeg','.png','.webp'].includes(ext)){
   if(format==='audio')throw Error('This post contains a photo, not an audio track.');
   await ctx.sock.sendMessage(ctx.jid,{image:bytes,caption:'Downloaded public '+detected.platform+' media • RAYMON V2'},{quoted:ctx.message});
  }else if(format==='audio'){
   const target=path.join(dir,'audio.mp3');
   await run('ffmpeg',['-nostdin','-y','-threads','1','-i',full,'-vn','-c:a','libmp3lame','-b:a','128k',target],60000);
   bytes=await fs.readFile(target);if(bytes.length>MAX_VIDEO)throw Error('The extracted audio exceeds the WhatsApp send limit.');
   await ctx.sock.sendMessage(ctx.jid,{audio:bytes,mimetype:'audio/mpeg',fileName:'raymon-audio.mp3'},{quoted:ctx.message});
  }else{
   if(ext!=='.mp4'){
    const target=path.join(dir,'video.mp4');
    await run('ffmpeg',['-nostdin','-y','-threads','1','-i',full,'-c:v','libx264','-preset','veryfast','-crf','28','-c:a','aac','-b:a','96k','-movflags','+faststart',target],90000);
    bytes=await fs.readFile(target);
   }
   if(bytes.length>MAX_VIDEO)throw Error('The video exceeds the 35 MB WhatsApp send limit.');
   await ctx.sock.sendMessage(ctx.jid,{video:bytes,mimetype:'video/mp4',caption:'Downloaded public '+detected.platform+' media • RAYMON V2'},{quoted:ctx.message});
  }
  const history=downloadHistory.get(who(ctx))||[];
  history.push({platform:detected.platform,title:detected.platform+' media',url:detected.url,at:Date.now()});
  downloadHistory.set(who(ctx),history.slice(-10));
 }finally{await fs.rm(dir,{recursive:true,force:true});}
}
function startDownloadWorker(key){
 if(downloadWorkers.has(key))return;
 const worker=(async()=>{
  while(true){
   const queue=downloadQueues.get(key)||[],job=queue.shift();
   if(!job)break;
   try{await performDownload(job.ctx,job.detected,job.quality,job.format);}
   catch(error){await job.ctx.sock.sendMessage(job.ctx.jid,{text:'Download failed: '+safePrompt(error.message||'public media unavailable',180)},{quoted:job.ctx.message}).catch(()=>{});}
  }
 })().finally(()=>{
  downloadWorkers.delete(key);
  if((downloadQueues.get(key)||[]).length)startDownloadWorker(key);
  else downloadQueues.delete(key);
 });
 downloadWorkers.set(key,worker);
}
function detectLink(text){
 const raw=String(text||'').match(/https?:\\/\\/[^\\s<>()]+/i)?.[0];if(!raw)return null;
 try{
  const url=new URL(raw.replace(/[),.!?;]+$/,''));
  const host=url.hostname.toLowerCase().replace(/^www\\./,'');
  if(url.protocol!=='https:'||url.username||url.password)return null;
  if(host==='tiktok.com'||host.endsWith('.tiktok.com'))return {platform:'TikTok',host,url:url.toString()};
  if(host==='instagram.com'||host.endsWith('.instagram.com')||host==='instagr.am'||host.endsWith('.instagr.am'))return {platform:'Instagram',host,url:url.toString()};
  return null;
 }catch{return null;}
}
function commandSuggestions(type){
 return ({image:['.describe — understand the image','.caption — create caption ideas','.convert jpg|png|webp','.compress — reduce file size','.background <new background>','.edit <what to change>'],
 video:['.convert mp3 — extract audio','.compress — reduce video size','.mediainfo — inspect details'],
 audio:['.convert mp3|ogg — change audio format','.voicefx — apply an audio effect','.songid — identify music (if configured)'],
 sticker:['.toimage — convert sticker to PNG'],
 document:['.mediainfo — inspect document details']})[type]||['.mediainfo — inspect the file'];
}
module.exports=[

 cmd('media','Detect replied media and suggest useful operations',',media (reply to a file)',async(ctx)=>{
  const item=quoted(ctx);if(!item)return fail('Reply to an image, video, audio, sticker or document with ,media.');
  const size=Number(item.message.fileLength)||0;
  const extra=item.type==='image'?await imageInfo(await readMedia(item,MAX_IMAGE)).catch(()=>null):null;
  const details=extra?'\nDimensions: '+extra.width+' × '+extra.height+'\nFormat: '+extra.format:'';
  return {ok:true,message:'Detected: '+item.type.toUpperCase()+'\nSize: '+(size?Math.ceil(size/1024)+' KB':'not provided')+details+'\n\nSuggested tools:\n'+commandSuggestions(item.type).join('\n')};
 }),
 cmd('describe','Understand and describe a replied image with Groq vision',',describe (reply to an image)',async(ctx)=>{
  const item=quoted(ctx);if(item?.type!=='image')return fail('Reply to an image with ,describe.');
  if(!ctx.ai?.describeImage)return fail('Groq vision is not available in this deployment.');
  const input=await readMedia(item,MAX_IMAGE),description=await ctx.ai.describeImage(input);
  return {ok:true,message:String(description)};
 }),
 cmd('convert','Convert replied images, videos or audio to another format',',convert jpg|png|webp|mp4|mp3|ogg',async(ctx,args)=>{
  const format=String(args[0]||'').toLowerCase(),item=quoted(ctx);
  if(!item)return fail('Reply to media and use ,convert jpg, png, webp, mp4, mp3 or ogg.');
  if(!['jpg','jpeg','png','webp','mp4','mp3','ogg'].includes(format))return fail('Supported formats: jpg, png, webp, mp4, mp3 and ogg.');
  const allowed=item.type==='image'?['jpg','jpeg','png','webp']:item.type==='video'?['mp4','mp3','ogg']:item.type==='audio'?['mp3','ogg']:[];
  if(!allowed.includes(format))return fail('That output format is not supported for this media type.');
  const input=await readMedia(item,item.type==='image'?MAX_IMAGE:MAX_VIDEO);
  if(item.type==='image'){
   const output=await imageConvert(input,format);
   return send(ctx,{image:output,caption:'Converted to '+mimeExt(format).toUpperCase()+' • RAYMON V2'});
  }
  const source=await temp(ctx,item.type==='video'?'mp4':'audio'),target=await temp(ctx,format);
  try{
   await fs.writeFile(source,input,{mode:0o600});
   const args=['-nostdin','-y','-threads','1','-i',source];
   if(format==='mp4')args.push('-map','0:v:0?','-map','0:a:0?','-c:v','libx264','-preset','veryfast','-crf','28','-c:a','aac','-b:a','96k');
   else if(format==='mp3')args.push('-map','0:a:0','-vn','-c:a','libmp3lame','-b:a','128k');
   else args.push('-map','0:a:0','-vn','-c:a','libopus','-b:a','96k');
   args.push(target);await run('ffmpeg',args,60000);
   const output=await fs.readFile(target);if(output.length>MAX_VIDEO)throw Error('Converted file is too large to send.');
   return format==='mp4'?send(ctx,{video:output,mimetype:'video/mp4',caption:'Converted to MP4 • RAYMON V2'}):send(ctx,{audio:output,mimetype:format==='mp3'?'audio/mpeg':'audio/ogg',caption:'Converted to '+format.toUpperCase()+' • RAYMON V2'});
  }finally{await Promise.all([source,target].map(f=>fs.rm(f,{force:true})));}
 }),
 cmd('compress','Compress a replied image or video',',compress (reply to an image or video)',async(ctx)=>{
  const item=quoted(ctx);if(!item||!['image','video'].includes(item.type))return fail('Reply to an image or video with ,compress.');
  const input=await readMedia(item,item.type==='image'?MAX_IMAGE:MAX_VIDEO);
  if(item.type==='image'){
   const output=await sharp(input,{limitInputPixels:40_000_000}).rotate().resize({width:1920,height:1920,fit:'inside',withoutEnlargement:true}).jpeg({quality:72,mozjpeg:true}).toBuffer();
   return send(ctx,{image:output,caption:'Compressed image • '+Math.ceil(input.length/1024)+' KB → '+Math.ceil(output.length/1024)+' KB'});
  }
  const source=await temp(ctx,'mp4'),target=await temp(ctx,'mp4');
  try{
   await fs.writeFile(source,input,{mode:0o600});
   await run('ffmpeg',['-nostdin','-y','-threads','1','-i',source,'-vf','scale=1280:1280:force_original_aspect_ratio=decrease','-c:v','libx264','-preset','veryfast','-crf','30','-c:a','aac','-b:a','96k','-movflags','+faststart',target],90000);
   const output=await fs.readFile(target);if(output.length>MAX_VIDEO)throw Error('Compressed video is still too large to send.');
   return send(ctx,{video:output,mimetype:'video/mp4',caption:'Compressed video • '+Math.ceil(input.length/1024)+' KB → '+Math.ceil(output.length/1024)+' KB'});
  }finally{await Promise.all([source,target].map(f=>fs.rm(f,{force:true})));}
 }),
 cmd('background','Replace the background of a replied image',',background <describe the new background>',async(ctx,args)=>{
  const prompt=safePrompt(args.join(' '),400),item=quoted(ctx);
  if(!item||item.type!=='image')return fail('Reply to a photo and write ,background followed by the new background you want.');
  if(!prompt)return fail('Describe the replacement background, e.g. ,background a clean studio with soft lighting.');
  const input=await readMedia(item,MAX_IMAGE);
  const output=await falImage(ctx,'fal-ai/bria/background/replace',input,prompt,'image_edit');
  return send(ctx,{image:output,caption:'Background replaced • RAYMON V2'});
 }),
 cmd('edit','Edit a replied image using natural language',',edit <what you want changed>',async(ctx,args)=>{
  const prompt=safePrompt(args.join(' '),700),item=quoted(ctx);
  if(!item||item.type!=='image')return fail('Reply to an image and use ,edit followed by your instruction.');
  if(!prompt)return fail('Tell me what to change in the image.');
  const input=await readMedia(item,MAX_IMAGE);
  const output=await falImage(ctx,'fal-ai/flux-kontext/dev',input,prompt,'image_edit');
  return send(ctx,{image:output,caption:'Image edit complete • RAYMON V2'});
 }),
 cmd('imagine','Generate an image from a text description',',imagine <describe your image>',async(ctx,args)=>{
  const prompt=safePrompt(args.join(' '),700);if(!prompt)return fail('Describe the image you want me to create.');
  const output=await falGenerate(ctx,prompt);
  return send(ctx,{image:output,caption:'Generated by RAYMON V2'});
 }),
 cmd('batch','Collect up to five replied images and process them together',',batch add | run webp|jpg|png|compress | clear',async(ctx,args)=>{
  const key=who(ctx),action=String(args[0]||'').toLowerCase();
  if(action==='clear'){batches.delete(key);return {ok:true,message:'Your media batch has been cleared.'};}
  if(action==='add'){
   const item=quoted(ctx);if(item?.type!=='image')return fail('Reply to an image with ,batch add.');
   const input=await readMedia(item,MAX_IMAGE),batch=batches.get(key)||[];
   if(batch.length>=MAX_BATCH)return fail('A batch can contain up to five images.');
   if(batch.reduce((sum,x)=>sum+x.length,0)+input.length>MAX_BATCH_BYTES)return fail('The batch size limit is 30 MB.');
   batch.push(input);batches.set(key,batch);
   return {ok:true,message:'Added image '+batch.length+'/'+MAX_BATCH+'. Add more images or use ,batch run webp, jpg, png or compress.'};
  }
  if(action==='run'){
   const format=String(args[1]||'').toLowerCase(),batch=batches.get(key);
   if(!batch?.length)return fail('Your batch is empty. Reply to images with ,batch add first.');
   if(!['webp','jpg','png','compress'].includes(format))return fail('Choose webp, jpg, png or compress.');
   if(jobs.has(key))return fail('Your media tools are already processing a file.');
   jobs.set(key,true);
   try{
    for(let i=0;i<batch.length;i++){
     const input=batch[i],output=await imageConvert(input,format==='compress'?'jpg':format,format==='compress'?65:82);
     await ctx.sock.sendMessage(ctx.jid,{image:output,caption:'Batch '+(i+1)+'/'+batch.length+' • '+format+' • RAYMON V2'},{quoted:ctx.message});
    }
    const count=batch.length;batches.delete(key);
    return {ok:true,message:'Processed and sent '+count+' images. Your batch is now cleared.'};
   }finally{jobs.delete(key);}
  }
  return fail('Use ,batch add (reply to each image), ,batch run webp|jpg|png|compress, or ,batch clear.');
 }),

 cmd('download','Download public TikTok videos and supported public Instagram posts','.download <URL> [low|medium|high] [video|audio]',async(ctx,args)=>{
  const action=String(args[0]||'').toLowerCase(),key=who(ctx);
  if(action==='history'){
   const history=downloadHistory.get(key)||[];
   return {ok:true,message:history.length?'Recent downloads:\n'+history.slice(-5).reverse().map((x,i)=>(i+1)+'. '+x.platform+' — '+x.title).join('\n'):'No downloads in this chat yet.'};
  }
  if(action==='queue'){
   const queue=downloadQueues.get(key)||[];
   return {ok:true,message:'Downloads waiting: '+queue.length+'. Jobs run one at a time.'};
  }
  const preview=action==='preview',raw=preview?args[1]:args[0];
  if(!raw)return fail('Usage: '+prefix(ctx)+'download <public TikTok or Instagram URL> [low|medium|high] [video|audio], '+prefix(ctx)+'download preview <URL>, '+prefix(ctx)+'download queue, or '+prefix(ctx)+'download history.');
  const detected=detectLink(raw);if(!detected)return fail('Only public TikTok and Instagram links are supported.');
  if(preview){
   try{
    const rawInfo=await runCapture('yt-dlp',['--no-warnings','--no-progress','--skip-download','--dump-single-json','--no-playlist',detected.url],45000);
    const info=JSON.parse(rawInfo);
    return {ok:true,message:'Preview • '+detected.platform+'\nTitle: '+safePrompt(info.title||'Untitled',160)+'\nDuration: '+(Number.isFinite(info.duration)?Math.round(info.duration)+' seconds':'not provided')+'\nFormat: '+safePrompt(info.ext||'provider selected',24)+'\n\nUse ,download '+detected.url+' medium video to download.'};
   }catch{return fail('Preview is unavailable. The post may be private, login-gated or temporarily unavailable.');}
  }
  let quality=String(args[1]||'medium').toLowerCase(),format=String(args[2]||'video').toLowerCase();
  if(['video','audio'].includes(quality)){format=quality;quality='medium';}
  if(!['low','medium','high'].includes(quality)||!['video','audio'].includes(format))return fail('Choose quality low, medium or high, and format video or audio.');
  const queue=downloadQueues.get(key)||[];
  if(queue.length>=3)return fail('Your download queue is full (maximum three waiting jobs).');
  const queuedPosition=queue.length+1;
  queue.push({ctx,detected,quality,format});downloadQueues.set(key,queue);
  startDownloadWorker(key);
  return {ok:true,message:'Added to your download queue (#'+queuedPosition+'). Quality: '+quality+' • Format: '+format+'.'};
 }),
 cmd('mediahelp','Show RAYMON V2 media commands',',mediahelp',async()=>({ok:true,message:'*RAYMON V2 MEDIA STUDIO*\n,media — detect media and suggest tools\n,mediainfo — basic file information\n,describe — describe a photo with Groq vision\n,caption — caption ideas\n,convert — convert image/audio/video formats\n,compress — reduce image/video size\n,background — replace a photo background\n,edit — edit a photo with natural language\n,imagine — generate an image from text\n,batch add — collect replied images\n,batch run webp|jpg|png|compress — process the batch\n,batch clear — discard the batch\n,download <URL> [low|medium|high] [video|audio] — queue a public TikTok / Instagram download\n,download preview <URL> — inspect a supported post\n,download queue — see waiting jobs\n,download history — recent downloads\n\nAI image tools require FAL_KEY. Image understanding uses the deployment Groq key. Video/audio conversion requires FFmpeg.'}))
];
