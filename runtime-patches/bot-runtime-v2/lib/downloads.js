'use strict';
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {spawn}=require('node:child_process');
const MAX_BYTES=45*1024*1024;
const HOSTS=['tiktok.com','instagram.com','instagr.am'];
function parseSocialUrl(value){
 const raw=String(value||'').match(/https?:\/\/[^\s<>()]+/i)?.[0];
 if(!raw)return null;
 try{
  const url=new URL(raw.replace(/[),.!?;]+$/,''));
  const host=url.hostname.toLowerCase().replace(/^www\./,'');
  if(url.protocol!=='https:'||url.username||url.password)return null;
  if(!HOSTS.some(root=>host===root||host.endsWith('.'+root)))return null;
  if(host==='instagram.com'||host.endsWith('.instagram.com')||host==='instagr.am')return {url:url.toString(),platform:'Instagram'};
  if(host==='tiktok.com'||host.endsWith('.tiktok.com'))return {url:url.toString(),platform:'TikTok'};
  return null;
 }catch{return null;}
}
function buildArgs(url,dir,{quality='medium',audio=false}={}){
 const selector=quality==='low'?'worst[ext=mp4]/worst':quality==='high'?'best[height<=1080]/best':'best[height<=720]/best';
 const args=['--no-warnings','--no-progress','--no-playlist','--no-part','--no-mtime','--restrict-filenames','--socket-timeout','20','--retries','2','--fragment-retries','2','--max-filesize','45M','--output',path.join(dir,'%(id)s.%(ext)s')];
 if(audio)args.push('--extract-audio','--audio-format','mp3','--audio-quality','5');
 else args.push('--format',selector,'--merge-output-format','mp4');
 args.push(url);
 return args;
}
function run(program,args,timeoutMs=120000){
 return new Promise((resolve,reject)=>{
  const child=spawn(program,args,{stdio:['ignore','ignore','pipe']});
  let stderr='';const timer=setTimeout(()=>child.kill('SIGKILL'),timeoutMs);
  child.stderr.on('data',chunk=>{stderr=(stderr+chunk.toString()).slice(-1600);});
  child.once('error',error=>{clearTimeout(timer);reject(error.code==='ENOENT'?new Error(program+' is missing from the bot host.'):error);});
  child.once('close',code=>{clearTimeout(timer);if(code===0)resolve();else reject(new Error(program+' failed: '+stderr.slice(-900)));});
 });
}
async function downloadSocialMedia(value,{tempDir=os.tmpdir(),quality='medium',audio=false}={}){
 const detected=parseSocialUrl(value);
 if(!detected)throw new Error('Send a valid public TikTok or Instagram https link.');
 const dir=await fs.mkdtemp(path.join(tempDir,'raymon-v2-download-'));
 try{
  await run('yt-dlp',buildArgs(detected.url,dir,{quality,audio}));
  const names=await fs.readdir(dir);
  const name=names.find(n=>/\.(mp4|m4v|mov|webm|mp3|m4a|jpg|jpeg|png|webp)$/i.test(n));
  if(!name)throw new Error('No downloadable public media was returned. The post may be private, removed or login-restricted.');
  let file=path.join(dir,name),stat=await fs.stat(file);
  if(!stat.isFile()||stat.size<1||stat.size>MAX_BYTES)throw new Error('The media is empty or exceeds the 45 MB WhatsApp delivery limit.');
  let ext=path.extname(name).toLowerCase();
  if(!audio&&!['.jpg','.jpeg','.png','.webp','.mp4'].includes(ext)){
   const converted=path.join(dir,'converted.mp4');
   await run('ffmpeg',['-nostdin','-y','-threads','1','-i',file,'-c:v','libx264','-preset','veryfast','-crf','28','-c:a','aac','-b:a','96k','-movflags','+faststart',converted],90000);
   file=converted;ext='.mp4';stat=await fs.stat(file);
   if(stat.size>MAX_BYTES)throw new Error('The converted video exceeds the 45 MB WhatsApp delivery limit.');
  }
  const buffer=await fs.readFile(file);
  return {buffer,platform:detected.platform,extension:ext,audio,mime:ext==='.mp3'?'audio/mpeg':ext==='.jpg'||ext==='.jpeg'?'image/jpeg':ext==='.png'?'image/png':ext==='.webp'?'image/webp':'video/mp4'};
 }catch(error){
  const message=String(error.message||'download failed');
  if(/login|cookie|private|authentication|403|401/i.test(message))throw new Error('This post is private or login-restricted. RAYMON V2 only downloads publicly accessible posts.');
  if(/yt-dlp is missing/i.test(message))throw new Error('The downloader engine is not installed on this host. Ask the Founder to redeploy the latest runtime.');
  throw error;
 }finally{await fs.rm(dir,{recursive:true,force:true});}
}
module.exports={parseSocialUrl,buildArgs,downloadSocialMedia,MAX_BYTES};
