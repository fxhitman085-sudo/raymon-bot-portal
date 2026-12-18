'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const pino=require('pino');
const qrcode=require('qrcode-terminal');
const {makeWASocket,useMultiFileAuthState,DisconnectReason,Browsers}=require('@whiskeysockets/baileys');
const config=require('../config');
const {GroqAssistant}=require('./ai');
const {Storage}=require('./storage');
const {renderMenu}=require('./menu');
const {parseSocialUrl,downloadSocialMedia}=require('./downloads');
const log=pino({level:config.logLevel,redact:{paths:['*.token','*.password','*.apiKey'],censor:'[REDACTED]'}});
const LINK=/(?:https?:\/\/|www\.)[^\s<>()]+/i;
const STATUS_TTL=24*60*60*1000;
const jidNumber=jid=>String(jid||'').split('@')[0].split(':')[0].replace(/\D/g,'');
class RaymonV2Bot{
 constructor(cfg=config){this.config=cfg;this.sock=null;this.connected=false;this.stopping=false;this.startedAt=Date.now();this.store=new Storage(cfg.dataDir);this.ai=new GroqAssistant({dataDir:cfg.dataDir,apiKey:cfg.groqApiKey,model:cfg.groqModel,aiName:cfg.aiName});this.statusViews=new Map();this.statusViewsFile=path.join(cfg.dataDir,'status-views.json');}
 async start(){await this.store.open();await fs.mkdir(this.config.authDir,{recursive:true,mode:0o700});await fs.mkdir(this.config.tempDir,{recursive:true,mode:0o700});await this.loadStatusViews();await this.startSocket();}
 async loadStatusViews(){try{const rows=JSON.parse(await fs.readFile(this.statusViewsFile,'utf8'));const cutoff=Date.now()-STATUS_TTL;for(const row of Array.isArray(rows)?rows:[]){if(row&&row.id&&row.timestamp>=cutoff)this.statusViews.set(row.id,{...row,viewers:Array.isArray(row.viewers)?row.viewers:[]});}}catch(error){if(error.code!=='ENOENT')log.warn('Could not load saved status-view metadata.');}}
 async saveStatusViews(){const rows=[...this.statusViews.values()].sort((a,b)=>b.timestamp-a.timestamp).slice(0,100);this.statusViews=new Map(rows.map(row=>[row.id,row]));const temp=this.statusViewsFile+'.tmp';await fs.writeFile(temp,JSON.stringify(rows),'utf8');await fs.rename(temp,this.statusViewsFile);}
 async startSocket(){if(this.stopping)return;const auth=await useMultiFileAuthState(this.config.authDir);this.authState=auth.state;this.saveCreds=auth.saveCreds;const sock=makeWASocket({auth:this.authState,browser:Browsers.ubuntu('Chrome'),logger:log,markOnlineOnConnect:false,syncFullHistory:false});this.sock=sock;this.socketClosed=false;sock.ev.on('creds.update',()=>this.saveCreds().catch(()=>log.error('Could not save WhatsApp credentials.')));sock.ev.on('connection.update',u=>this.connection(u,sock).catch(e=>log.warn({error:e.message},'Connection handler failed')));sock.ev.on('messages.upsert',b=>{if(b.type==='notify')this.onMessages(b,sock).catch(e=>log.warn({error:e.message},'Message handler failed'));});sock.ev.on('message-receipt.update',updates=>this.onStatusReceipts(updates).catch(e=>log.warn({error:e.message},'Status receipt handler failed')));sock.ev.on('group-participants.update',u=>this.onParticipants(u,sock).catch(()=>{}));}
 async connection(u,sock){if(sock!==this.sock||this.stopping)return;if(u.qr&&!this.authState.creds.registered){if(this.config.pairingNumber){if(this.pairingRequested)return;this.pairingRequested=true;try{const code=await sock.requestPairingCode(this.config.pairingNumber);if(this.onPairCode)await this.onPairCode(code);else log.info({code},'WhatsApp pairing code');}catch(e){if(this.onPairError)await this.onPairError({name:e.name,message:e.message});}}else qrcode.generate(u.qr,{small:true});}
 if(u.connection==='open'){this.connected=true;this.reconnectAttempt=0;if(this.onConnected)await this.onConnected();}
 if(u.connection==='close'){this.connected=false;this.socketClosed=true;this.pairingRequested=false;const code=u.lastDisconnect?.error?.output?.statusCode;if(code===DisconnectReason.loggedOut){this.loggedOut=true;if(this.onLoggedOut)await this.onLoggedOut();return;}if(!this.stopping){const delay=Math.min(30000,1000*2**Math.min(++this.reconnectAttempt,5));this.reconnectTimer=setTimeout(()=>this.startSocket().catch(()=>{}),delay);this.reconnectTimer.unref?.();}}}
 textOf(m){const x=m.message||{};return x.conversation||x.extendedTextMessage?.text||x.imageMessage?.caption||x.videoMessage?.caption||x.documentMessage?.caption||'';}
 async sendMenu(jid,message,sock){const image=await renderMenu(this.config.name,this.ai.aiName,this.config.prefix);return sock.sendMessage(jid,{image,caption:'RAYMON V2 • Command guide\nPowered by Raymon Studio'},{quoted:message});}
 async rememberOwnStatus(message){const key=message.key||{};if(key.remoteJid!=='status@broadcast'||!key.fromMe||!key.id)return;const timestamp=Number(message.messageTimestamp||Math.floor(Date.now()/1000))*1000;this.statusViews.set(key.id,{id:key.id,timestamp,viewers:[]});await this.saveStatusViews();}
 async onStatusReceipts(updates){let changed=false;const cutoff=Date.now()-STATUS_TTL;for(const item of updates||[]){const key=item.key||{};if(key.remoteJid!=='status@broadcast'||!key.id)continue;const row=this.statusViews.get(key.id);if(!row||row.timestamp<cutoff)continue;const receipt=item.receipt||item.update||{};const jid=receipt.userJid||receipt.participant||key.participant||item.participant;if(!jid||jid==='status@broadcast')continue;const number=jidNumber(jid);if(!number)continue;const viewedAt=Number(receipt.readTimestamp||receipt.receiptTimestamp||receipt.timestamp||0);const existing=row.viewers.find(v=>v.number===number);if(existing){if(viewedAt)existing.viewedAt=viewedAt;}else row.viewers.push({number,viewedAt});changed=true;}if(changed)await this.saveStatusViews();}
 async showStatusViews(jid,message,sock){const cutoff=Date.now()-STATUS_TTL;const rows=[...this.statusViews.values()].filter(row=>row.timestamp>=cutoff).sort((a,b)=>b.timestamp-a.timestamp);if(!rows.length)return sock.sendMessage(jid,{text:'📭 No recent status-view receipts are available to show.\n\nWhatsApp only shares viewer details when it provides them to the linked device; read-receipt settings may limit what appears.'},{quoted:message});const lines=['👁️ *RAYMON V2 — STATUS VIEWERS*',''];let total=0;for(const row of rows.slice(0,10)){const viewers=[...row.viewers].sort((a,b)=>(b.viewedAt||0)-(a.viewedAt||0));total+=viewers.length;lines.push('🟦 *Status • '+new Date(row.timestamp).toLocaleString()+'*');if(!viewers.length)lines.push('  No viewer details received yet.');for(const viewer of viewers.slice(0,50)){const time=viewer.viewedAt?new Date(viewer.viewedAt*1000).toLocaleString():'time unavailable';lines.push('  • +'+viewer.number+' — '+time);}lines.push('');}lines.push('Total recorded viewer entries: *'+total+'*');lines.push('_Only viewer information WhatsApp sends to this device is shown._');return sock.sendMessage(jid,{text:lines.join('\n')},{quoted:message});}
 async handleDownload(jid,message,sock,text){
  const prefix=this.config.prefix,parts=String(text||'').trim().split(/\s+/);
  const command=parts[0]?.toLowerCase()===prefix+'download';
  const raw=command?parts.slice(1).join(' '):text;
  const detected=parseSocialUrl(raw);
  if(!detected)return sock.sendMessage(jid,{text:'Use '+prefix+'download <public TikTok or Instagram link> [low|medium|high] [audio].'},{quoted:message});
  const quality=parts.includes('high')?'high':parts.includes('low')?'low':'medium',audio=parts.includes('audio');
  await sock.sendMessage(jid,{text:'⏳ Downloading public '+detected.platform+' media…'},{quoted:message});
  try{
   const result=await downloadSocialMedia(detected.url,{tempDir:this.config.tempDir,quality,audio});
   const payload=result.audio?{audio:result.buffer,mimetype:result.mime,fileName:'raymon-v2-audio.mp3'}:result.mime.startsWith('image/')?{image:result.buffer,caption:'Downloaded from public '+result.platform+' post • RAYMON V2'}:{video:result.buffer,mimetype:result.mime,caption:'Downloaded from public '+result.platform+' post • RAYMON V2'};
   await sock.sendMessage(jid,payload,{quoted:message});
  }catch(error){await sock.sendMessage(jid,{text:'Download failed: '+String(error.message||'The public post could not be downloaded.').slice(0,260)},{quoted:message});}
 }
 async message(m,sock){if(this.canProcessMessages&&!this.canProcessMessages())return;if(m.key?.remoteJid==='status@broadcast'){await this.rememberOwnStatus(m);return;}if(m.key?.fromMe||!m.message)return;const jid=m.key.remoteJid;if(!jid)return;const sender=(m.key.participant||jid).split('@')[0].split(':')[0];const text=this.textOf(m);const quoteContext=m.message.extendedTextMessage?.contextInfo;const quoteParticipant=String(quoteContext?.participant||'').replace(/:\\d+@/,'@');const ownJid=String(sock.user?.id||'').replace(/:\\d+@/,'@');const quoted=!!quoteContext?.quotedMessage&&(!jid.endsWith('@g.us')||quoteParticipant===ownJid);
 if(jid.endsWith('@g.us')&&LINK.test(text)){const meta=await sock.groupMetadata(jid);const participant=meta.participants.find(p=>p.id===m.key.participant||p.phoneNumber===m.key.participant);let staff=[];try{staff=await this.sessions?.onlineAdmins?.()||[];}catch{}const exempt=sender===this.config.ownerNumber||staff.some(item=>String(item.phone||'').replace(/[^0-9]/g,'')===sender);if(!exempt&&!['admin','superadmin'].includes(participant?.admin)){const count=await this.store.warn(jid,sender);await sock.sendMessage(jid,{text:'⚠️ @'+sender+' links are restricted. Warning '+count+'/3.',mentions:[m.key.participant||jid]});if(count>=3){try{await sock.groupParticipantsUpdate(jid,[m.key.participant||jid],'remove');await this.store.clear(jid,sender);}catch{await sock.sendMessage(jid,{text:'Warning limit reached, but I could not remove the member. Check my admin permissions.'});}}}}
 if(!text.trim())return;
 const clean=text.trim(),prefix=this.config.prefix;
 if(clean.toLowerCase()===prefix+'ssview')return this.showStatusViews(jid,m,sock);
 if(clean===prefix+'ping')return sock.sendMessage(jid,{text:'Pong! '+this.config.name+' is online.'},{quoted:m});
 if(clean===prefix+'menu')return this.sendMenu(jid,m,sock);
 if(clean===prefix+'alive')return sock.sendMessage(jid,{text:'Online for '+Math.floor((Date.now()-this.startedAt)/1000)+' seconds.'},{quoted:m});
 if(clean===prefix+'ai name')return sock.sendMessage(jid,{text:'My AI name is '+this.ai.aiName+'.'},{quoted:m});
 if(clean.toLowerCase().startsWith(prefix+'download')||parseSocialUrl(clean))return this.handleDownload(jid,m,sock,clean);
 try{const reply=await this.ai.answer(sender,text,{quoted,displayName:m.pushName||'User'});if(reply&&this.canProcessMessages?.()!==false)await sock.sendMessage(jid,{text:reply},{quoted:m});}catch(e){await sock.sendMessage(jid,{text:'AI unavailable: '+String(e.message||'request failed').slice(0,160)},{quoted:m});}}
 async participants(update){if(update.action==='remove')for(const id of update.participants||[])await this.store.clear(update.id,id.split('@')[0]);}
 async onMessages(batch,sock){for(const m of batch.messages||[])await this.message(m,sock);}
 async onParticipants(update){return this.participants(update);}
 async stop(){this.stopping=true;clearTimeout(this.reconnectTimer);this.connected=false;this.socketClosed=true;try{this.sock?.end(new Error('Stopped'));}catch{}}
}
module.exports={RaymonV2Bot};
