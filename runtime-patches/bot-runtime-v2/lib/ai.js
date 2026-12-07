'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const sharp=require('sharp');
const config=require('../config');
class GroqAssistant{
 constructor({dataDir,apiKey,model,aiName,onUsage}){this.dataDir=dataDir;this.apiKey=apiKey||config.groqApiKey;this.model=model||config.groqModel;this.aiName=String(aiName||config.aiName||'Zimmy').trim().slice(0,32);this.onUsage=typeof onUsage==='function'?onUsage:null;this.sessions=new Map();this.cache=new Map();}
 file(user){return path.join(this.dataDir,'ai-memory',Buffer.from(user).toString('hex')+'.json');}
 get available(){return !!this.apiKey;}
 async vision(image,instruction){
  if(!this.apiKey)throw new Error('Groq API key is not configured for this deployment.');
  const bytes=await sharp(image,{limitInputPixels:40_000_000}).rotate().resize({width:1280,height:1280,fit:'inside',withoutEnlargement:true}).jpeg({quality:82}).toBuffer();
  const model=process.env.GROQ_VISION_MODEL||'meta-llama/llama-4-scout-17b-16e-instruct';
  const response=await fetch('https://api.groq.com/openai/v1/chat/completions',{
   method:'POST',headers:{Authorization:'Bearer '+this.apiKey,'Content-Type':'application/json'},
   body:JSON.stringify({model,messages:[{role:'user',content:[
    {type:'text',text:String(instruction||'Describe this image accurately. Do not guess details that are not visible.')},
    {type:'image_url',image_url:{url:'data:image/jpeg;base64,'+bytes.toString('base64')}}
   ]}],temperature:0.4,max_tokens:900}),
   signal:AbortSignal.timeout(45000)
  });
  const body=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(body.error?.message||'Groq vision request failed ('+response.status+').');
  const answer=body.choices?.[0]?.message?.content?.trim();
  if(!answer)throw new Error('Groq vision returned an empty response.');
  if(this.onUsage)await this.onUsage('image_analysis');
  return answer;
 }
 async captionImage(image,style='polished and natural'){
  const answer=await this.vision(image,'Study the photo and write exactly three distinct, short social-media caption ideas. Style: '+String(style||'polished and natural')+'. Return only the three captions, one per line, without numbering or quotation marks.');
  return answer.split(/\n+/).map(line=>line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/,'').trim()).filter(Boolean).slice(0,3);
 }
 async describeImage(image){
  return this.vision(image,'Describe the visible contents, setting, objects, text and notable details accurately. Do not identify people or infer sensitive personal traits.');
 }
 async respond(ctx,prompt){
  const user=String(ctx?.senderNumber||ctx?.sender||ctx?.jid||'unknown');
  const text=await this.answer(user,this.aiName+' '+String(prompt||''),{displayName:ctx?.pushName||'User'});
  return {type:'answer',text:text||'I could not form a reply just now.'};
 }
 async translate(target,text){
  const user='translate:'+Buffer.from(String(target)+'|'+String(text).slice(0,6000)).toString('hex');
  const prompt=this.aiName+' Translate the following text into '+String(target)+'. Return only a JSON object with supported (boolean), sourceLanguage, targetLanguage, and translation. Text to translate: '+String(text).slice(0,6000);
  const raw=await this.answer(user,prompt,{displayName:'Translation request'});
  try{
   const parsed=JSON.parse(String(raw).replace(/^\x60\x60\x60(?:json)?/i,'').replace(/\x60\x60\x60$/,'').trim());
   if(typeof parsed.supported!=='boolean')throw Error();
   return parsed;
  }catch{return {supported:false,sourceLanguage:'',targetLanguage:String(target),translation:''};}
 }
 async load(user){if(this.cache.has(user))return this.cache.get(user);let data={memory:[],history:[]};try{data=JSON.parse(await fs.readFile(this.file(user),'utf8'));}catch{}this.cache.set(user,data);return data;}
 async save(user,data){const file=this.file(user);await fs.mkdir(path.dirname(file),{recursive:true,mode:0o700});const tmp=file+'.tmp';await fs.writeFile(tmp,JSON.stringify(data),'utf8');await fs.rename(tmp,file);}
 detect(text){
  const source=String(text||'').trim(),lower=source.toLowerCase(),name=this.aiName.toLowerCase();
  const index=lower.indexOf(name);if(index<0)return null;
  const before=lower[index-1]||' ',after=lower[index+name.length]||' ';
  if(!/[\s,;.!?]/.test(before)||!/[\s,;:!?.,]/.test(after))return null;
  return source.slice(index+name.length).replace(/^[:;,!?.\s-]+/,'').trim()||null;
 }
 async answer(user,text,{quoted=false,displayName='User'}={}){
  const now=Date.now();let prompt=this.detect(text);const session=this.sessions.get(user);
  if(!prompt&&quoted&&session&&now-session.lastReply<=300000)prompt=String(text||'').trim();
  if(!prompt)return null;
  if(!this.apiKey)throw new Error('Groq API key is not configured for this deployment.');
  const data=await this.load(user);
  if(/^remember(?: that)?\s+/i.test(prompt)){const item=prompt.replace(/^remember(?: that)?\s+/i,'').trim().slice(0,500);if(item&&!data.memory.includes(item)){data.memory.push(item);data.memory=data.memory.slice(-50);await this.save(user,data);}return 'I will remember that for our conversations.';}
  if(/^forget everything\s*\??$|^clear my memory\s*\??$|^forget my memory\s*\??$/i.test(prompt)){data.memory=[];await this.save(user,data);return 'Your saved memory is clear.';}
  if(/^(show|view|list) (my )?memories\??$/i.test(prompt))return data.memory.length?'What I remember:\n'+data.memory.map((x,i)=>(i+1)+'. '+x).join('\n'):'I do not have saved memories for you yet.';
  if(/^forget(?: that)?\s+/i.test(prompt)){const item=prompt.replace(/^forget(?: that)?\s+/i,'').trim().toLowerCase();if(!item)return 'Tell me which saved detail to forget, or say “forget everything”.';data.memory=data.memory.filter(x=>!x.toLowerCase().includes(item));await this.save(user,data);return 'I removed the matching note from your saved memory.';}
  const messages=[{role:'system',content:'You are '+this.aiName+', the WhatsApp AI assistant inside RAYMON V2. Be natural, helpful and accurate. Understand Nigerian English and Pidgin. Do not claim tools or abilities you do not have. User: '+displayName+'. Private saved facts for this user:\n'+(data.memory.join('\n')||'None')},...data.history.slice(-12),{role:'user',content:prompt}];
  const response=await fetch('https://api.groq.com/openai/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+this.apiKey,'Content-Type':'application/json'},body:JSON.stringify({model:this.model,messages,temperature:0.65,max_tokens:1800}),signal:AbortSignal.timeout(45000)});
  if(!response.ok){const error=await response.json().catch(()=>({}));throw new Error(error.error?.message||'Groq request failed ('+response.status+').');}
  const body=await response.json(),reply=body.choices?.[0]?.message?.content?.trim();if(!reply)throw new Error('Groq returned an empty response.');
  if(this.onUsage)await this.onUsage('message');
  data.history=[...data.history,{role:'user',content:prompt},{role:'assistant',content:reply}].slice(-24);await this.save(user,data);this.sessions.set(user,{lastReply:now});return reply;
 }
}
module.exports={GroqAssistant};
