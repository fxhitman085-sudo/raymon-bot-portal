const fs=require('node:fs');
const {claimIncoming}=require('./incoming');
const {AwayReplies}=require('./away');
const {DeletedMessages}=require('./deleted-messages');
const {TurnGames}=require('./games');
const {StatusReactions}=require('./status');
const path=require('node:path');
const pino=require('pino');
const qrcode=require('qrcode-terminal');
const {RetryMessages,DeviceCache,installDelivery}=require('./delivery');
const {makeWASocket,useMultiFileAuthState,DisconnectReason,jidNormalizedUser,Browsers,fetchLatestWaWebVersion}=require('@whiskeysockets/baileys');
const {executeCommand,commandMap,isOwner}=require('./commands');
const {GeminiAssistant}=require('../commands/ai');
const {getPrefix}=require('./prefix');
const {isOwnerNumber,isOwnerJid}=require('./ownership');

const logger=pino({level:process.env.LOG_LEVEL||'info',redact:{paths:['*.token','*.password','*.apiKey'],censor:'[REDACTED]'}});
const flood=new Map();

function safeWhatsAppError(error){
  const statusCode=Number(error?.output?.statusCode||error?.statusCode||error?.status);
  const name=typeof error?.name==='string'&&/^[A-Za-z][A-Za-z0-9]{0,59}$/.test(error.name)?error.name:'Error';
  const raw=typeof error?.message==='string'?error.message:'';
  const message=raw
    .replace(/\+?\d{7,15}/g,'[number]')
    .replace(/[A-Fa-f0-9]{32,}/g,'[redacted]')
    .replace(/(token|password|secret|authorization)\s*[:=]\s*\S+/ig,'$1=[redacted]')
    .replace(/[\r\n\t]+/g,' ')
    .slice(0,160);
  return {name,...(Number.isInteger(statusCode)&&statusCode>0&&statusCode<1000?{statusCode}:{}),...(message?{message}:{})};
}

// Preserve useful protocol failure signals without printing Baileys' raw objects,
// which may include message bodies, phone numbers or key material.
function protocolLogger(log){
  const last=new Map();
  return pino({level:'warn',hooks:{logMethod(args){
    const message=args.find(value=>typeof value==='string')||'';
    const event=/failed to decrypt message/i.test(message)?'decrypt_failed':/failed to send retry/i.test(message)?'retry_failed':/failed to inject session from retry receipt/i.test(message)?'retry_session_failed':null;
    if(!event||Date.now()-(last.get(event)??-Infinity)<60000)return;
    last.set(event,Date.now());
    log.warn({event},'WhatsApp encryption recovery reported a failure. Raw message and credential details were suppressed.');
  }}});
}

class RaymonBot {
  constructor(config,db){this.log=logger.child({session:config.sessionLabel||'main'});this.startedAt=Date.now();this.config=config;this.db=db;this.away=new AwayReplies(config,db);this.games=new TurnGames(config,db);this.sock=null;this.connected=false;this.reconnectTimer=null;this.stopping=false;this.pairingRequested=false;this.ai=new GeminiAssistant(config,db);this.recentStatus=[];}
  async start(){
    const log=this.log||logger;
    this.away.start();
    const backup=`${this.config.authDir}.pre-v7`;
    if(fs.existsSync(path.join(this.config.authDir,'creds.json'))&&!fs.existsSync(backup)){
      fs.cpSync(this.config.authDir,backup,{recursive:true,errorOnExist:true,force:false,filter:file=>!/^\.outgoing-retry\.json(?:\.tmp)?$/.test(path.basename(file))});fs.chmodSync(backup,0o700);
      log.info('Private authentication backup created before Baileys v7 migration.');
    }
    fs.mkdirSync(this.config.authDir,{recursive:true,mode:0o700});fs.chmodSync(this.config.authDir,0o700);
    log.info('Starting RAYMON BOT. Authentication will not be printed.');
    // One-time activation explicitly requested by the owner for this release.
    if(!this.db.get('release.public-status-v1',false)){
      this.db.set('mode','public');this.db.set('statusReact',true);this.db.set('statusView',true);
      this.db.set('release.public-status-v1',true);
    }
    if(fs.existsSync(path.join(this.config.authDir,'.logged-out'))){this.loggedOut=true;log.error('This saved session was explicitly logged out. Authentication is retained; manual reauthorization is required.');return;}
    await this.connect();
  }
  async connect(){
    if(this.stopping||this.loggedOut||this.restarting||this.connected||this.sock&&!this.socketClosed)return;
    if(this.connecting)return this.connecting;
    this.connecting=this.openSocket();
    try{await this.connecting;}finally{this.connecting=null;}
  }
  async openSocket(){
    const log=this.log||logger;
    try{
      await this.detachSocket();
      if(this.stopping||this.loggedOut)return;
      // Keep a single auth/key store across the 515 restart; flush writes first.
      if(!this.authState){
        const auth=await (this.runtime?.useMultiFileAuthState||useMultiFileAuthState)(this.config.authDir);
        this.authState=auth.state;this.saveCreds=auth.saveCreds;
      }
      if(this.stopping||this.loggedOut)return;
      this.retryMessages??=new RetryMessages({directory:this.config.authDir,onError:()=>log.warn('Outgoing retry cache could not be read or saved; authentication was not changed.')});
      // WhatsApp can reject Baileys' bundled Web revision with 405. Fetch the
      // live revision from WhatsApp Web for each new socket; preserve auth and
      // fall back to Baileys' bundled default if the live lookup is unavailable.
      let waVersion;
      try{
        const latest=await fetchLatestWaWebVersion({signal:AbortSignal.timeout(10000)});
        const candidate=latest?.version;
        if((latest?.isLatest===true||latest?.isFallback===true)&&!latest?.error&&Array.isArray(candidate)&&candidate.length===3&&candidate.every(n=>Number.isInteger(n)&&n>0)){
          waVersion=candidate;
          if(latest.isFallback)log.warn({version:waVersion.join('.')},'Using recent pinned WhatsApp Web version fallback after the live version lookup was unavailable.');
          else log.info({version:waVersion.join('.')},'Using live WhatsApp Web client version.');
        }else log.warn({diagnostic:safeWhatsAppError(latest?.error)},'Live WhatsApp Web version unavailable; using Baileys bundled default.');
      }catch(error){
        log.warn({diagnostic:safeWhatsAppError(error)},'Live WhatsApp Web version lookup failed; using Baileys bundled default.');
      }
      if(this.stopping||this.loggedOut)return;
      let sock;
      sock=(this.runtime?.makeWASocket||makeWASocket)({...(waVersion?{version:waVersion}:{}),getMessage:async key=>this.retryMessages.resolve(key,sock),auth:this.authState,userDevicesCache:new DeviceCache(),enableRecentMessageCache:true,enableAutoSessionRecreation:true,logger:protocolLogger(log),markOnlineOnConnect:false,browser:Browsers.ubuntu('Chrome'),syncFullHistory:false,generateHighQualityLinkPreview:false});
      installDelivery(sock,this.db,this.retryMessages);
      this.sock=sock;this.pairingRequested=false;this.socketClosed=false;this.connected=false;
      this.statusHandler??=new StatusReactions(this);
      this.deletedMessages??=new DeletedMessages(this);
      this.socketListeners=[];
      const listen=(emitter,event,handler)=>{emitter.on(event,handler);this.socketListeners.push([emitter,event,handler]);};
      listen(sock.ws,'CB:ack,class:message',node=>{
        this.statusHandler.ack(node,sock);
      });
      listen(sock.ev,'creds.update',()=>{
        this.credentialWrites=(this.credentialWrites||Promise.resolve()).then(()=>this.saveCreds()).catch(()=>{this.authWriteFailed=true;log.error('Could not persist WhatsApp authentication. Check private storage permissions and disk space.');});
      });
      listen(sock.ev,'connection.update',update=>this.onConnection(update,sock).catch(error=>log.warn({event:'connection_update_handler_failed',...safeWhatsAppError(error)},'WhatsApp connection event handler failed; sensitive details were suppressed.')));
      listen(sock.ev,'messages.upsert',data=>{if(sock!==this.sock||this.socketClosed||this.stopping)return;const messages=Array.isArray(data?.messages)?data.messages:[];log.info({event:'messages_upsert_received',type:data?.type||'unknown',count:messages.length},'WhatsApp delivered a message event to the bot.');return this.onMessages(data,sock).catch(error=>log.error({event:'message_handler_failed',...safeWhatsAppError(error)},'Incoming WhatsApp message processing failed; sensitive details were suppressed.'));});
      listen(sock.ev,'messages.update',updates=>{if(sock===this.sock&&!this.socketClosed&&!this.stopping&&!this.sessionPaused())return this.deletedMessages.updates(updates,sock).catch(()=>log.warn('Deleted-message event failed.'));});
      listen(sock.ev,'group-participants.update',data=>{if(sock===this.sock&&!this.socketClosed&&!this.stopping)return this.onParticipants(data,sock).catch(()=>log.error('Group event handler failed'));});
      listen(sock.ev,'groups.update',updates=>{if(sock!==this.sock||this.socketClosed||this.stopping)return;for(const u of updates)if(u.id){const c=this.db.group(u.id);if(u.subject)c.subject=u.subject;this.db.setGroup(u.id,c);}});
    }catch(error){
      log.error({event:'whatsapp_initialization_failed',...safeWhatsAppError(error)},'WhatsApp initialization failed; retrying with the same authentication directory.');
      this.scheduleReconnect();
    }
  }
  async detachSocket(){
    const sock=this.sock;this.sock=null;this.connected=false;this.socketClosed=true;
    this.statusHandler?.detach(sock);
    for(const [emitter,event,handler] of this.socketListeners||[])emitter.off?.(event,handler);
    this.socketListeners=[];
    try{sock?.end(new Error('Socket replaced or stopped'));}catch{}
    await this.credentialWrites;
  }
  async onConnection({connection,lastDisconnect,qr},sock){
    const log=this.log||logger;
    if(this.stopping||this.loggedOut||sock!==this.sock||this.socketClosed)return;
    if(connection==='close'){
      this.connected=false;this.socketClosed=true;
      this.statusHandler?.detach(sock);
      const code=lastDisconnect?.error?.output?.statusCode||lastDisconnect?.error?.statusCode;
      if(code===DisconnectReason.loggedOut){
        this.deletedMessages?.clear();
        this.loggedOut=true;this.restartPending=null;
        if(this.config.authDir){try{fs.writeFileSync(path.join(this.config.authDir,'.logged-out'),'401\n',{mode:0o600});}catch{log.error('Could not persist logged-out status.');}}
        if(this.reconnectTimer)clearTimeout(this.reconnectTimer);this.reconnectTimer=null;
        log.error('WhatsApp rejected this session (401). Reconnection stopped; saved credentials retained.');
        if(this.onLoggedOut)await this.onLoggedOut();
        return;
      }
      if(code===DisconnectReason.restartRequired)log.info('WhatsApp requested a connection restart (515); preserving authentication.');
      else log.warn({statusCode:code,...safeWhatsAppError(lastDisconnect?.error)},'WhatsApp disconnected; reconnecting.');
      this.scheduleReconnect(code===DisconnectReason.restartRequired?250:undefined);return;
    }
    if(connection==='connecting')log.info('Connecting to WhatsApp…');
    if(connection==='open'){
      if(this.connected)return;
      await this.credentialWrites;
      if(this.stopping||this.loggedOut||sock!==this.sock||this.socketClosed)return;
      this.connected=true;this.connectedAt=Date.now();this.reconnectAttempt=0;
      if(this.reconnectTimer)clearTimeout(this.reconnectTimer);this.reconnectTimer=null;
      log.info('RAYMON BOT connected to WhatsApp.');
      await this.confirmRestart(sock);
      try{if(this.onConnected)await this.onConnected();}
      finally{
        try{this.sessions?.updates?.connected(this);}catch{log.warn('Update alerts could not be scheduled; the session remains connected.');}
      }
      return;
    }
    // QR readiness is emitted for phone-code pairing too.
    if(qr&&!this.authState.creds.registered){
      if(!this.config.pairingNumber){console.log('Scan in WhatsApp > Linked devices > Link a device:');qrcode.generate(qr,{small:true});return;}
      if(this.pairingRequested)return;this.pairingRequested=true;
      let timer;
      try{
        const code=await Promise.race([sock.requestPairingCode(this.config.pairingNumber),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Pairing request timed out')),20000);timer.unref?.();})]);
        if(this.stopping||this.loggedOut||this.connected||this.authState.creds.registered||sock!==this.sock||this.socketClosed)return;
        if(this.onPairCode)await this.onPairCode(code);
        else console.log(`\nWhatsApp pairing code: ${code}\nEnter it in WhatsApp > Linked devices > Link with phone number instead.\n`);
      }catch(error){
        if(this.stopping||this.loggedOut||sock!==this.sock||this.socketClosed)return;
        const diagnostic=safeWhatsAppError(error);
        log.warn({event:'pairing_code_request_failed',...diagnostic},'WhatsApp could not generate or deliver the pairing code; sensitive details were suppressed.');
        if(this.onPairError)await this.onPairError(diagnostic);
      }finally{clearTimeout(timer);}
    }
  }
  scheduleReconnect(delay){
    if(this.stopping||this.loggedOut||this.restarting||this.reconnectTimer)return;
    this.reconnectAttempt=(this.reconnectAttempt||0)+1;
    const wait=delay??Math.min(30000,1000*2**Math.min(this.reconnectAttempt,5))+Math.floor(Math.random()*1000);
    this.reconnectTimer=setTimeout(()=>{this.reconnectTimer=null;void this.connect();},wait);
  }
  async retrySavedConnection(){
    if(this.connected||this.stopping||this.loggedOut||this.restarting||this.connecting||this.sock&&!this.socketClosed)return;
    if(this.reconnectTimer)clearTimeout(this.reconnectTimer);
    this.reconnectTimer=null;
    await this.connect();
  }
  async restartSession(ctx){
    if(!isOwnerNumber(this.config,ctx.senderNumber)||ctx.config.ownerNumber!==this.config.ownerNumber)return {ok:false,message:'Only this account’s verified owner can restart its session.'};
    if(this.stopping||this.loggedOut)return {ok:false,message:'This session is stopping or logged out. A logged-out account needs fresh authorization.'};
    if(this.restartPending||this.restarting)return {ok:false,message:'Your account is already restarting. Wait for the connection confirmation.'};
    if(!this.connected||ctx.sock!==this.sock||!this.authState?.creds?.registered)return {ok:false,message:'This account is not currently connected with saved authentication. Wait for it to connect before restarting.'};
    const pending={jid:ctx.jid,ready:false};this.restartPending=pending;
    try{await this.sock.sendMessage(ctx.jid,{text:'Restarting your WhatsApp session. Other accounts will stay connected.'});}
    catch{if(this.restartPending===pending)this.restartPending=null;return {ok:false,message:'The restart acknowledgement could not be delivered. No restart was requested.'};}
    this.restarting=true;
    try{
      if(this.reconnectTimer)clearTimeout(this.reconnectTimer);this.reconnectTimer=null;
      // Replace only this instance’s transport; keep its auth, DB and feature state.
      await this.connecting;
      await this.detachSocket();
      if(this.stopping||this.loggedOut){this.restartPending=null;return {ok:true,sent:true};}
      pending.ready=true;this.restarting=false;
      await this.connect();
    }catch{
      (this.log||logger).warn('Account session restart failed; retrying the same session.');
      this.restarting=false;this.scheduleReconnect();
    }finally{this.restarting=false;}
    return {ok:true,sent:true};
  }
  async confirmRestart(sock){
    const pending=this.restartPending;
    if(!pending?.ready||this.stopping||this.loggedOut||!this.connected||sock!==this.sock||this.socketClosed)return;
    // Claim once before sending so duplicate open events cannot repeat this reply.
    this.restartPending=null;
    try{await sock.sendMessage(pending.jid,{text:'Connected to RAYMON BOT.'});}
    catch{(this.log||logger).warn('Session reconnected but the restart confirmation could not be delivered.');}
  }
  sessionPaused(){
    return this.sessions?.primary!==this&&!!this.sessions?.isBanned?.(this.config.ownerNumber);
  }
  getCtx(message,sock,identity=messageSender(message,sock)){
    const {jid,isGroup,sender,senderNumber}=identity;
    const prefix=getPrefix(this.db,this.config,sender,senderNumber);
      const botJid=sock.user?.id?jidNormalizedUser(sock.user.id):'';
    const quoted=extractQuoted(message);
    const ctx={config:this.config,db:this.db,sock,message,jid,isGroup,sender,senderNumber,prefix,botJid,sessions:this.sessions,updates:this.sessions?.updates,quoted,quotedMessage:quoted?.message||null,isOwner:isOwnerNumber(this.config,senderNumber),connected:this.connected,ai:this.ai,logger,commandCount:this.db.stat('commands.total'),groupCount:this._groupCount||0,commandMap,botLid:this.authState?.creds?.me?.lid||sock.user?.lid,away:this.away,games:this.games,deletedMessages:this.deletedMessages,accountStartedAt:this.startedAt,connectedAt:this.connectedAt,
      currentSocket:()=>this.stopping||this.sessionPaused()?null:this.sock,
      getGroupCount:()=>this.getGroupCount(this.sock),
      restartSession:()=>this.restartSession(ctx),
      isPaused:()=>this.sessionPaused(),
      isActive:()=>!this.stopping&&!this.sessionPaused()&&this.connected&&this.sock===sock,
      reply:async text=>sock.sendMessage(jid,{text},{quoted:message}),
      isGroupAdmin:async(user,group)=>{try{
        const md=await sock.groupMetadata(group);
        const aliases=new Set([user].filter(Boolean).map(jidNormalizedUser));
        if(jidNormalizedUser(user)===botJid){for(const id of [sock.user?.lid,this.authState?.creds?.me?.lid])if(id)aliases.add(jidNormalizedUser(id));}
        if(user===sender){for(const id of [message.key.participant,message.key.participantAlt])if(id)aliases.add(jidNormalizedUser(id));}
        return md.participants.some(p=>[p.id,p.lid,p.phoneNumber,p.jid].filter(Boolean).some(id=>aliases.has(jidNormalizedUser(id)))&&['admin','superadmin'].includes(p.admin));
      }catch{return false;}},
      executeCommand:(name,args,natural)=>executeCommand(ctx,name,args,natural)};
    return ctx;
  }
  async onMessages({messages,type},sock){
    if(type!=='notify'||this.sessionPaused?.())return; // Never execute historical commands on restart.
    this.deletedMessages?.observe(messages||[],sock);
    this.away??=new AwayReplies(this.config,this.db);
    this.games??=new TurnGames(this.config,this.db);
    for(const message of messages||[]){if(!message?.message||!message.key?.remoteJid)continue;
      if(this.sessionPaused?.())return;
      const identity=messageSender(message,sock);if(message.key?.fromMe&&!identity.senderNumber)identity.senderNumber=String(this.config.ownerNumber||'');
      if(!identity.senderNumber&&identity.sender.endsWith('@lid')){
        try{
          const phone=await sock.signalRepository?.lidMapping?.getPNForLID?.(jidNormalizedUser(identity.sender));
          const normalized=jidNormalizedUser(phone||'');
          if(/^\d+@s\.whatsapp\.net$/.test(normalized))identity.senderNumber=normalized.split('@')[0];
        }catch{}
      }
      const {jid,sender,senderNumber}=identity;
      if(await this.sessions?.isSenderBanned?.(senderNumber,sender,sock))continue;
      this.away.observeManual(message,type,this.startedAt);
      if(message.key.remoteJid==='status@broadcast'){
        if(!message.key.fromMe)void this.handleStatus(message,sock).catch(()=>logger.warn('Status queue failed; no delivery is confirmed.'));
        continue;
      }
      const text=extractText(message.message).trim();
      const prefix=getPrefix(this.db,this.config,sender,senderNumber),isCommand=text.startsWith(prefix);
      const groupGameHost=this.sessions?.routeGroupGame?.(message,this,text,extractQuoted(message)?.key?.id,prefix);
      // Cache only outgoing messages for resend; never retain received view-once media.
      if(message.key.fromMe)this.retryMessages?.put(message);
      if(message.key.fromMe){
        const ownGameReply=(groupGameHost?.games||this.games).hasQuestion(message.key.remoteJid,extractQuoted(message)?.key?.id)&&isOwnerNumber(this.config,senderNumber)&&!this.db.get('bot.sentIds',[]).includes(message.key.id);
        if(!acceptSelfCommand(message,sock,this.config,this.db.get('bot.sentIds',[]),prefix,senderNumber)&&!ownGameReply)continue;
        this.selfCommandsSeen??=new Set();
        if(this.selfCommandsSeen.has(message.key.id))continue;
        this.selfCommandsSeen.add(message.key.id);
        if(this.selfCommandsSeen.size>1000)this.selfCommandsSeen.delete(this.selfCommandsSeen.values().next().value);
      }
      if(!claimIncoming(message,type,this.startedAt,this.db))continue;
      this.db.increment('messages.received');
      const ctx=this.getCtx(message,sock,identity);ctx.groupCount=this._groupCount||0;
      // Linked senders handle their own commands; an active group game stays with its host.
      if(!groupGameHost&&this.sessions?.handlesSender(message,this,text,isCommand))continue;
      // Forward the verified event now; do not wait for another socket to receive a copy.
      if(groupGameHost&&groupGameHost!==this){
        if(isCommand){
          const [name,...args]=text.slice(prefix.length).trim().split(/\s+/);
          const outcome=await executeCommand(ctx,name,args,false);
          if(outcome?.message&&!outcome.sentToOwner)await ctx.reply(outcome.message);
        }else await this.sessions.executeGameReply(ctx,text,groupGameHost);
        continue;
      }
      if(ctx.isGroup&&this.db.get('mode','private')==='public'){await this.moderateIncoming(ctx,text);}
      if(text&&!isCommand&&(this.db.get('mode','private')==='public'||ctx.isOwner)){
        if(groupGameHost&&this.sessions?.claimGroupGame&&!this.sessions.claimGroupGame(message))continue;
        if(await this.games.reply(ctx,text))continue;
      }
      if(await this.away.handle(ctx,text))continue;
      if(!text)continue;
      if(this.db.get('mode','private')==='private'&&!ctx.isOwner){
        const requested=isCommand?text.slice(prefix.length).trim().split(/\s+/)[0].toLowerCase():'';
        if(!commandMap.get(requested)?.allowPrivate)continue;
      }
      if(ctx.config?.name==='RAYMON V2'&&!isCommand){
        const candidate=text.match(/https?:\/\/[^\s<>()]+/i)?.[0];
        if(candidate){
          try{
            const url=new URL(candidate),host=url.hostname.toLowerCase().replace(/^www\./,'');
            if(url.protocol==='https:'&&(host==='tiktok.com'||host.endsWith('.tiktok.com')||host==='instagram.com'||host.endsWith('.instagram.com'))){
              const commandPrefix=ctx.prefix||ctx.config.prefix||'.';await ctx.reply('I detected a '+(host.includes('instagram')?'public Instagram':'public TikTok')+' link. Use '+commandPrefix+'download preview '+candidate+' to inspect it, or '+commandPrefix+'download '+candidate+' medium video to add it to your download queue.');
              continue;
            }
          }catch{}
        }
      }
      if(isCommand){
        let [name,...args]=text.slice(prefix.length).trim().split(/\s+/);if(!name)continue;
        if(name.toLowerCase()==='quiz'&&args[0]?.toLowerCase()==='stop')name='quizstop';
        this.db.increment('commands.total');
        const outcome=await executeCommand(ctx,name,args,false);
        if(outcome?.message&&!outcome.sentToOwner)await sock.sendMessage(jid,{text:outcome.message,...(outcome.mentions?{mentions:outcome.mentions}:{})},{quoted:message});
        continue;
      }
      const botJid=ctx.botJid;
      const botNumber=String(botJid.split('@')[0]).split(':')[0];
      const mentioned=(message.message.extendedTextMessage?.contextInfo?.mentionedJid||[]).some(x=>jidNormalizedUser(x)===botJid||x.split('@')[0]===botNumber);
      const replied=ctx.quoted?.participant&&jidNormalizedUser(ctx.quoted.participant)===botJid;
      const named=/\braymon(?:\s+bot)?\b/i.test(text);
      const explicit=mentioned||replied||named;
      const autoPrivate=!ctx.isGroup&&this.db.get('autoReply',false);
      if(!explicit&&!autoPrivate)continue;
      if(this.db.get('mode','private')==='private'&&!ctx.isOwner)continue;
      if(ctx.isGroup&&!explicit)continue;
      if(!this.ai.available){if(explicit)await ctx.reply('I’m RAYMON BOT 🤖. Gemini isn’t configured yet; the owner can add GEMINI_API_KEY in the host settings.');continue;}
      const cleaned=text.replace(/@\d+/g,'').replace(/\braymon(?:\s+bot)?\b[:,]?/ig,'').trim()||text;
      const result=await this.ai.respond(ctx,cleaned,{allowCommands:true});
      if(this.sessionPaused?.()||await this.sessions?.isSenderBanned?.(senderNumber,sender,sock))continue;
      if(result.type==='command'){
        const outcome=await executeCommand(ctx,result.name,Array.isArray(result.args)?result.args:[],true);
        if(outcome?.message)await sock.sendMessage(jid,{text:outcome.message,...(outcome.mentions?{mentions:outcome.mentions}:{})},{quoted:message});
      }else if(result.text)await ctx.reply(result.text);
    }
  }
  async handleStatus(message,sock){
    this.statusHandler??=new StatusReactions(this);
    return this.statusHandler.handle(message,sock);
  }
  async moderateIncoming(ctx,text){
    const cfg=this.db.group(ctx.jid);if(!Object.keys(cfg).length)return;
    const sender=ctx.sender;if(await ctx.isGroupAdmin(sender,ctx.jid)||sender===ctx.botJid)return;
    const history=flood.get(`${ctx.jid}:${sender}`)||[];const now=Date.now();const recent=history.filter(t=>now-t<8000);recent.push(now);flood.set(`${ctx.jid}:${sender}`,recent);
    const floodHit=cfg.antiflood&&recent.length>=6;const dupKey=`${ctx.jid}:${sender}:last`;const prev=flood.get(dupKey);const spamHit=cfg.antispam&&text&&prev?.text===text&&now-prev.time<30000;
    if(text)flood.set(dupKey,{text,time:now});
    const linkHit=cfg.antilink&&/(https?:\/\/|www\.|wa\.me\/|chat\.whatsapp\.com\/)/i.test(text);
    if(!(floodHit||spamHit||linkHit)||!await ctx.isGroupAdmin(ctx.botJid,ctx.jid))return;
    try{await ctx.sock.sendMessage(ctx.jid,{delete:ctx.message.key});await ctx.sock.sendMessage(ctx.jid,{text:`🚫 @${sender.split('@')[0]}: ${linkHit?'links are disabled':spamHit?'repeated messages are blocked':'please slow down'}.`,mentions:[sender]});}catch(e){logger.warn({err:e},'Could not apply group moderation; bot may lack admin rights.');}
  }
  async onParticipants(update,sock){
    if(this.sessionPaused?.())return;
    if(this.db.get('mode','private')!=='public')return;
    const cfg=this.db.group(update.id);if(!update.participants?.length)return;
    for(const item of update.participants){const participant=typeof item==='string'?item:item.id;if(!participant)continue;const name=`@${participant.split('@')[0]}`;if(update.action==='add'&&cfg.welcome)await sock.sendMessage(update.id,{text:`👋 Welcome ${name}!${cfg.rules?`\nPlease read the group rules with .rules.`:''}`,mentions:[participant]});if(update.action==='remove'&&cfg.goodbye)await sock.sendMessage(update.id,{text:`Goodbye ${name} 👋`,mentions:[participant]});}
  }
  async getGroupCount(sock){if(this.groupCountAt&&Date.now()-this.groupCountAt<60000)return this._groupCount||0;try{const groups=await sock.groupFetchAllParticipating();this._groupCount=Object.keys(groups).length;this.groupCountAt=Date.now();return this._groupCount;}catch{return this._groupCount??null;}}
  async stop(){
    this.stopping=true;this.restartPending=null;this.away?.stop();this.games?.stop();require('../commands/hack').cancelFor(this.db);
    this.deletedMessages?.clear();
    if(this.reconnectTimer)clearTimeout(this.reconnectTimer);this.reconnectTimer=null;
    if(this.pairTimeout)clearTimeout(this.pairTimeout);
    await this.detachSocket();
    await this.connecting;
    await this.detachSocket();
    await this.statusHandler?.stop();
    this.retryMessages?.close();
  }
}

function extractQuoted(message){const raw=message.message||{};const m=raw.ephemeralMessage?.message||raw;const base=m.extendedTextMessage?.contextInfo||m.imageMessage?.contextInfo||m.videoMessage?.contextInfo||m.documentMessage?.contextInfo;return base?.quotedMessage?{message:base.quotedMessage,participant:base.participant,sender:base.participant,key:{remoteJid:base.remoteJid||message.key.remoteJid,id:base.stanzaId,participant:base.participant,fromMe:base.participant===message.key.remoteJid}}:null;}
function extractText(message){const m=message.ephemeralMessage?.message||message.viewOnceMessage?.message||message.viewOnceMessageV2?.message||message;return m.conversation||m.extendedTextMessage?.text||m.imageMessage?.caption||m.videoMessage?.caption||m.documentMessage?.caption||m.buttonsResponseMessage?.selectedButtonId||m.listResponseMessage?.singleSelectReply?.selectedRowId||m.templateButtonReplyMessage?.selectedId||'';}

function messageSender(message,sock){
  const jid=message.key.remoteJid,isGroup=jid.endsWith('@g.us');
  const sender=message.key.fromMe?sock.user?.id||'':message.key.participant||jid;
  const alternate=message.key.fromMe?null:isGroup?message.key.participantAlt:message.key.remoteJidAlt;
  const senderNumber=[sender,alternate].filter(Boolean).map(jidNormalizedUser)
    .find(id=>/^\d+@s\.whatsapp\.net$/.test(id))?.split('@')[0]||'';
  return {jid,isGroup,sender,senderNumber};
}

function acceptSelfCommand(message,sock,config,sentIds=[],prefix=config.prefix,senderNumber){
  const ownJid=jidNormalizedUser(sock.user?.id||'');
  const remote=jidNormalizedUser(message.key.remoteJid||'');
  const ownLid=sock.user?.lid?jidNormalizedUser(sock.user.lid):null;
  const verifiedSelfChat=!!message.key?.fromMe&&(remote===ownJid||!!ownLid&&remote===ownLid);
  if(!isOwnerJid(config,ownJid)&&!verifiedSelfChat&&!(message.key?.fromMe&&isOwnerNumber(config,senderNumber)))return false;
  if(!/@(s\.whatsapp\.net|lid|g\.us)$/.test(remote))return false;
  if(!message.key.id||sentIds.includes(message.key.id))return false;
  return extractText(message.message).trim().startsWith(prefix);
}
module.exports={RaymonBot,extractText,extractQuoted,logger,acceptSelfCommand,protocolLogger};
