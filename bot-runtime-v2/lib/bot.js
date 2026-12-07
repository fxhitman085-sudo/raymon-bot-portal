'use strict';
const fs=require('node:fs/promises');
const pino=require('pino');
const qrcode=require('qrcode-terminal');
const {makeWASocket,useMultiFileAuthState,DisconnectReason,Browsers}=require('@whiskeysockets/baileys');
const config=require('../config');
const {GroqAssistant}=require('./ai');
const {Storage}=require('./storage');
const log=pino({level:config.logLevel,redact:{paths:['*.token','*.password','*.apiKey'],censor:'[REDACTED]'}});
const LINK=/(?:https?:\/\/|www\.)[^\s<>()]+/i;
class RaymonV2Bot{
 constructor(cfg=config){this.config=cfg;this.sock=null;this.connected=false;this.stopping=false;this.startedAt=Date.now();this.store=new Storage(cfg.dataDir);this.ai=new GroqAssistant({dataDir:cfg.dataDir,apiKey:cfg.groqApiKey,model:cfg.groqModel,aiName:cfg.aiName});}
 async start(){await this.store.open();await fs.mkdir(this.config.authDir,{recursive:true,mode:0o700});await this.startSocket();}
 async startSocket(){if(this.stopping)return;const auth=await useMultiFileAuthState(this.config.authDir);this.authState=auth.state;this.saveCreds=auth.saveCreds;const sock=makeWASocket({auth:this.authState,browser:Browsers.ubuntu('Chrome'),logger:log,markOnlineOnConnect:false,syncFullHistory:false});this.sock=sock;this.socketClosed=false;sock.ev.on('creds.update',()=>this.saveCreds().catch(()=>log.error('Could not save WhatsApp credentials.')));sock.ev.on('connection.update',u=>this.connection(u,sock).catch(e=>log.warn({error:e.message},'Connection handler failed')));sock.ev.on('messages.upsert',b=>{if(b.type==='notify')this.onMessages(b,sock).catch(e=>log.warn({error:e.message},'Message handler failed'));});sock.ev.on('group-participants.update',u=>this.onParticipants(u,sock).catch(()=>{}));}
 async connection(u,sock){if(sock!==this.sock||this.stopping)return;if(u.qr&&!this.authState.creds.registered){if(this.config.pairingNumber){if(this.pairingRequested)return;this.pairingRequested=true;try{const code=await sock.requestPairingCode(this.config.pairingNumber);if(this.onPairCode)await this.onPairCode(code);else log.info({code},'WhatsApp pairing code');}catch(e){if(this.onPairError)await this.onPairError({name:e.name,message:e.message});}}else qrcode.generate(u.qr,{small:true});}
 if(u.connection==='open'){this.connected=true;this.reconnectAttempt=0;if(this.onConnected)await this.onConnected();}
 if(u.connection==='close'){this.connected=false;this.socketClosed=true;this.pairingRequested=false;const code=u.lastDisconnect?.error?.output?.statusCode;if(code===DisconnectReason.loggedOut){this.loggedOut=true;if(this.onLoggedOut)await this.onLoggedOut();return;}if(!this.stopping){const delay=Math.min(30000,1000*2**Math.min(++this.reconnectAttempt,5));this.reconnectTimer=setTimeout(()=>this.startSocket().catch(()=>{}),delay);this.reconnectTimer.unref?.();}}}
 textOf(m){const x=m.message||{};return x.conversation||x.extendedTextMessage?.text||x.imageMessage?.caption||x.videoMessage?.caption||x.documentMessage?.caption||'';}
 async message(m,sock){if(this.canProcessMessages&&!this.canProcessMessages())return;if(m.key?.fromMe||!m.message)return;const jid=m.key.remoteJid;if(!jid||jid==='status@broadcast')return;const sender=(m.key.participant||jid).split('@')[0].split(':')[0];const text=this.textOf(m);const quoteContext=m.message.extendedTextMessage?.contextInfo;const quoteParticipant=String(quoteContext?.participant||'').replace(/:\d+@/,'@');const ownJid=String(sock.user?.id||'').replace(/:\d+@/,'@');const quoted=!!quoteContext?.quotedMessage&&(!jid.endsWith('@g.us')||quoteParticipant===ownJid);
 if(jid.endsWith('@g.us')&&LINK.test(text)){const meta=await sock.groupMetadata(jid);const participant=meta.participants.find(p=>p.id===m.key.participant||p.phoneNumber===m.key.participant);let staff=[];try{staff=await this.sessions?.onlineAdmins?.()||[];}catch{}const exempt=sender===this.config.ownerNumber||staff.some(item=>String(item.phone||'').replace(/\D/g,'')===sender);if(!exempt&&!['admin','superadmin'].includes(participant?.admin)){const count=await this.store.warn(jid,sender);await sock.sendMessage(jid,{text:'⚠️ @'+sender+' links are restricted. Warning '+count+'/3.',mentions:[m.key.participant||jid]});if(count>=3){try{await sock.groupParticipantsUpdate(jid,[m.key.participant||jid],'remove');await this.store.clear(jid,sender);}catch{await sock.sendMessage(jid,{text:'Warning limit reached, but I could not remove the member. Check my admin permissions.'});}}}}
 if(!text.trim())return;
 if(text.trim()===this.config.prefix+'ping')return sock.sendMessage(jid,{text:'Pong! '+this.config.name+' is online.'},{quoted:m});
 if(text.trim()===this.config.prefix+'menu')return sock.sendMessage(jid,{text:'*'+this.config.name+'*\n'+this.config.prefix+'ping — connection test\n'+this.config.prefix+'alive — uptime\n'+this.config.prefix+'ai name — AI name\n'+this.config.prefix+'media — inspect replied media\n\nMention '+this.ai.aiName+' followed by a request to use AI.'},{quoted:m});
 if(text.trim()===this.config.prefix+'alive')return sock.sendMessage(jid,{text:'Online for '+Math.floor((Date.now()-this.startedAt)/1000)+' seconds.'},{quoted:m});
 if(text.trim()===this.config.prefix+'ai name')return sock.sendMessage(jid,{text:'My AI name is '+this.ai.aiName+'.'},{quoted:m});
 if(text.trim()===this.config.prefix+'media'){const q=m.message.extendedTextMessage?.contextInfo?.quotedMessage;const type=q?.imageMessage?'Image':q?.videoMessage?'Video':q?.audioMessage?'Audio':q?.documentMessage?'Document':null;return sock.sendMessage(jid,{text:type?'Replied media type: '+type:'Reply to media with '+this.config.prefix+'media.'},{quoted:m});}
 try{const reply=await this.ai.answer(sender,text,{quoted,displayName:m.pushName||'User'});if(reply&&this.canProcessMessages?.()!==false)await sock.sendMessage(jid,{text:reply},{quoted:m});}catch(e){await sock.sendMessage(jid,{text:'AI unavailable: '+String(e.message||'request failed').slice(0,160)},{quoted:m});}}
 async participants(update){if(update.action==='remove')for(const id of update.participants||[])await this.store.clear(update.id,id.split('@')[0]);}
 async onMessages(batch,sock){for(const m of batch.messages||[])await this.message(m,sock);}
 async onParticipants(update){return this.participants(update);}
 async stop(){this.stopping=true;clearTimeout(this.reconnectTimer);this.connected=false;this.socketClosed=true;try{this.sock?.end(new Error('Stopped'));}catch{}}
}
module.exports={RaymonV2Bot};
