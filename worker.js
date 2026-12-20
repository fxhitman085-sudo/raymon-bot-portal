const {Community}=require('./community');
const fs=require('node:fs/promises');
const path=require('node:path');
const settings=require('./bot-settings');
const galleryByDb=new WeakMap();
function randomInt(max){return Math.floor(Math.random()*max);}
const PAIR_CODE_WAIT=75_000;
function safePairDiagnostic(error){
  const statusCode=Number(error?.statusCode||error?.output?.statusCode);
  const name=typeof error?.name==='string'&&/^[A-Za-z][A-Za-z0-9]{0,59}$/.test(error.name)?error.name:'Error';
  const raw=typeof error?.message==='string'?error.message:'';
  const message=raw.replace(/\+?\d{7,15}/g,'[number]')
    .replace(/[A-Fa-f0-9]{32,}/g,'[redacted]')
    .replace(/(token|password|secret|authorization)\s*[:=]\s*\S+/ig,'$1=[redacted]')
    .replace(/[\r\n\t]+/g,' ').slice(0,160);
  return {name,...(Number.isInteger(statusCode)&&statusCode>0&&statusCode<1000?{statusCode}:{}),...(message?{message}:{})};
}
const validId=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
function samePhone(jid,phone){
  return typeof jid==='string'&&jid.split('@')[1]==='s.whatsapp.net'&&jid.split('@')[0].split(':')[0]===phone.slice(1);
}
class Worker {
  constructor({root,fetcher=fetch,url,token,createBot,clock=Date.now}){
    this.root=root;
    this.fetcher=fetcher;
    this.url=new URL('/internal/sync',url);
    this.token=token;
    this.createBot=createBot;
    this.clock=clock;
    this.entries=new Map();
    this.authorizedUntil=0;
    this.community=new Community({root,clock});
  }
  async tick(){
    const now=this.clock();
    const reports=[...this.entries.values()].map(e=>{
      const code=e.task.intent==='pair'&&e.task.pairUntil>now&&e.bot?.sock===e.codeSocket&&
        !e.bot?.socketClosed?e.code:null;
      const noCode=e.task.intent==='pair'&&!e.codeIssued&&!e.verified&&now-e.started>=PAIR_CODE_WAIT;
      return {id:e.task.id,generation:e.task.generation,restart:e.task.restart,
        status:e.failure||(noCode?'pair_no_code':e.verified&&e.bot?.connected?'online':code?'code':'connecting'),
        ...(e.communityResult?{community:e.communityResult}:{}),
        ...(code?{code}:{}),...(e.failureDetail?{diagnostic:e.failureDetail}:{}),...(e.groupResult?{groups:e.groupResult}:{}),...(e.bot?.portalUpdates&&!e.failure?{settings:{
          appliedRevision:e.bot.db.get('portal.settingsRevision'),values:settings.read(e.bot)
        }}:{})};
    });
    try{
      const response=await this.fetcher(this.url,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+this.token},
        body:JSON.stringify({reports}),signal:AbortSignal.timeout(4000)});
      if(!response.ok)throw new Error('Control plane unavailable');
      const {deployments}=await response.json();
      if(!Array.isArray(deployments)||deployments.length>30)throw new Error('Invalid control response');
      const tasks=new Map();
      for(const d of deployments){
        if(!validId(d?.id)||!validId(d.generation)||!/^\+[1-9][0-9]{7,14}$/.test(d.phone)||
          !['pair','run'].includes(d.intent)||!Number.isFinite(d.permitUntil)||!Number.isFinite(d.pairUntil))throw new Error('Invalid deployment');
        tasks.set(d.id,d);
      }
      this.authorizedUntil=this.clock()+12_000;
      if(this.closed)return;
      for(const [id,entry] of this.entries){
        const task=tasks.get(id);
        if(!task||task.generation!==entry.task.generation||task.restart!==entry.task.restart||entry.failure)await this.stopEntry(id,entry);
      }
      for(const task of tasks.values()){
        if(this.closed)return;
        const entry=this.entries.get(task.id);
        if(entry){
          if(entry.bot?.portalUpdates&&task.settings)settings.apply(entry.bot,task.settings);
          if(entry.menuRevision!==task.menuRevision&&!entry.menuLoading)this.loadMenu(entry,task.menuRevision??null);
          entry.task=task;
          if(task.recruitment&&!entry.recruiting&&entry.bot?.connected&&entry.bot.canProcessMessages?.())
            entry.recruiting=this.recruitNotice(entry,task).catch(()=>console.warn('Recruitment notification pending')).finally(()=>{entry.recruiting=null;});
          if(task.summons?.length&&!entry.mailing&&entry.bot?.connected&&entry.bot.canProcessMessages?.()){
            entry.mailing=this.deliverSummons(entry).catch(()=>console.warn('Support delivery pending')).finally(()=>{entry.mailing=null;});
          }
          this.community.run(entry,()=>!this.closed&&this.entries.get(task.id)===entry&&
            entry.verified&&!entry.failure&&entry.bot?.connected&&!entry.bot.socketClosed&&
            this.clock()<Math.min(entry.task.permitUntil,this.authorizedUntil));
          if(task.groups)this.groupSettings(entry,task.groups);
          else entry.groupResult=null;
          if(task.intent==='run')entry.code=null;
        }else await this.startEntry(task);
      }
    }catch{
      if(this.authorizedUntil<=this.clock()){
        for(const [id,entry] of this.entries)await this.stopEntry(id,entry);
      }
      throw new Error('Portal control connection unavailable');
    }
  }
  async recruitNotice(entry,task){
    const {id,round}=task.recruitment;
    const receipt=async state=>{
      const res=await this.fetcher(new URL('/internal/recruitment',this.url),{method:'POST',headers:{Authorization:'Bearer '+this.token,'Content-Type':'application/json'},body:JSON.stringify({deployment:task.id,generation:task.generation,id,state}),signal:AbortSignal.timeout(5000)});
      if(!res.ok)throw Error('Recruitment acknowledgment unavailable');
      return (await res.json()).ok;
    };
    const bot=entry.bot;
    if(!bot.portalUpdates?.preference())return receipt('Opted out');
    if(!await receipt('claim'))return;
    let image;
    try{image=await fs.readFile(path.join(__dirname,'bot-runtime/assets/announcements.jpg'));}catch{return receipt('Failed');}
    if(!bot.canProcessMessages()||!bot.connected)return receipt('Failed');
    if(!bot.portalUpdates.preference())return receipt('Opted out');
    try{
      await bot.sock.sendMessage(task.phone.slice(1)+'@s.whatsapp.net',{image,caption:'RAYMON BOT admin recruitment is open. Apply for round '+round+' through Community → Apply for Admin. '+task.applicationUrl},{messageId:id.replaceAll('-','').toUpperCase()});
    }catch(error){return receipt(error?.output?.statusCode===429?'Failed':'Unconfirmed');}
    await receipt('Sent');
  }
  async supportEvent(entry,event){
    const response=await this.fetcher(new URL('/internal/summons',this.url),{
      method:'POST',headers:{Authorization:'Bearer '+this.token,'Content-Type':'application/json'},
      body:JSON.stringify({deployment:entry.task.id,generation:entry.task.generation,...event}),signal:AbortSignal.timeout(10000)
    });
    if(!response.ok)throw Error('Support request could not be processed.');
  }
  async deliverSummons(entry){
    for(const job of entry.task.summons){
      if(!entry.bot.canProcessMessages()||!entry.bot.connected)return;
      const jid=job.recipient.slice(1)+'@s.whatsapp.net';
      await entry.bot.sock.sendMessage(jid,{text:job.body},{messageId:job.id});
      await this.supportEvent(entry,{ack:job.id});
    }
  }
  async supportMessage(entry,m,sock){
    const jid=m.key?.remoteJid,own=entry.task.phone;
    if(!jid||!m.key.id||!/@(s\.whatsapp\.net|lid)$/.test(jid))return false;
    const norm=j=>String(j||'').replace(/:\d+@/,'@');
    const self=m.key.fromMe&&[sock.user?.id,sock.user?.lid,own.slice(1)+'@s.whatsapp.net'].some(j=>norm(j)===norm(jid));
    if(!self&&(own!==require('./community').ADMIN||m.key.fromMe))return false;
    const msg=m.message||{},content=msg.extendedTextMessage||msg.imageMessage;
    const quote=content?.contextInfo?.stanzaId;
    const text=msg.conversation||content?.text||content?.caption||(msg.imageMessage?'Screenshot':'');
    if(!(self&&/^\.admin\s+help(?:\s|$)/i.test(text))&&!/^52A1[A-F0-9]{24}$/.test(quote||''))return false;
    let peer=own;
    if(!self){
      let pn=[jid,m.key.remoteJidAlt].find(j=>j?.endsWith('@s.whatsapp.net'));
      if(!pn)pn=await sock.signalRepository?.lidMapping?.getPNForLID?.(jid);
      if(!pn?.endsWith('@s.whatsapp.net'))return false;
      peer='+'+norm(pn).split('@')[0];
    }
    let image;
    if(msg.imageMessage){
      const chunks=[];let size=0;
      const stream=await require('@whiskeysockets/baileys').downloadContentFromMessage(msg.imageMessage,'image');
      for await(const chunk of stream){
        size+=chunk.length;
        if(size>3*1024*1024)throw Error('Screenshot exceeds 3 MB.');
        chunks.push(chunk);
      }
      image=Buffer.concat(chunks).toString('base64');
    }
    await this.supportEvent(entry,{mid:m.key.id,quote,text,peer,image});
    return true;
  }
  groupSettings(entry,task){
    if(entry.groupRunning||entry.groupResult?.token===task.token||!validId(task.token))return;
    const bot=entry.bot,sock=bot?.sock;
    const active=()=>bot?.canProcessMessages?.()&&bot.connected&&sock===bot.sock&&!bot.socketClosed&&this.clock()<task.expires;
    if(!active())return;
    entry.groupRunning=(async()=>{
      let timer;
      const fetchGroup=promise=>Promise.race([promise,new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(Error('WhatsApp group request timed out')),6000);
      })]);
      const normalize=require('@whiskeysockets/baileys').jidNormalizedUser;
      const aliases=new Set([sock.user?.id,sock.user?.lid,bot.authState?.creds?.me?.lid].filter(Boolean).map(normalize));
      const admin=group=>group?.participants?.some(p=>['admin','superadmin'].includes(p.admin)&&
        [p.id,p.lid,p.phoneNumber,p.jid].filter(Boolean).some(id=>aliases.has(normalize(id))));
      try{
        if(task.action==='list'){
          const all=await fetchGroup(sock.groupFetchAllParticipating());
          if(!active())throw Error('Bot disconnected');
          const groups=Object.values(all).filter(group=>settings.groupId(group.id)&&admin(group)).slice(0,60).map(group=>{
            const saved=bot.db.group(group.id);
            return {id:group.id,name:String(group.subject||group.id).slice(0,120),
              welcome:!!saved.welcome,goodbye:!!saved.goodbye,rules:String(saved.rules||'').slice(0,1500)};
          });
          entry.groupResult={token:task.token,groups};
        }else if(task.action==='save'&&settings.groupId(task.group)){
          const group=await fetchGroup(sock.groupMetadata(task.group));
          if(!active()||!admin(group))throw Error('Group administrator access required');
          bot.db.setGroup(task.group,{...bot.db.group(task.group),...settings.groupOptions(task.values)});
          entry.groupResult={token:task.token};
        }else throw Error('Invalid group settings request');
      }catch{
        entry.groupResult={token:task.token,error:true};
      }finally{clearTimeout(timer);}
    })().catch(()=>{entry.groupResult={token:task.token,error:true};}).finally(()=>{entry.groupRunning=null;});
  }
  loadMenu(entry,revision){
    entry.menuLoading=(async()=>{
      if(!revision){
        if(entry.bot?.db)galleryByDb.delete(entry.bot.db);
        entry.menuRevision=null;return;
      }
      const url=new URL('/internal/menu/'+entry.task.id,this.url);
      const response=await this.fetcher(url,{
        method:'GET',headers:{Authorization:'Bearer '+this.token},signal:AbortSignal.timeout(9000)
      });
      if(!response.ok)throw Error('Menu settings unavailable');
      const menu=await response.json();
      if(this.entries.get(entry.task.id)!==entry||!entry.bot?.db)return;
      if(!menu.enabled||!Array.isArray(menu.images)||!menu.images.length){
        galleryByDb.delete(entry.bot.db);
      }else{
        const images=menu.images.slice(0,10).filter(b64=>typeof b64==='string'&&b64.length<=1_500_000)
          .map(b64=>Buffer.from(b64,'base64')).filter(bytes=>bytes.length&&bytes.length<=1024*1024);
        if(images.length)galleryByDb.set(entry.bot.db,{mode:menu.mode,images,index:0});
        else galleryByDb.delete(entry.bot.db);
      }
      entry.menuRevision=revision;
    })().catch(()=>{console.warn('Could not refresh menu gallery; previous menu remains available.');})
      .finally(()=>{entry.menuLoading=null;});
  }
  async startEntry(task){
    const dir=path.join(this.root,task.id);
    const authDir=path.join(dir,'auth-'+task.generation);
    const entry={task,verified:false,code:null,codeIssued:false,started:this.clock()};
    this.entries.set(task.id,entry);
    try{
      await fs.mkdir(dir,{recursive:true,mode:0o700});
      if(task.intent==='run'){
        const creds=JSON.parse(await fs.readFile(path.join(authDir,'creds.json'),'utf8'));
        if(!creds.registered||!samePhone(creds.me?.id,task.phone)){
          entry.failure='needs_pairing';
          return;
        }
      }
      const {bot,close}=await this.createBot({dir,authDir,phone:task.phone,id:task.id,botType:task.botType||'raymon',task});
      bot.sessions??={};
      bot.sessions.onlineAdmins=async()=>{
        const response=await this.fetcher(new URL('/internal/online-admins',this.url),{
          headers:{Authorization:'Bearer '+this.token},signal:AbortSignal.timeout(4000)
        });
        if(!response.ok)throw Error('Staff directory unavailable');
        return (await response.json()).admins;
      };
      entry.bot=bot;
      entry.close=close;
      const allowed=()=>!this.closed&&this.entries.get(task.id)===entry&&entry.verified&&!entry.failure&&
        this.clock()<Math.min(entry.task.permitUntil,this.authorizedUntil);
      bot.canProcessMessages=allowed;
      for(const name of ['onMessages','onParticipants','handleStatus']){
        if(typeof bot[name]!=='function')continue;
        const handle=bot[name].bind(bot);
        bot[name]=async(...args)=>allowed()?handle(...args):undefined;
      }
      if(typeof bot.onMessages==='function'){
        const handle=bot.onMessages.bind(bot);
        bot.onMessages=async(batch,sock)=>{
          if(batch?.type!=='notify'||!allowed())return handle(batch,sock);
          const remaining=[];
          for(const m of batch.messages){
            try{if(!await this.supportMessage(entry,m,sock))remaining.push(m);}
            catch{console.warn('Support event failed');await sock.sendMessage(m.key.remoteJid,{text:'Support could not receive that message. Please retry or open your case in the portal.'}).catch(()=>{});}
          }
          if(remaining.length)return handle({...batch,messages:remaining},sock);
        };
      }
      if(bot.portalUpdates&&task.settings)settings.apply(bot,task.settings);
      bot.onPairCode=async code=>{
        if(entry.task.intent==='pair'&&entry.task.pairUntil>this.clock()&&bot.sock&&!bot.socketClosed){
          const normalized=String(code);
          if(!/^[a-z0-9]{8}$/i.test(normalized)){entry.failure='pair_failed';return;}
          entry.code=normalized;
          entry.codeIssued=true;
          entry.codeSocket=bot.sock;
        }
      };
      bot.onConnected=async()=>{
        const own=bot.authState?.creds?.me?.id||bot.sock?.user?.id;
        entry.verified=samePhone(own,task.phone);
        entry.code=null;
        if(!entry.verified)entry.failure=entry.task.intent==='pair'?'pair_failed':'needs_pairing';
      };
      bot.onLoggedOut=async()=>{entry.failure='needs_pairing';entry.code=null;};
      bot.onPairError=async error=>{
        entry.failure='pair_failed';entry.code=null;
        entry.failureDetail=safePairDiagnostic(error);
        console.warn('[pairing] WhatsApp rejected or failed the pairing-code request:',JSON.stringify(entry.failureDetail));
      };
      await bot.start();
      if(bot.loggedOut)entry.failure='needs_pairing';
    }catch(error){
      entry.failure=task.intent==='pair'?'pair_failed':'needs_pairing';
      if(task.intent==='pair'){
        entry.failureDetail=safePairDiagnostic(error);
        console.warn('[pairing] Worker startup failed:',JSON.stringify(entry.failureDetail));
      }
    }
  }
  async stopEntry(id,entry){
    this.entries.delete(id);
    try{await entry.bot?.stop();}catch{console.warn('Could not close a portal bot normally.');}
    if(entry.bot?.db)galleryByDb.delete(entry.bot.db);
    try{await entry.close?.();}catch{console.warn('Could not close a portal bot database normally.');}
  }
  async stop(){
    this.closed=true;
    for(const [id,entry] of this.entries)await this.stopEntry(id,entry);
  }
}

let runtimeVersionPatchReady=false;
async function prepareRuntimeBot(){
  if(runtimeVersionPatchReady)return;
  const fetchLatest=require('@whiskeysockets/baileys').fetchLatestWaWebVersion;
  if(typeof fetchLatest!=='function')throw new Error('Baileys version lookup is unavailable.');
  if(!globalThis.__raymonFetchLatestWaWebVersion){
    const currentFallback=[2,3000,1057620564];
    const validVersion=value=>Array.isArray(value)&&value.length===3&&value.every(n=>Number.isInteger(n)&&n>0);
    const fallback=()=>{
      const configured=String(process.env.WA_WEB_VERSION||'').trim().split('.').map(Number);
      const version=validVersion(configured)?configured:currentFallback;
      return {version,isLatest:false,isFallback:true};
    };
    let cached=null,cachedAt=0,inFlight=null,nextAttemptAt=0,failures=0;
    globalThis.__raymonFetchLatestWaWebVersion=async options=>{
      const now=Date.now();
      const cacheTtl=cached?.isFallback?5*60*1000:20*60*1000;
      if(cached&&now-cachedAt<cacheTtl)return cached;
      if(inFlight)return inFlight;
      if(now<nextAttemptAt)return cached&&now-cachedAt<2*60*60*1000?cached:fallback();
      inFlight=(async()=>{
        try{
          const result=await fetchLatest(options);
          const version=result?.version;
          if(result?.isLatest===true&&!result?.error&&validVersion(version)){
            cached={...result,version:[...version]};cachedAt=Date.now();failures=0;nextAttemptAt=0;
            return cached;
          }
          failures++;
          nextAttemptAt=Date.now()+Math.min(10*60*1000,30*1000*2**Math.min(failures,5));
          cached=fallback();cachedAt=Date.now();
          return cached;
        }catch{
          failures++;
          nextAttemptAt=Date.now()+Math.min(10*60*1000,30*1000*2**Math.min(failures,5));
          cached=fallback();cachedAt=Date.now();
          return cached;
        }finally{inFlight=null;}
      })();
      return inFlight;
    };
  }
  const file=path.join(__dirname,'bot-runtime/lib/bot.js');
  let source=await fs.readFile(file,'utf8');
  const original="const {makeWASocket,useMultiFileAuthState,DisconnectReason,jidNormalizedUser,Browsers,fetchLatestWaWebVersion}=require('@whiskeysockets/baileys');";
  const replacement="const {makeWASocket,useMultiFileAuthState,DisconnectReason,jidNormalizedUser,Browsers}=require('@whiskeysockets/baileys');\nconst fetchLatestWaWebVersion=globalThis.__raymonFetchLatestWaWebVersion||require('@whiskeysockets/baileys').fetchLatestWaWebVersion;";
  if(source.includes(original))source=source.replace(original,replacement);
  else if(!source.includes('globalThis.__raymonFetchLatestWaWebVersion'))throw new Error('Could not safely install the shared WhatsApp Web version lookup.');
  const reconnectOriginal='this.scheduleReconnect(code===DisconnectReason.restartRequired?250:undefined);return;';
  const reconnectPatched='this.scheduleReconnect(code===DisconnectReason.restartRequired?250:code===405?60_000+Math.floor(Math.random()*30_000):undefined);return;';
  if(source.includes(reconnectOriginal))source=source.replace(reconnectOriginal,reconnectPatched);
  await fs.writeFile(file,source,{mode:0o600});
  runtimeVersionPatchReady=true;
}
async function createRuntimeBot({dir,authDir,phone,id,botType='raymon',task={},usageUrl,usageToken,fetcher=fetch}){
  if(botType==='raymon_v2'){
    // Reuse the complete, tested Raymon command/media runtime while keeping V2's
    // database, WhatsApp auth directory, prefix, AI identity and Groq key isolated.
    const runtime=await createRuntimeBot({dir,authDir,phone,id,botType:'raymon',task});
    const bot=runtime.bot;
    // V2 uses the shared presentation layer: one artwork message with its menu caption.
    const cfg=require('./bot-runtime-v2/config');
    const {GroqAssistant}=require('./bot-runtime-v2/lib/ai');
    const {Storage}=require('./bot-runtime-v2/lib/storage');
    const warningStore=await new Storage(path.join(dir,'v2-group-state')).open();
    bot.config.name='RAYMON V2';
    // The number paired to this deployment is its owner identity. The shared
    // runtime's global OWNER_NUMBER must not override the per-deployment owner.
    bot.config.ownerNumber=String(phone).replace(/\D/g,'');
    bot.config.maxMediaBytes=50*1024*1024;
    bot.db.set('mode','private');
    const savedPrefix=bot.db.get('prefix');
    if(!savedPrefix||savedPrefix===',')bot.db.set('prefix','.');
    bot.db.set('release.public-status-v1',true);
    bot.ai=new GroqAssistant({
      dataDir:path.join(dir,'v2-ai-data'),
      apiKey:task.groqApiKey||process.env.GROQ_API_KEY||cfg.groqApiKey,
      model:cfg.groqModel,
      aiName:task.aiName||cfg.aiName,
      onUsage:async kind=>{
        const response=await fetcher(new URL('/internal/v2-usage',usageUrl),{
          method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+usageToken},
          body:JSON.stringify({deployment:id,generation:task.generation,kind}),
          signal:AbortSignal.timeout(8000)
        });
        const result=await response.json().catch(()=>({}));
        if(!response.ok)throw new Error(response.status===409?result.error||'Not enough coins to use RAYMON V2 AI.':'Coin billing is temporarily unavailable.');
        return result;
      }
    });
    // Extract actual user-facing text directly from Baileys message content.
    // Do not rely on the legacy helper here: some versions return a structured
    // extraction result rather than a plain string, which prevents AI name matching.
    const extractV2Text=content=>{
      if(!content||typeof content!=='object')return '';
      const candidates=[
        content.conversation,
        content.extendedTextMessage?.text,
        content.imageMessage?.caption,
        content.videoMessage?.caption,
        content.documentMessage?.caption,
        content.buttonsResponseMessage?.selectedDisplayText,
        content.listResponseMessage?.title,
        content.templateButtonReplyMessage?.selectedDisplayText
      ];
      return candidates.find(value=>typeof value==='string'&&value.trim())?.trim()||'';
    };
    // V2-only status viewer command. WhatsApp receipts are recorded only when
    // the linked device actually receives them; this does not bypass read receipts.
    const v2StatusFile=path.join(dir,'v2-status-views.json');
    const v2StatusViews=new Map();
    const v2StatusTtl=24*60*60*1000;
    const saveV2StatusViews=async()=>{
      const cutoff=Date.now()-v2StatusTtl;
      const rows=[...v2StatusViews.values()].filter(row=>row.timestamp>=cutoff)
        .sort((a,b)=>b.timestamp-a.timestamp).slice(0,100);
      v2StatusViews.clear();for(const row of rows)v2StatusViews.set(row.id,row);
      const temp=v2StatusFile+'.tmp';
      await fs.writeFile(temp,JSON.stringify(rows),{encoding:'utf8',mode:0o600});
      await fs.rename(temp,v2StatusFile);
    };
    try{
      const saved=JSON.parse(await fs.readFile(v2StatusFile,'utf8'));
      for(const row of Array.isArray(saved)?saved:[]){
        if(row?.id&&Number(row.timestamp)>=Date.now()-v2StatusTtl)
          v2StatusViews.set(row.id,{...row,viewers:Array.isArray(row.viewers)?row.viewers:[]});
      }
    }catch(error){if(error.code!=='ENOENT')console.warn('V2 status-view cache could not be loaded.');}
    const attachV2StatusListeners=sock=>{
      if(!sock?.ev||bot.v2StatusListenerSocket===sock)return;
      bot.v2StatusListenerSocket=sock;
      sock.ev.on('messages.upsert',event=>{
        for(const message of event?.messages||[]){
          const key=message?.key||{};
          if(key.remoteJid!=='status@broadcast'||!key.fromMe||!key.id)continue;
          const timestamp=Number(message.messageTimestamp||Math.floor(Date.now()/1000))*1000;
          v2StatusViews.set(key.id,{id:key.id,timestamp,viewers:[]});
          void saveV2StatusViews().catch(()=>console.warn('V2 status-view cache could not be saved.'));
        }
      });
      sock.ev.on('message-receipt.update',updates=>{
        let changed=false;
        for(const item of updates||[]){
          const key=item?.key||{};
          if(key.remoteJid!=='status@broadcast'||!key.id)continue;
          const row=v2StatusViews.get(key.id);
          if(!row||row.timestamp<Date.now()-v2StatusTtl)continue;
          const receipt=item.receipt||item.update||{};
          const user=receipt.userJid||receipt.participant||key.participant||item.participant;
          const number=String(user||'').split('@')[0].split(':')[0].replace(/\\D/g,'');
          if(!number)continue;
          const viewedAt=Number(receipt.readTimestamp||receipt.receiptTimestamp||receipt.timestamp||0);
          const old=row.viewers.find(viewer=>viewer.number===number);
          if(old){if(viewedAt)old.viewedAt=viewedAt;}
          else row.viewers.push({number,viewedAt});
          changed=true;
        }
        if(changed)void saveV2StatusViews().catch(()=>console.warn('V2 status-view cache could not be saved.'));
      });
    };
    const originalStart=bot.start.bind(bot);
    bot.start=async(...args)=>{const result=await originalStart(...args);attachV2StatusListeners(bot.sock);return result;};
    const v2MessageText=message=>{
      const content=message?.message||{};
      return [content.conversation,content.extendedTextMessage?.text,content.imageMessage?.caption,
        content.videoMessage?.caption,content.documentMessage?.caption].find(value=>typeof value==='string'&&value.trim())?.trim()||'';
    };
    const originalMessages=bot.onMessages.bind(bot);
    bot.onMessages=async(batch,sock)=>{
      attachV2StatusListeners(sock);
      if(batch?.type==='notify'){
        // Intercept .ssview before the shared Raymon handler can reject it.
        const remaining=[];
        for(const incoming of batch.messages||[]){
          const incomingText=v2MessageText(incoming);
          const prefix=bot.db.get('prefix')||bot.config.prefix||'.';
          const normalizedPrefix=String(prefix).toLowerCase();
          const commandText=incomingText.trim();
          // Accept the active V2 prefix and the legacy comma prefix while old paired sessions roll forward.
          const commandBody=commandText.replace(/^[.,]/,'').trimStart().toLowerCase();
          const getDpCommand='getdp';
          const getGdpCommand='getgdp';
          if((commandText.startsWith(normalizedPrefix)||/^[.,]/.test(commandText))&&(commandBody===getDpCommand||commandBody.startsWith(getDpCommand+' '))){
            const chatJid=incoming.key?.remoteJid||'';
            const isGroup=chatJid.endsWith('@g.us');
            const mentions=incoming.message?.extendedTextMessage?.contextInfo?.mentionedJid||[];
            const targetJid=isGroup?mentions[0]:chatJid;
            if(!targetJid){
              await sock.sendMessage(chatJid,{text:isGroup?'Use .getdp @mention to get a group member profile picture.':'I could not identify this chat contact.'},{quoted:incoming});
            }else{
              try{
                const picture=await sock.profilePictureUrl(targetJid,'image');
                if(!picture)throw new Error('unavailable');
                const number=String(targetJid).split('@')[0].split(':')[0];
                await sock.sendMessage(chatJid,{image:{url:picture},caption:'🖼️ *PROFILE PICTURE*\n'+(isGroup?'Member: @'+number:'Contact: '+number)+'\n_RAYMON V2_',...(isGroup?{mentions:[targetJid]}:{})},{quoted:incoming});
              }catch{
                await sock.sendMessage(chatJid,{text:'I could not access that profile picture. It may be private or unavailable.'},{quoted:incoming});
              }
            }
            continue;
          }
          if((commandText.startsWith(normalizedPrefix)||/^[.,]/.test(commandText))&&commandBody===getGdpCommand){
            const chatJid=incoming.key?.remoteJid||'';
            if(!chatJid.endsWith('@g.us')){
              await sock.sendMessage(chatJid,{text:'.getgdp can only be used inside a group chat.'},{quoted:incoming});
            }else{
              try{
                const picture=await sock.profilePictureUrl(chatJid,'image');
                if(!picture)throw new Error('unavailable');
                await sock.sendMessage(chatJid,{image:{url:picture},caption:'🖼️ *GROUP PROFILE PICTURE*\\n_RAYMON V2_'},{quoted:incoming});
              }catch{
                await sock.sendMessage(chatJid,{text:'I could not access this group picture. It may be private or unavailable.'},{quoted:incoming});
              }
            }
            continue;
          }
          if(incomingText.toLowerCase()===prefix.toLowerCase()+'ssview'){
            const rows=[...v2StatusViews.values()].filter(row=>row.timestamp>=Date.now()-v2StatusTtl)
              .sort((a,b)=>b.timestamp-a.timestamp).slice(0,10);
            const lines=['👁️ *RAYMON V2 — STATUS VIEWERS*','_Recent status activity • Last 24 hours_',''];
            if(!rows.length){
              lines.push('No recent status-view records are available.');
            }
            let total=0;
            rows.forEach((row,index)=>{
              const postedAt=new Date(row.timestamp);
              lines.push('*'+(index+1)+'. STATUS UPDATE*');
              lines.push('🗓️ '+postedAt.toLocaleDateString()+' • '+postedAt.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}));
              if(!row.viewers.length){
                lines.push('   _No viewer details received for this status._');
              }else{
                lines.push('👀 *'+row.viewers.length+' '+(row.viewers.length===1?'viewer':'viewers')+'*');
                row.viewers.slice(0,50).forEach((viewer,viewerIndex)=>{
                  total++;
                  const viewedAt=Number(viewer.viewedAt);
                  const viewedTime=viewedAt?new Date(viewedAt*1000).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}):'Time unavailable';
                  lines.push((viewerIndex+1)+'.  +'+viewer.number);
                  lines.push('    🕒 '+viewedTime);
                });
              }
              lines.push('────────────────');
            });
            lines.push('*TOTAL VIEWER ENTRIES: '+total+'*');
            lines.push('');
            lines.push('_Only viewer information WhatsApp sends to this device is shown. Read-receipt settings may limit what appears._');
            await sock.sendMessage(incoming.key.remoteJid,{text:lines.join('\n')},{quoted:incoming});
            continue;
          }
          remaining.push(incoming);
        }
        // Isolate messages so one failing command cannot discard the rest of a batch.
        for(const incoming of remaining){
          try{await originalMessages({...batch,messages:[incoming]},sock);}
          catch(error){
            bot.log?.error?.({event:'v2_base_handler_failed',...safeWhatsAppError(error)},'RAYMON V2 command processing failed; the error was safely recorded.');
            const incomingText=extractV2Text(incoming.message);
            const prefix=bot.db.get('prefix')||bot.config.prefix||'.';
            if(incomingText.startsWith(prefix)&&incoming.key?.remoteJid){
              await sock.sendMessage(incoming.key.remoteJid,{text:'I received your command, but could not complete it. Please try again.'},{quoted:incoming}).catch(()=>{});
            }
          }
        }
      }else await originalMessages(batch,sock);
      if(batch?.type!=='notify'||!bot.canProcessMessages?.())return;
      for(const message of batch.messages||[]){
        const fromMe=!!message.key?.fromMe;
        const jid=message.key?.remoteJid||'';
        const normalizeJid=value=>String(value||'').replace(/:\d+@/,'@');
        const selfJids=[sock.user?.id,sock.user?.lid,bot.authState?.creds?.me?.id,bot.authState?.creds?.me?.lid,phone.slice(1)+'@s.whatsapp.net']
          .filter(Boolean).map(normalizeJid);
        let mappedSelf=false;if(fromMe&&jid.endsWith('@lid')){try{const mapped=await sock.signalRepository?.lidMapping?.getPNForLID?.(jid);mappedSelf=String(mapped||'').replace(/:\d+@/,'@').split('@')[0]===String(phone).replace(/\D/g,'');}catch{}}const selfChat=fromMe&&(selfJids.includes(normalizeJid(jid))||mappedSelf);
        if((fromMe&&!selfChat)||!message.message||!bot.canProcessMessages?.())continue;
        if(!jid||jid==='status@broadcast')continue;
        const text=extractV2Text(message.message);
        if(!text)continue;
        if(fromMe&&(bot.v2ReplyEchoes?.has(text)||!bot.ai.detect(text)))continue;
        const source=[message.key.participant,message.key.participantAlt,message.key.remoteJidAlt,message.key.remoteJid]
          .find(value=>typeof value==='string'&&value.endsWith('@s.whatsapp.net'))||'';
        const sender=fromMe?String(phone).replace(/\D/g,''):source.split('@')[0].split(':')[0];
        if(!/^\d{7,15}$/.test(sender))continue;
        if(jid.endsWith('@g.us')&&/(?:https?:\/\/|www\.)[^\s<>()]+/i.test(text)){
          try{
            const group=await sock.groupMetadata(jid);
            const participantId=message.key.participant||'';
            const participant=group.participants.find(item=>[item.id,item.phoneNumber,item.jid].includes(participantId));
            const admins=await bot.sessions?.onlineAdmins?.()||[];
            const staff=admins.some(item=>String(item.phone||'').replace(/\D/g,'')===sender);
            const exempt=sender===bot.config.ownerNumber||staff||['admin','superadmin'].includes(participant?.admin);
            if(!exempt){
              const count=await warningStore.warn(jid,sender);
              await sock.sendMessage(jid,{text:'⚠️ @'+sender+' links are restricted. Warning '+count+'/3.',mentions:[participantId||jid]});
              if(count>=3){
                try{
                  await sock.groupParticipantsUpdate(jid,[participantId],'remove');
                  await warningStore.clear(jid,sender);
                }catch{
                  await sock.sendMessage(jid,{text:'Warning limit reached, but I could not remove the member. Check my admin permissions.'});
                }
              }
            }
          }catch(error){bot.log?.warn?.({event:'v2_link_warning_failed'},'V2 link warning could not be applied.');}
        }
        const quote=message.message.extendedTextMessage?.contextInfo;
        const own=String(sock.user?.id||'').replace(/:\d+@/,'@');
        const quoted=!!quote?.quotedMessage&&(!jid.endsWith('@g.us')||String(quote.participant||'').replace(/:\d+@/,'@')===own);
        try{
          const reply=await bot.ai.answer(sender,text,{quoted,displayName:message.pushName||'User'});
          if(reply&&bot.canProcessMessages?.()){
            if(fromMe){
              bot.v2ReplyEchoes??=new Set();
              bot.v2ReplyEchoes.add(reply);
              if(bot.v2ReplyEchoes.size>100)bot.v2ReplyEchoes.delete(bot.v2ReplyEchoes.values().next().value);
            }
            await sock.sendMessage(jid,{text:reply},{quoted:message});
          }
        }catch(error){
          if(bot.canProcessMessages?.())await sock.sendMessage(jid,{text:/not enough coins/i.test(String(error.message||''))?String(error.message):'AI is temporarily unavailable. Please try again shortly.'},{quoted:message}).catch(()=>{});
          bot.log?.warn?.({event:'v2_groq_request_failed'},'V2 Groq request failed.');
        }
      }
    };
    const originalParticipants=bot.onParticipants.bind(bot);
    bot.onParticipants=async(update,sock)=>{
      await originalParticipants(update,sock);
      if(update?.action==='remove')for(const participant of update.participants||[])
        await warningStore.clear(update.id,String(participant).split('@')[0].split(':')[0]);
    };
    return {bot,close:async()=>{await warningStore.writeQueue;await runtime.close?.();}};
  }
  await prepareRuntimeBot();
  const config=require('./bot-runtime/config');
  const {RaymonBot}=require('./bot-runtime/lib/bot');
  const {Database}=require('./bot-runtime/lib/database');
  const {UpdateAlerts}=require('./bot-runtime/lib/updates');
  const {commandMap}=require('./bot-runtime/lib/commands');
  const {createSoundSticker}=require('./soundsticker');
  commandMap.set('soundsticker',createSoundSticker(require('./bot-runtime/commands/media').mediaHelpers));
  const currentMenu=commandMap.get('menu');
  if(currentMenu?.execute&&!currentMenu.__portalV5Gallery){
    commandMap.set('menu',{...currentMenu,__portalV5Gallery:true,async execute(ctx,args){
      const gallery=ctx.db&&galleryByDb.get(ctx.db);
      // V2 owns its native artwork and compact caption menu; keep legacy custom-gallery delivery for Raymon only.
      if(ctx.config?.name==='RAYMON V2')return currentMenu.execute(ctx,args);
      if(!gallery?.images?.length||!ctx.sock?.sendMessage)return currentMenu.execute(ctx,args);
      const jid=(typeof ctx.chat==='string'&&ctx.chat)||(ctx.msg||ctx.message)?.key?.remoteJid;
      if(typeof jid!=='string'||!jid)return currentMenu.execute(ctx,args);
      const image=gallery.mode==='random'?gallery.images[randomInt(gallery.images.length)]:
        gallery.images[gallery.mode==='fixed'?0:gallery.index++%gallery.images.length];
      const {helpText}=require('./bot-runtime/lib/commands');
      const prefix=ctx.prefix||ctx.config?.prefix||'.';
      const caption=[
        '*RAYMON BOT — COMMAND MENU*',
        helpText('',{...ctx,prefix}),
        'Use '+prefix+'help <command> for details.'
      ].join('\\n\\n');
      try{
        if(caption.length<=950){
          await ctx.sock.sendMessage(jid,{image,caption});
        }else{
          await ctx.sock.sendMessage(jid,{image,caption:(ctx.config?.name==='RAYMON V2'?'RAYMON V2 — COMMAND MENU':'RAYMON BOT — COMMAND MENU')});
          for(let i=0;i<caption.length;i+=3500)
            await ctx.sock.sendMessage(jid,{text:caption.slice(i,i+3500)});
        }
        return {ok:true,sent:true};
      }catch{
        return currentMenu.execute(ctx,args);
      }
    }});
  }
  commandMap.set('admin',{name:'admin',category:'General',description:'List online portal administrators',usage:'.admin',allowPrivate:true,
    async execute(ctx){
      try{
        const members=await ctx.sessions.onlineAdmins();
        const lines=members.map(({name,rank,phone},i)=>{
          const role=rank===8?'Founder':'[Level '+rank+'] '+(rank===7?'Chief Admin':rank===6?'Deputy Chief Admin':rank===5?'Senior Admin':'Admin');
          return (i+1)+'. '+name.replace(/[\r\n]+/g,' ')+' → '+role+(phone?' · '+phone:'');
        });
        return {ok:true,message:lines.length?'⚡ RAYMON BOT · Online Admins\n\n'+lines.join('\n'):'No admins are online right now.'};
      }catch{return {ok:false,message:'The staff directory is unavailable. Please try again shortly.'};}
    }
  });
  const announce=commandMap.get('announce');
  if(announce?.mainOwnerOnly)commandMap.set('announce',{
    ...announce,
    mainOwnerOnly:false,
    execute:()=>({ok:false,message:'Use .announce on the main RAYMON BOT hosted on Bot-Hosting.net. Website-deployed bots manage their own WhatsApp account.'})
  });
  for(const command of [...require('./bot-runtime/commands/account'),...require('./bot-runtime/commands/away')]){
    if(!commandMap.has(command.name))commandMap.set(command.name,command);
  }
  if(!commandMap.has('prefix'))commandMap.set('prefix',{
    name:'prefix',description:'Change your command prefix',usage:'.prefix !',category:'Owner controls',ownerOnly:true,
    async execute(ctx,args){
      if(!args.length)return {ok:true,message:'Current prefix: '+ctx.config.prefix};
      try{
        if(args.length!==1)throw Error();
        const {prefix}=settings.validate({prefix:args[0]});
        ctx.db.set('prefix',prefix);
        return {ok:true,message:'Command prefix set to '+prefix};
      }catch{return {ok:false,message:'Use 1–4 punctuation characters for the prefix.'};}
    }
  });
  const {forwardAvailableMedia,remember,diag}=require('./vv');
  const vvCmd=commandMap.get('vv');
  commandMap.set('vv',{...(vvCmd||{name:'vv',description:'Save quoted media to your DM',usage:'.vv',category:'Tools'}),name:'vv',execute:(ctx,args)=>forwardAvailableMedia(ctx,args)});
  const db=await new Database(path.join(dir,'raymon.sqlite')).init();
  // The web deployment begins in private mode and never receives host-wide commands.
  if(!db.get('release.portal-status-default-v1',false)){
    db.set('statusReact',true);
    db.set('statusView',true);
    db.set('release.portal-status-default-v1',true);
  }
  if(!db.get('release.public-status-v1',false))db.set('release.public-status-v1',true);
  const bot=new RaymonBot({...config,ownerNumber:phone.slice(1),pairingNumber:phone.slice(1),
    get prefix(){return db.get('prefix',config.prefix);},
    dataDir:dir,authDir,tempDir:path.join(dir,'tmp'),sessionLabel:'portal-'+id.slice(0,8),maxMediaBytes:16*1024*1024},db);
  const hook=()=>{
    const sock=bot.sock;
    if(sock?.ev&&!sock.__vvHooked){
      sock.__vvHooked=true;
      sock.ev.on('messages.upsert',({messages})=>{for(const m of messages)remember(m,bot);});
    }
  };
  hook();
  const vvTimer=setInterval(hook,1000);
  const sessions={primary:bot,sessions:new Map(),handlesSender:()=>false};
  const updates=new UpdateAlerts(sessions,db);
  const route=updates.route.bind(updates);
  updates.route=account=>bot.canProcessMessages?.()?route(account):null;
  const owner=phone.slice(1)+'@s.whatsapp.net';
  const ownerRecord=()=>updates.store.users().find(user=>user.aliases.includes(owner));
  function registerOwner(){
    return updates.store.register([owner,bot.sock?.user?.lid,bot.authState?.creds?.me?.lid],authDir);
  }
  bot.portalUpdates={
    preference:()=>ownerRecord()?.enabled??true,
    setPreference(enabled){
      const user=registerOwner();
      updates.store.preference(user.jid,enabled);
      updates.wake();
    }
  };
  sessions.updates={
    connected(){
      if(!samePhone(bot.authState?.creds?.me?.id||bot.sock?.user?.id,phone))return;
      registerOwner();
      updates.wake();
    },
    settings(ctx,enabled){
      if(!ctx.isOwner)throw Error('Only the linked owner can change this preference.');
      if(typeof enabled==='boolean')bot.portalUpdates.setPreference(enabled);
      return {enabled:bot.portalUpdates.preference()};
    }
  };
  bot.sessions=sessions;
  return {bot,close:async()=>{clearInterval(vvTimer);await updates.stop();db.close();}};
}

function startWorker({root,url,token}){
  if(!token||token.length<32||!url)throw new Error('Set WORKER_TOKEN and PORTAL_INTERNAL_URL.');
  const worker=new Worker({root,url,token,createBot:createRuntimeBot});
  let timer,running,stopping=false,lastWarning=0,ready=false;
  function schedule(){
    if(stopping)return;
    running=worker.tick().then(()=>{
      if(!ready){ready=true;console.log('Portal pairing worker connected to the portal.');}
    }).catch(()=>{
      ready=false;
      if(Date.now()-lastWarning>30_000){lastWarning=Date.now();console.warn('Portal worker is retrying the control connection.');}
    }).finally(()=>{if(!stopping)timer=setTimeout(schedule,2000);});
  }
  async function stop(){
    if(stopping)return;
    stopping=true;
    clearTimeout(timer);
    worker.closed=true;
    await running;
    await worker.stop();
  }
  schedule();
  return stop;
}

if(require.main===module){
  process.umask(0o077);
  const stop=startWorker({root:path.resolve(process.env.WORKER_DATA_DIR||'./data/worker'),
    url:process.env.PORTAL_INTERNAL_URL,token:process.env.WORKER_TOKEN});
  process.once('SIGTERM',()=>void stop());
  process.once('SIGINT',()=>void stop());
}
module.exports={Worker,samePhone,startWorker,createRuntimeBot};

