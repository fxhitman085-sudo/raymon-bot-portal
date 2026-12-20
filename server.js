const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const {randomBytes,scrypt,timingSafeEqual}=require('node:crypto');
const {promisify}=require('node:util');
const {isIP}=require('node:net');
const sharp=require('sharp');
const {generateRegistrationOptions,verifyRegistrationResponse,generateAuthenticationOptions,verifyAuthenticationResponse}=require('@simplewebauthn/server');
const {Store,PortalError,OWNER_EMAIL,BAN_MESSAGE}=require('./store');
const {startWorker}=require('./worker');
const derive=promisify(scrypt);
const kdf={N:32768,r:8,p:3,maxmem:40*1024*1024};
const dummySalt=randomBytes(16).toString('hex');

const random=()=>randomBytes(32).toString('base64url');
const staticFiles=new Map([['/ban',['ban.html','text/html; charset=utf-8']],['/ban.css',['ban.css','text/css; charset=utf-8']],['/ban.js',['ban.js','text/javascript; charset=utf-8']],['/overdrive.css',['overdrive.css','text/css; charset=utf-8']],['/overdrive.js',['overdrive.js','text/javascript; charset=utf-8']],['/homepage-media.js',['homepage-media.js','text/javascript; charset=utf-8']],['/homepage-media.css',['homepage-media.css','text/css; charset=utf-8']],['/',['index.html','text/html; charset=utf-8']],['/recruitment-ui.js',['recruitment-ui.js','text/javascript; charset=utf-8']],['/identity-ui.js',['identity-ui.js','text/javascript; charset=utf-8']],['/ai-support-ui.js',['ai-support-ui.js','text/javascript; charset=utf-8']],['/app.js',['app.js','text/javascript; charset=utf-8']],['/catalogue-ui.js',['catalogue-ui.js','text/javascript; charset=utf-8']],['/portal-v3-ui.js',['portal-v3-ui.js','text/javascript; charset=utf-8']],['/vip-ui.js',['vip-ui.js','text/javascript; charset=utf-8']],['/cc4.js',['cc4.js','text/javascript; charset=utf-8']],['/community-v5-ui.js',['community-v5-ui.js','text/javascript; charset=utf-8']],['/vip-silver.svg',['vip-silver.svg','image/svg+xml']],['/vip-gold.svg',['vip-gold.svg','image/svg+xml']],['/vip-diamond.svg',['vip-diamond.svg','image/svg+xml']],['/raymon-logo.svg',['raymon-logo.svg','image/svg+xml']],['/raymon-icon.svg',['raymon-icon.svg','image/svg+xml']],['/manifest.webmanifest',['manifest.webmanifest','application/manifest+json; charset=utf-8']],['/service-worker.js',['service-worker.js','text/javascript; charset=utf-8']],['/style.css',['style.css','text/css; charset=utf-8']],['/portal-hero.jpg',['portal-hero.jpg','image/jpeg']],['/raymon-brand.jpg',['bot-runtime/assets/announcements.jpg','image/jpeg']]]);
const equal=(left,right)=>typeof left==='string'&&typeof right==='string'&&Buffer.byteLength(left)===Buffer.byteLength(right)&&timingSafeEqual(Buffer.from(left),Buffer.from(right));
const cookieValue=(req,name)=>req.headers.cookie?.split(';').map(part=>part.trim()).find(part=>part.startsWith(name+'='))?.slice(name.length+1);
const json=(res,code,body)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(body));};
function emailAddress(value){
  if(typeof value!=='string'||value.length>254)return null;
  const email=value.trim().toLowerCase();
  if(!/^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email))return null;
  const [local,host]=email.split('@');
  if(local.length>64||local.startsWith('.')||local.endsWith('.')||local.includes('..'))return null;
  if(!['gmail.com','googlemail.com'].includes(host))return email;
  const mailbox=local.split('+')[0].replace(/\./g,'');
  return /^[a-z0-9]+$/.test(mailbox)?mailbox+'@gmail.com':null;
}
function optionalUsername(value){
  if(value===undefined)return undefined;
  const username=typeof value==='string'?value.trim().toLowerCase():'';
  if(!/^[a-z0-9_]{3,24}$/.test(username))throw new PortalError(400,'Use 3–24 letters, numbers, or underscores for your username.');
  return username;
}
function publicUrl(value){
  try{
    const url=new URL(value);
    return url.protocol==='https:'&&!url.username&&!url.password?url.href:null;
  }catch{return null;}
}
function createMailer(apiKey,from){
  if(!apiKey||!from)return null;
  return async({to,subject,text,id})=>{
    const response=await fetch('https://api.resend.com/emails',{
      method:'POST',signal:AbortSignal.timeout(10_000),
      headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json',...(id?{'Idempotency-Key':id}:{})},
      body:JSON.stringify({from,to:[to],subject,text})
    });
    if(!response.ok)throw new Error('Email provider rejected delivery.');
  };
}
function startRenewalNotices(store,sendMail,origin){
  let active,stopping=false;
  async function deliver(){
    for(const notice of store.pendingRenewalNotices()){
      if(stopping)break;
      const {id,phone,paid_until:paidUntil,email,rate}=notice;
      try{
        await sendMail({to:email,subject:'RAYMON BOT needs coins before renewal',id:'renewal/'+id+'/'+paidUntil,
          text:'Your bot for '+phone+' needs '+rate+' coins to renew. Its current time ends at '+new Date(paidUntil).toUTCString()+
            '. Each bot renews from your shared balance. View your balance and local renewal times at '+origin+'/'});
        store.markRenewalNotice(id,paidUntil);
      }catch{console.error('Could not send a low-balance email. Will retry.');}
    }
  }
  function tick(){
    if(!active)active=deliver().catch(()=>console.error('Could not check renewal notices.')).finally(()=>{active=null;});
  }
  const timer=setInterval(tick,60_000);
  timer.unref();
  tick();
  return async()=>{stopping=true;clearInterval(timer);await active;};
}
function newPassword(value){
  if(typeof value!=='string'||value.length<12||value.length>128)
    throw new PortalError(400,'Choose a password with 12 to 128 characters.');
  return value;
}
async function digest(password,salt=randomBytes(16).toString('hex')){
  const key=await derive(password,Buffer.from(salt,'hex'),64,kdf);
  return salt+':'+key.toString('hex');
}
async function readBody(req,limit){
  const parts=[];let size=0;
  for await(const part of req){
    size+=part.length;
    if(size>limit)throw new PortalError(413,'Request too large.');
    parts.push(part);
  }
  return Buffer.concat(parts);
}
async function body(req,limit=32768){
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))throw new PortalError(415,'Expected JSON.');
  const raw=await readBody(req,limit);
  try{return JSON.parse(raw);}catch{throw new PortalError(400,'Invalid JSON.');}
}
async function avatarJpeg(bytes){
  try{
    const image=sharp(bytes,{limitInputPixels:20_000_000});
    const {format,pages}=await image.metadata();
    if(!['jpeg','png','webp'].includes(format)||pages>1)throw Error('Unsupported image');
    return await image.autoOrient().resize(256,256,{fit:'cover'}).flatten({background:'#ffffff'}).jpeg({quality:84}).toBuffer();
  }catch{throw new PortalError(400,'Choose a valid JPG, PNG, or WebP photo under 3 MB.');}
}

async function catalogueWebp(value){
  if(value===undefined)return undefined;
  if(value===null||value==='')return '';
  if(typeof value!=='string'||value.length>2_800_000)throw new PortalError(413,'Bot logo must be under 2 MB.');
  const match=value.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
  if(!match)throw new PortalError(400,'Choose a JPG, PNG or WebP bot logo.');
  try{
    const bytes=Buffer.from(match[2],'base64');
    if(!bytes.length||bytes.length>2*1024*1024)throw Error('Size');
    const image=sharp(bytes,{limitInputPixels:20_000_000});
    const meta=await image.metadata();
    if(!['jpeg','png','webp'].includes(meta.format)||meta.pages>1)throw Error('Format');
    const webp=await image.autoOrient().resize(420,420,{fit:'contain',withoutEnlargement:true})
      .webp({quality:78,effort:4}).toBuffer();
    if(webp.length>450*1024)throw Error('Output size');
    return 'data:image/webp;base64,'+webp.toString('base64');
  }catch{throw new PortalError(400,'Could not process that logo. Choose a clear JPG, PNG or WebP image under 2 MB.');}
}

async function menuJpeg(bytes){
 try{
  const image=sharp(bytes,{limitInputPixels:12_000_000});
  const {format,pages}=await image.metadata();
  if(!['jpeg','png','webp'].includes(format)||pages>1)throw Error('Unsupported media');
  const jpeg=await image.autoOrient().resize({width:1200,height:675,fit:'inside',withoutEnlargement:true})
    .flatten({background:'#101727'}).jpeg({quality:80,mozjpeg:true}).toBuffer();
  if(jpeg.length>1024*1024)throw Error('Too large');
  return jpeg;
 }catch{throw new PortalError(400,'Choose a valid JPG, PNG or WebP image under 3 MB.');}
}
async function ticketScreenshot(value){
  if(value===undefined)return null;
  if(typeof value!=='string'||value.length>4*1024*1024|| !/^[A-Za-z0-9+/]+={0,2}$/.test(value))
    throw new PortalError(400,'Choose a JPG, PNG, or WebP screenshot under 3 MB.');
  try{
    const image=sharp(Buffer.from(value,'base64'),{limitInputPixels:20_000_000});
    const {format,pages}=await image.metadata();
    if(!['jpeg','png','webp'].includes(format)||pages>1)throw Error('Unsupported image');
    const bytes=await image.autoOrient().resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true})
      .flatten({background:'#ffffff'}).jpeg({quality:82}).toBuffer();
    if(bytes.length>1024*1024)throw Error('Image too large');
    return bytes;
  }catch{throw new PortalError(400,'Choose a valid JPG, PNG, or WebP screenshot under 3 MB.');}
}

async function v3Route({store,req,res,url,user,fresh,rateLimit}){
  const v3=store.v3,id=user.id,route=url.pathname.slice('/api/v3/'.length),method=req.method;
  const query=key=>url.searchParams.get(key);
  const staff=query('staff')==='1', period=query('period')||'daily', previous=Number(query('previous')||0);
  if(method==='GET'){
    if(route==='payments'){
      const review=query('review')==='1';
      if(query('attachment')){
        const payment=v3.payment(id,query('attachment'),review);
        res.writeHead(200,{'Content-Type':'image/jpeg'});
        res.end(payment.screenshot);
      }else json(res,200,v3.paymentRows(id,review,query('before')));
    }
    else if(route==='packages')json(res,200,{packages:v3.packages(id,query('manage')==='1')});
    else if(route==='staff')json(res,200,v3.staff(id));
    else if(route==='staff-search')json(res,200,{accounts:v3.staffSearch(id,query('search'))});
    else if(route==='overview')json(res,200,v3.overview(id));
    else if(route==='rankings')json(res,200,v3.rankings(id,period,previous));
    else if(route==='referrals')json(res,200,v3.referralAdmin(id,period,previous));
    else if(route==='promos'){
      const cursor=Number(query('claimBefore'));
      json(res,200,v3.promos(id,query('promo'),query('before'),cursor>0&&Number.isSafeInteger(cursor)?cursor:null));
    }
    else if(route==='tickets'){
      const stamp=Number(query('stamp')), before=query('before');
      const rank=Number(query('rank')||0);
      const items=v3.ticketInbox(id,staff,before&&Number.isSafeInteger(stamp)?{stamp,id:before,rank:Number.isInteger(rank)&&rank>=0&&rank<=3?rank:0}:null);
      json(res,200,{items:items.slice(0,50),more:items.length>50});
    }else if(route==='ticket'){
      const ticket=query('id')||'';
      if(query('attachment')){
        const screenshot=v3.ticketAttachment(id,ticket,query('attachment'),staff);
        res.writeHead(200,{'Content-Type':'image/jpeg'});
        res.end(screenshot);
      }else json(res,200,v3.ticketView(id,ticket,staff));
    }else return false;
    return true;
  }
  if(method!=='POST'||!['staff','permissions','promos','redeem','onboarding','referrals','tickets','payments','packages'].includes(route))return false;
  if(route==='payments')rateLimit(req,id,'payment-request');
  if(route==='redeem'||route==='tickets'&&!staff)rateLimit(req,id,route==='redeem'?'promo-claim':'support-ticket');
  if(route==='tickets'&&staff)v3.permit(id,'tickets.view');
  const data=await body(req,['tickets','payments'].includes(route)?4*1024*1024+16_384:undefined);
  if(!data||typeof data!=='object'||Array.isArray(data))throw new PortalError(400,'Invalid request.');
  fresh();
  if(route==='payments'){
    if(data.action==='review'){
      return json(res,200,v3.reviewPayment(id,data)),true;
    }
    if(data.action!=='submit')throw new PortalError(400,'Choose a payment action.');
    if(data.screenshot===undefined)throw new PortalError(400,'Upload your payment screenshot.');
    const screenshot=await ticketScreenshot(data.screenshot);
    fresh();
    return json(res,200,v3.submitPayment(id,data,screenshot)),true;
  }
  if(route==='tickets'){
    if(staff&&data.action==='reply')v3.permit(id,'tickets.reply');
    if(data.action==='reply')v3.ticket(id,typeof data.ticketId==='string'?data.ticketId:'',staff);
    const screenshot=['create','reply'].includes(data.action)?await ticketScreenshot(data.screenshot):null;
    fresh();
    return json(res,200,v3.ticketAction(id,staff,data,screenshot)),true;
  }
  let result;
  if(route==='packages')result=v3.savePackage(id,data);
  else if(route==='staff')v3.setStaff(id,data);
  else if(route==='permissions')v3.setPermissions(id,data);
  else if(route==='promos')v3.promoSave(id,data);
  else if(route==='redeem')result=v3.redeem(id,data.code);
  else if(route==='onboarding')v3.saveOnboarding(id,data.step);
  else v3.referralAction(id,data);
  json(res,200,result||{ok:true});
  return true;
}

function createServer({store,origin,workerToken,railwayProxy=false,sendMail=null,links={},mediaDir=path.join(process.cwd(),'data/homepage-media')}){
  fs.mkdirSync(mediaDir,{recursive:true,mode:0o700});
  const mediaManifest=path.join(mediaDir,'campaigns.json');
  const readMediaManifest=()=>{try{const value=JSON.parse(fs.readFileSync(mediaManifest,'utf8'));return {campaigns:Array.isArray(value.campaigns)?value.campaigns:[],library:Array.isArray(value.library)?value.library:[],templates:Array.isArray(value.templates)?value.templates:[]};}catch{return {campaigns:[],library:[],templates:[]};}};
  const writeMediaManifest=value=>{const temp=mediaManifest+'.tmp';fs.writeFileSync(temp,JSON.stringify(value),{mode:0o600});fs.renameSync(temp,mediaManifest);};
  const safeMediaName=name=>typeof name==='string'&&/^[a-f0-9]{32}\.(?:jpg|png|webp|gif|mp4|webm)$/.test(name)?name:null;
  const mediaTypes={'.jpg':'image/jpeg','.png':'image/png','.webp':'image/webp','.gif':'image/gif','.mp4':'video/mp4','.webm':'video/webm'};
  const base=new URL(origin), secure=base.protocol==='https:';
  if(!secure&&!['localhost','127.0.0.1'].includes(base.hostname))throw new Error('PUBLIC_ORIGIN must use HTTPS.');
  if(base.origin!==origin)throw new Error('PUBLIC_ORIGIN must be an origin without a trailing slash.');
  if(!workerToken||workerToken.length<32)throw new Error('Set WORKER_TOKEN to a strong shared secret of at least 32 characters.');
  const sessionName=secure?'__Host-raymon':'raymon';
  const recoveryName=secure?'__Host-raymon-recovery':'raymon-recovery';
  const banAccessName=secure?'__Host-raymon-ban':'raymon-ban';
  const banAccess=new Map();
  const passkeyChallenges=new Map();
  store.db.exec(`CREATE TABLE IF NOT EXISTS raymon_passkeys (
    credential_id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    public_key TEXT NOT NULL, counter INTEGER NOT NULL DEFAULT 0, transports TEXT NOT NULL DEFAULT '[]',
    device_name TEXT NOT NULL, created INTEGER NOT NULL, last_used INTEGER
  ); CREATE INDEX IF NOT EXISTS raymon_passkeys_user ON raymon_passkeys(user_id,created)`);
  const banMember=req=>{const token=cookieValue(req,banAccessName),entry=token&&banAccess.get(token);if(!entry||entry.expires<=Date.now()){if(token)banAccess.delete(token);return null;}const member=store.user(entry.userId);return member?.banned?member:null;};
  const cookie=(name,value,age)=>`${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure?'; Secure':''}`;
  const attempts=new Map();
  let running=0,nextSweep=0;
  function rateLimit(req,email,action){
    const now=Date.now();
    if(now>=nextSweep){
      for(const [key,entry] of attempts)if(entry.until<=now)attempts.delete(key);
      nextSweep=now+60_000;
    }
    const forwarded=String(req.headers['x-real-ip']||'').trim();
    const ip=railwayProxy&&isIP(forwarded)?forwarded:req.socket.remoteAddress;
    const buckets=action==='recruitment-staff' ? [[action+':'+email,600]] : action==='homepage-media-upload' ? [['ip:'+ip,30],[action+':'+email,60]] : action==='homepage-media-manage' ? [['ip:'+ip,180],[action+':'+email,240]] : [['ip:'+ip,30],[action+':'+email,action==='forgot-password'?4:8]];
    for(const [key,limit] of buckets){
      let entry=attempts.get(key);
      if(!entry||entry.until<=now){
        if(attempts.size>=10_000)throw new PortalError(429,'Too many requests. Try again later.');
        entry={count:0,until:now+15*60_000};attempts.set(key,entry);
      }
      if(entry.count>=limit){
        const account=store.user(email);
        if(account&&!account.is_owner)store.aiSupport.recordSecuritySignal(account.id,'rate_limit',action);
        throw new PortalError(429,'Too many attempts. Try again in a few minutes.');
      }
      entry.count++;
    }
  }
  async function passwordWork(password,salt){
    if(running>=2)throw new PortalError(429,'Sign-in is busy. Try again shortly.');
    running++;
    try{return await digest(password,salt);}finally{running--;}
  }
  function finishAuth(res,session,user,status,remember=true){
    if(user.banned)throw new PortalError(403,BAN_MESSAGE);
    const token=random();
    store.logout(session);
    store.putSession(user.id,token);
    res.setHeader('Set-Cookie',remember?cookie(sessionName,token,604800):cookie(sessionName,token,604800).replace('; Max-Age=604800',''));
    return json(res,status,store.dashboard(user));
  }
  async function reauthenticate(req,user,password,kind){
    rateLimit(req,user.id,kind);
    const email=emailAddress(user.email),saved=email&&store.password(email);
    if(typeof password!=='string'||password.length>128)throw new PortalError(401,'Current password is incorrect.');
    const encoded=await passwordWork(password,saved?.digest.split(':')[0]||dummySalt);
    if(saved?.user_id!==user.id||!equal(encoded,saved.digest))throw new PortalError(401,'Current password is incorrect.');
    return {email,digest:saved.digest};
  }
  const server=http.createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try{
      const url=new URL(req.url,origin);
      const method=req.method, route=url.pathname;
      if(method==='GET'&&route==='/ban'){
        const pagePath=path.join(__dirname,'ban.html');
        const page=fs.readFileSync(pagePath);
        const html=page.length?page:Buffer.from('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>RAYMON · Access restricted</title><body><main><h1>RAYMON access restricted</h1><p>The Ban Notice page is temporarily unavailable. Please refresh later.</p></main></body></html>');
        res.writeHead(200,{
          'Content-Type':'text/html; charset=utf-8',
          'Content-Length':String(html.length),
          'Cache-Control':'no-store, no-cache, must-revalidate',
          'X-RAYMON-Ban-Page':'served',
        });
        res.end(html);
        return;
      }
      if(method==='GET'&&staticFiles.has(route)){
        const [file,type]=staticFiles.get(route);
        const asset=fs.readFileSync(path.join(__dirname,file));
        if(file.endsWith('.jpg'))res.setHeader('Cache-Control','public, max-age=86400');
        res.writeHead(200,{'Content-Type':type,'Content-Length':String(asset.length)});
        res.end(asset);
        return;
      }
      if(method==='GET'&&route==='/api/homepage-media'){
        const now=Date.now(),data=readMediaManifest();
        const campaign=data.campaigns.filter(item=>item.status==='published'&&(!item.startsAt||Date.parse(item.startsAt)<=now)&&(!item.endsAt||Date.parse(item.endsAt)>now)).sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0))[0];
        if(!campaign)return json(res,200,{campaign:null});
        const items=(campaign.items||[]).map(item=>{const file=data.library.find(media=>media.id===item.mediaId);return file?{...item,url:'/media/homepage/'+file.filename,type:file.type,name:file.name}:null;}).filter(Boolean);
        return json(res,200,{campaign:{id:campaign.id,name:campaign.name,settings:campaign.settings||{},items}});
      }
      if(method==='GET'&&route.startsWith('/media/homepage/')){
        const filename=safeMediaName(route.slice('/media/homepage/'.length));
        if(!filename)throw new PortalError(404,'Media not found.');
        const target=path.join(mediaDir,filename);
        if(!fs.existsSync(target))throw new PortalError(404,'Media not found.');
        const type=mediaTypes[path.extname(filename)]||'application/octet-stream';
        res.writeHead(200,{'Content-Type':type,'Cache-Control':'public, max-age=31536000, immutable','X-Content-Type-Options':'nosniff'});
        return res.end(fs.readFileSync(target));
      }
      if(method==='POST'&&route==='/api/homepage-media/view'){
        if(req.headers.origin!==origin)throw new PortalError(403,'Request origin not allowed.');
        const data=await body(req,4096),manifest=readMediaManifest(),campaign=manifest.campaigns.find(item=>item.id===data?.campaignId&&item.status==='published');
        if(campaign){campaign.views=Math.min(2_000_000_000,(Number(campaign.views)||0)+1);writeMediaManifest(manifest);}
        return json(res,200,{ok:true});
      }
      if(method==='GET'&&route==='/api/ban/notice'){
        const member=banMember(req);if(!member)throw new PortalError(401,'Sign in again to view this ban notice.');
        const notice=store.banNotice(member.id);if(!notice)throw new PortalError(404,'There is no active ban on this account.');
        return json(res,200,{notice});
      }
      if(method==='GET'&&route==='/health')return json(res,200,{ok:true});
      if(method==='GET'&&route==='/version'){
        const {repository,commit}=require('./bot-runtime-version.json');
        return json(res,200,{repository,commit});
      }
      if(method==='GET'&&route==='/internal/online-admins'){
        if(!equal(req.headers.authorization,'Bearer '+workerToken))throw new PortalError(403,'Worker access required.');
        return json(res,200,{admins:store.onlineAdmins()});
      }
      if(method==='POST'&&route==='/internal/recruitment'){
        if(!equal(req.headers.authorization,'Bearer '+workerToken))throw new PortalError(403,'Worker access required.');
        const event=await body(req),d=store.summons.verified(event.deployment);
        if(!d||d.generation!==event.generation||d.intent!=='run')throw new PortalError(409,'Session changed.');
        return json(res,200,store.recruitment.receipt(d,event));
      }
      if(method==='POST'&&route==='/internal/summons'){
        if(!equal(req.headers.authorization,'Bearer '+workerToken))throw new PortalError(403,'Worker access required.');
        const event=await body(req,5*1024*1024);
        if(event.image)event.image=await ticketScreenshot(event.image);
        const d=store.summons.verified(event.deployment);
        if(!d||d.generation!==event.generation||d.intent!=='run')throw new PortalError(409,'Session changed.');
        if(event.ack)store.run('UPDATE summons_mail SET sent=1 WHERE id=? AND via=?',event.ack,d.phone);
        else {
          store.db.exec('SAVEPOINT incoming');
          try{store.summons.input(d,event);store.db.exec('RELEASE incoming');}
          catch(error){store.db.exec('ROLLBACK TO incoming; RELEASE incoming');throw error;}
        }
        return json(res,200,{ok:true});
      }
      if(method==='POST'&&route==='/internal/sync'){
        if(!equal(req.headers.authorization,'Bearer '+workerToken))throw new PortalError(403,'Worker access required.');
        const data=await body(req,5*1024*1024);
        if(!Array.isArray(data?.reports)||data.reports.length>store.maxBots)throw new PortalError(400,'Invalid worker reports.');
        return json(res,200,{deployments:store.sync(data.reports).map(d=>({...d,recruitment:d.intent==='run'?store.recruitment.mail(d):null,applicationUrl:origin+'/#apply-admin',summons:d.intent==='run'?store.summons.pending(d):[]}))});
      }
      if(method==='POST'&&route==='/internal/v2-usage'){
        if(!equal(req.headers.authorization,'Bearer '+workerToken))throw new PortalError(403,'Worker access required.');
        const data=await body(req);
        if(typeof data?.deployment!=='string'||typeof data?.generation!=='string'||typeof data?.kind!=='string')
          throw new PortalError(400,'Invalid V2 usage report.');
        return json(res,200,store.chargeV2Usage(data.deployment,data.generation,data.kind));
      }
      if(method==='GET'&&route.startsWith('/internal/menu/')){
        if(!equal(req.headers.authorization,'Bearer '+workerToken))throw new PortalError(403,'Worker access required.');
        const botId=route.slice('/internal/menu/'.length);
        if(!/^[a-f0-9-]{36}$/.test(botId))throw new PortalError(404,'Bot not found.');
        const menu=store.upgrade5.workerMenu(botId);
        const images=menu.enabled?menu.images.map(id=>(()=>{const bytes=store.get('SELECT jpeg FROM v5_menu_images WHERE id=?',id)?.jpeg;return bytes?Buffer.from(bytes).toString('base64'):null;})()).filter(Boolean):[];
        return json(res,200,{...menu,images});
      }
      if(method==='GET'&&route.startsWith('/u/')){
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(fs.readFileSync(path.join(__dirname,'index.html')));return;
      }
      if(method==='GET'&&route==='/api/public-avatar'){
        const username=url.searchParams.get('username')||'';
        const member=store.get('SELECT u.id,u.banned,p.closed_at FROM users u JOIN portal_profiles p ON p.user_id=u.id WHERE lower(p.username)=lower(?)',username);
        const photo=member&&!member.banned&&!member.closed_at&&store.avatar(member.id);
        if(!photo)throw new PortalError(404,'No profile photo.');
        res.writeHead(200,{'Content-Type':'image/jpeg'});return res.end(photo.jpeg);
      }
      if(method==='GET'&&route==='/api/public-members')return json(res,200,{members:store.identity.searchMembers(url.searchParams.get('q')||'')});
      if(method==='GET'&&route==='/api/public-profile'){
        const viewer=store.session(cookieValue(req,sessionName));
        const username=url.searchParams.get('username')||'';
        const profile=store.identity.publicProfile(username,viewer?.id||null);
        if(!profile)throw new PortalError(404,'This profile is unavailable.');
        return json(res,200,{profile});
      }
      if(method==='POST'&&['/api/appeals/respond','/api/appeals'].includes(route)){
        if(req.headers.origin!==origin)throw new PortalError(403,'Request origin not allowed.');
        const member=banMember(req);if(!member)throw new PortalError(401,'Your ban notice session expired. Sign in again.');
        const data=await body(req);rateLimit(req,member.id,route.endsWith('/respond')?'ban-appeal-response':'ban-appeal-submit');
        if(route.endsWith('/respond'))return json(res,200,store.respondToBanAppeal(member.id,data?.message));
        return json(res,201,store.submitBanAppeal(member.id,data?.message));
      }
      if(!route.startsWith('/api/'))throw new PortalError(404,'Page not found.');
      const session=cookieValue(req,sessionName);
      const user=store.session(session);
      if(method==='GET'&&route==='/api/me')return json(res,200,user?store.dashboard(user):{user:null,recoveryAvailable:true});
      if(method==='GET'&&route==='/api/availability')return json(res,200,{bots:store.botAvailability()});
      if(method==='GET'&&route==='/api/community')return json(res,200,{
        announcements:store.announcements(),community:publicUrl(links.community),support:'https://wa.me/message/264FM6MC5QN3G1'});
      if(method==='POST'&&req.headers.origin!==origin)throw new PortalError(403,'Request origin not allowed.');
      if(method==='POST'&&route==='/api/auth/passkey/availability'){
        const data=await body(req),email=emailAddress(data?.email);
        if(!email)return json(res,200,{available:false});
        rateLimit(req,email,'passkey-availability');
        const saved=store.password(email),member=saved&&store.user(saved.user_id);
        if(!member||member.banned||member.closed_at)return json(res,200,{available:false});
        return json(res,200,{available:!!store.get('SELECT 1 FROM raymon_passkeys WHERE user_id=? LIMIT 1',member.id)});
      }
      if(method==='POST'&&route==='/api/auth/passkey/login/options'){
        const data=await body(req),email=emailAddress(data?.email);
        if(!email)throw new PortalError(400,'Enter your registered Gmail address.');
        rateLimit(req,email,'passkey-login');
        const saved=store.password(email),member=saved&&store.user(saved.user_id);
        if(!member||member.closed_at)throw new PortalError(401,'Email or passkey is incorrect.');
        if(member.banned){
          const notice=store.banNotice(member.id);
          if(notice){const token=random();banAccess.set(token,{userId:member.id,expires:Date.now()+30*60_000});res.setHeader('Set-Cookie',cookie(banAccessName,token,1800));}
          if(notice)return json(res,403,{error:BAN_MESSAGE,banned:true,noticeUrl:'/ban',redirect:'/ban'});
          throw new PortalError(403,BAN_MESSAGE);
        }
        const credentials=store.all('SELECT credential_id,transports FROM raymon_passkeys WHERE user_id=?',member.id);
        if(!credentials.length)return json(res,404,{error:'Face Unlock is not set up for this account on a registered device.'});
        const options=await generateAuthenticationOptions({
          rpID:base.hostname,userVerification:'required',
          allowCredentials:credentials.map(row=>({id:row.credential_id,transports:JSON.parse(row.transports||'[]')}))
        });
        const token=random();
        if(passkeyChallenges.size>5000)for(const [key,value] of passkeyChallenges)if(value.expires<=Date.now())passkeyChallenges.delete(key);
        passkeyChallenges.set(token,{challenge:options.challenge,userId:member.id,kind:'login',expires:Date.now()+180_000});
        return json(res,200,{options,token});
      }
      if(method==='POST'&&route==='/api/auth/passkey/login/verify'){
        const data=await body(req),pending=passkeyChallenges.get(data?.token);
        passkeyChallenges.delete(data?.token);
        if(!pending||pending.kind!=='login'||pending.expires<=Date.now())throw new PortalError(400,'This Face Unlock request expired. Try again.');
        const member=store.user(pending.userId);
        if(!member||member.banned||member.closed_at)throw new PortalError(403,member?.banned?BAN_MESSAGE:'This account is unavailable.');
        const credential=store.get('SELECT * FROM raymon_passkeys WHERE credential_id=? AND user_id=?',data?.response?.id,pending.userId);
        if(!credential)throw new PortalError(401,'This passkey is not registered to this account.');
        const verification=await verifyAuthenticationResponse({
          response:data.response,expectedChallenge:pending.challenge,expectedOrigin:origin,expectedRPID:base.hostname,
          requireUserVerification:true,
          credential:{id:credential.credential_id,publicKey:Buffer.from(credential.public_key,'base64url'),counter:credential.counter,
            transports:JSON.parse(credential.transports||'[]')}
        });
        if(!verification.verified)throw new PortalError(401,'Face Unlock could not verify this device.');
        store.run('UPDATE raymon_passkeys SET counter=?,last_used=? WHERE credential_id=?',
          verification.authenticationInfo.newCounter,Date.now(),credential.credential_id);
        return finishAuth(res,session,member,200,true);
      }
      if(route==='/api/auth/passkeys'&&method==='GET'){
        if(!user)throw new PortalError(401,'Sign in to continue.');
        return json(res,200,{passkeys:store.all('SELECT credential_id AS id,device_name AS deviceName,created,last_used AS lastUsed FROM raymon_passkeys WHERE user_id=? ORDER BY created DESC',user.id)});
      }
      if(route==='/api/owner/homepage-media'&&method==='GET'){
        if(!user.is_owner)throw new PortalError(403,'Founder access required.');
        const data=readMediaManifest();
        return json(res,200,{campaigns:data.campaigns.sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0)),library:data.library.map(item=>({...item,url:'/media/homepage/'+item.filename})),templates:data.templates});
      }
      if(route==='/api/owner/homepage-media/upload'&&method==='POST'){
        if(!user.is_owner)throw new PortalError(403,'Founder access required.');
        if(req.headers.origin!==origin)throw new PortalError(403,'Request origin not allowed.');
        rateLimit(req,user.id,'homepage-media-upload');
        const mime=String(req.headers['content-type']||'').split(';')[0].trim().toLowerCase();
        const extensions={'image/jpeg':'.jpg','image/png':'.png','image/webp':'.webp','image/gif':'.gif','video/mp4':'.mp4','video/webm':'.webm'};
        const ext=extensions[mime];
        if(!ext)throw new PortalError(415,'Upload JPG, PNG, WebP, GIF, MP4 or WebM files.');
        const limit=mime.startsWith('video/')?80*1024*1024:12*1024*1024;
        const bytes=await readBody(req,limit);
        if(!bytes.length)throw new PortalError(400,'The selected file is empty.');
        if(mime.startsWith('image/')){
          try{const meta=await sharp(bytes,{limitInputPixels:40_000_000,animated:true}).metadata();
            const expected=mime==='image/jpeg'?'jpeg':mime.split('/')[1];
            if(meta.format!==expected||!meta.width||!meta.height)throw Error('Image format mismatch');
          }catch{throw new PortalError(400,'That image could not be verified. Choose a valid image file.');}
        }else if(mime==='video/mp4'&&(bytes.length<12||bytes.toString('ascii',4,8)!=='ftyp'))throw new PortalError(400,'That MP4 video could not be verified.');
        else if(mime==='video/webm'&&(bytes.length<4||bytes.readUInt32BE(0)!==0x1A45DFA3))throw new PortalError(400,'That WebM video could not be verified.');
        const id=randomBytes(16).toString('hex'),filename=id+ext,target=path.join(mediaDir,filename);
        fs.writeFileSync(target,bytes,{flag:'wx',mode:0o600});
        const rawName=decodeURIComponent(String(req.headers['x-file-name']||'media').slice(0,240)).replace(/[\\/\\\\<>:"|?*\\x00-\\x1f]/g,' ').trim();
        const item={id,filename,name:rawName||'Uploaded media',type:mime.startsWith('video/')?'video':'image',mime,size:bytes.length,createdAt:Date.now()};
        const manifest=readMediaManifest();manifest.library.push(item);writeMediaManifest(manifest);
        return json(res,201,{item:{...item,url:'/media/homepage/'+filename}});
      }
      if(route==='/api/owner/homepage-media'&&method==='POST'){
        if(!user.is_owner)throw new PortalError(403,'Founder access required.');
        if(req.headers.origin!==origin)throw new PortalError(403,'Request origin not allowed.');
        rateLimit(req,user.id,'homepage-media-manage');
        const data=await body(req,2_900_000),manifest=readMediaManifest(),now=Date.now();
        const cleanText=(value,max)=>typeof value==='string'?value.replace(/[<>]/g,'').trim().slice(0,max):'';
        if(data?.action==='delete'){
          const index=manifest.campaigns.findIndex(item=>item.id===data.campaignId);
          if(index<0)throw new PortalError(404,'Campaign not found.');
          manifest.campaigns.splice(index,1);writeMediaManifest(manifest);return json(res,200,{ok:true});
        }
        if(data?.action==='remove-media'){
          const media=manifest.library.find(item=>item.id===data.mediaId);
          if(!media)throw new PortalError(404,'Media not found.');
          if(manifest.campaigns.some(campaign=>(campaign.items||[]).some(item=>item.mediaId===media.id)))throw new PortalError(409,'Remove this media from every campaign before deleting it.');
          manifest.library=manifest.library.filter(item=>item.id!==media.id);
          const filename=safeMediaName(media.filename);if(filename)fs.rmSync(path.join(mediaDir,filename),{force:true});
          writeMediaManifest(manifest);return json(res,200,{ok:true});
        }
        if(data?.action==='save-template'){
          const input=data.template||{},name=typeof input.name==='string'?input.name.replace(/[<>]/g,'').trim().slice(0,48):'';
          if(!name)throw new PortalError(400,'Enter a name for this text style.');
          const template={id:randomBytes(16).toString('hex'),name,font:['system','serif','mono','display','rounded'].includes(input.font)?input.font:'system',
            animation:['none','fade-up','slide-left','zoom-in','typewriter','blur-in','bounce'].includes(input.animation)?input.animation:'fade-up',
            color:/^#[0-9a-f]{6}$/i.test(input.color)?input.color:'#ffffff',
            position:['top','center','bottom'].includes(input.position)?input.position:'bottom',
            size:Math.max(14,Math.min(96,Number(input.size)||44))};
          manifest.templates.unshift(template);manifest.templates=manifest.templates.slice(0,30);writeMediaManifest(manifest);
          return json(res,201,{template});
        }
        if(data?.action==='delete-template'){
          manifest.templates=manifest.templates.filter(item=>item.id!==data.templateId);writeMediaManifest(manifest);return json(res,200,{ok:true});
        }
        const input=data?.campaign;
        if(!input||typeof input!=='object'||!Array.isArray(input.items)||input.items.length>40)throw new PortalError(400,'Check the campaign and its media sequence.');
        const id=typeof input.id==='string'&&/^[a-f0-9-]{36}$/.test(input.id)?input.id:randomBytes(16).toString('hex');
        const items=input.items.map(item=>{
          const media=manifest.library.find(file=>file.id===item.mediaId);
          if(!media)throw new PortalError(400,'A campaign item refers to missing media.');
          const overlays=Array.isArray(item.overlays)?item.overlays.slice(0,12).map(layer=>({
            id:cleanText(layer.id,64)||randomBytes(6).toString('hex'),text:cleanText(layer.text,180),
            font:['system','serif','mono','display','rounded'].includes(layer.font)?layer.font:'system',
            animation:['none','fade-up','slide-left','zoom-in','typewriter','blur-in','bounce'].includes(layer.animation)?layer.animation:'fade-up',
            color:/^#[0-9a-f]{6}$/i.test(layer.color)?layer.color:'#ffffff',
            position:['top','center','bottom'].includes(layer.position)?layer.position:'bottom',size:Math.max(14,Math.min(96,Number(layer.size)||44)),
            start:Math.max(0,Math.min(3600,Number(layer.start)||0)),end:Math.max(0,Math.min(3600,Number(layer.end)||3600))
          })).filter(layer=>layer.text):[];
          return {mediaId:media.id,duration:Math.max(2,Math.min(300,Number(item.duration)||12)),transition:['fade','slide','zoom','dissolve'].includes(item.transition)?item.transition:'fade',overlays};
        });
        const settings=input.settings||{},startsAt=input.startsAt?new Date(input.startsAt).toISOString():null,endsAt=input.endsAt?new Date(input.endsAt).toISOString():null;
        if(startsAt&&endsAt&&Date.parse(endsAt)<=Date.parse(startsAt))throw new PortalError(400,'Campaign end must be after its start.');
        const prior=manifest.campaigns.find(item=>item.id===id);
        const campaign={id,name:cleanText(input.name,80)||'Untitled campaign',status:data.action==='publish'?'published':data.action==='autosave'?(prior?.status||'draft'):'draft',
          startsAt,endsAt,settings:{sound:!!settings.sound,loop:settings.loop!==false,transition:['fade','slide','zoom','dissolve'].includes(settings.transition)?settings.transition:'fade',interval:Math.max(2,Math.min(60,Number(settings.interval)||8))},
          items,views:prior?.views||0,createdAt:prior?.createdAt||now,updatedAt:now};
        const existing=manifest.campaigns.findIndex(item=>item.id===id);
        if(existing>=0)manifest.campaigns[existing]=campaign;else manifest.campaigns.unshift(campaign);
        writeMediaManifest(manifest);return json(res,200,{campaign});
      }
      if(method==='POST'&&route==='/api/auth/passkey/register/options'){
        if(!user)throw new PortalError(401,'Sign in to continue.');
        const data=await body(req);rateLimit(req,user.id,'passkey-enroll');
        await reauthenticate(req,user,data?.password,'passkey-enroll');
        const existing=store.all('SELECT credential_id,transports FROM raymon_passkeys WHERE user_id=?',user.id);
        const options=await generateRegistrationOptions({
          rpName:'RAYMON',rpID:base.hostname,userID:new TextEncoder().encode(user.id),
          userName:user.email,userDisplayName:user.name,attestationType:'none',
          authenticatorSelection:{residentKey:'required',userVerification:'required'},
          excludeCredentials:existing.map(row=>({id:row.credential_id,transports:JSON.parse(row.transports||'[]')}))
        });
        const token=random();passkeyChallenges.set(token,{challenge:options.challenge,userId:user.id,kind:'register',expires:Date.now()+180_000});
        return json(res,200,{options,token});
      }
      if(method==='POST'&&route==='/api/auth/passkey/register/verify'){
        if(!user)throw new PortalError(401,'Sign in to continue.');
        const data=await body(req),pending=passkeyChallenges.get(data?.token);
        passkeyChallenges.delete(data?.token);
        if(!pending||pending.kind!=='register'||pending.userId!==user.id||pending.expires<=Date.now())throw new PortalError(400,'This device setup expired. Try again.');
        const verification=await verifyRegistrationResponse({
          response:data.response,expectedChallenge:pending.challenge,expectedOrigin:origin,expectedRPID:base.hostname,requireUserVerification:true
        });
        if(!verification.verified||!verification.registrationInfo)throw new PortalError(400,'This device could not be securely registered.');
        const credential=verification.registrationInfo.credential;
        const deviceName=typeof data.deviceName==='string'?data.deviceName.trim().replace(/[<>]/g,'').slice(0,48):'This device';
        store.run('INSERT INTO raymon_passkeys(credential_id,user_id,public_key,counter,transports,device_name,created) VALUES(?,?,?,?,?,?,?)',
          credential.id,user.id,Buffer.from(credential.publicKey).toString('base64url'),credential.counter,
          JSON.stringify(credential.transports||[]),deviceName||'This device',Date.now());
        return json(res,201,{ok:true});
      }
      if(method==='POST'&&route==='/api/auth/passkey/remove'){
        if(!user)throw new PortalError(401,'Sign in to continue.');
        const data=await body(req);rateLimit(req,user.id,'passkey-remove');
        await reauthenticate(req,user,data?.password,'passkey-remove');
        const removed=store.run('DELETE FROM raymon_passkeys WHERE credential_id=? AND user_id=?',data?.id,user.id);
        return json(res,200,{ok:true,removed:!!removed.changes});
      }
      if(method==='POST'&&route==='/api/auth/forgot-password'){
        const data=await body(req), email=emailAddress(data?.email);
        if(!email)throw new PortalError(400,'Enter a valid email address.');
        rateLimit(req,email,'forgot-password');
        const secret=random(), result=store.recovery.request(email,secret);
        res.setHeader('Set-Cookie',cookie(recoveryName,secret,86400));
        return json(res,202,{ok:true,requestId:result.id,expires:result.expires});
      }
      if(method==='GET'&&route==='/api/auth/recovery-status'){
        const result=store.recovery.status(url.searchParams.get('requestId'),cookieValue(req,recoveryName));
        return json(res,200,result);
      }
      if(method==='POST'&&route==='/api/auth/reset-password'){
        const data=await body(req);
        rateLimit(req,String(data?.requestId||'').slice(0,30),'reset-password');
        const password=newPassword(data?.password);
        if(data?.confirmation!==password)throw new PortalError(400,'Passwords do not match.');
        const encoded=await passwordWork(password);
        store.recovery.consume(data?.requestId,cookieValue(req,recoveryName),data?.code,encoded);
        res.setHeader('Set-Cookie',[cookie(sessionName,'',0),cookie(recoveryName,'',0)]);
        return json(res,200,{ok:true});
      }
      if(method==='POST'&&['/api/auth/register','/api/auth/login'].includes(route)){
        const data=await body(req);
        const registering=route.endsWith('/register');
        const identifier=typeof data?.email==='string'?data.email.trim().toLowerCase():'';
        const email=emailAddress(identifier)||(!registering&&/^[a-z0-9_]{3,24}$/.test(identifier)?store.loginEmail(identifier):null);
        if(!email&&(registering||!identifier||identifier.length>254))throw new PortalError(400,'Enter a valid email address.');
        rateLimit(req,email||identifier,registering?'register':'login');
        if(registering){
          const name=typeof data.name==='string'?data.name.trim().slice(0,90):'';
          if(!name)throw new PortalError(400,'Enter your name.');
          if(email===OWNER_EMAIL)throw new PortalError(403,'Use the existing Founder sign-in.');
          const username=optionalUsername(data.username);
          const referral=typeof data.referral==='string'&&/^[a-f0-9]{16}$/.test(data.referral)?data.referral:null;
          if(data.confirmation!==undefined&&data.confirmation!==data.password)throw new PortalError(400,'Passwords do not match.');
          const encoded=await passwordWork(newPassword(data.password));
          return finishAuth(res,session,store.register({email,name,digest:encoded,username,referral}),201);
        }
        const password=data?.password;
        if(typeof password!=='string'||password.length>128)throw new PortalError(401,'Email or password is incorrect.');
        const saved=email&&store.password(email);
        const encoded=await passwordWork(password,saved?.digest.split(':')[0]||dummySalt);
        if(!saved||!equal(encoded,saved.digest)||store.password(email)?.digest!==saved.digest)
          throw new PortalError(401,'Email or password is incorrect.');
        let member=store.user(saved.user_id);
        if(!member||member.closed_at)throw new PortalError(401,'Email or password is incorrect.');
        if(member.banned){
          const notice=store.banNotice(member.id);
          if(notice){
            const token=random();banAccess.set(token,{userId:member.id,expires:Date.now()+30*60_000});
            res.setHeader('Set-Cookie',cookie(banAccessName,token,1800));
            return json(res,403,{error:'Your account is banned.',banned:true,noticeUrl:'/ban',redirect:'/ban'});
          }
          member=store.user(member.id);
        }
        return finishAuth(res,session,member,200,data.remember!==false);
      }
      if(!user)throw new PortalError(401,'Sign in to continue.');
      if(route==='/api/recruitment'){
        const api=store.recruitment,q=url.searchParams;
        if(method==='GET'){
          const value=q.has('settings')?api.settings(user.id):q.has('app')?api.detail(user.id,q.get('app')):q.has('review')?api.list(user.id):api.public(user.id);
          return json(res,200,value);
        }
        if(method==='POST'){
          const staff=store.v3.role(user).permissions.includes('recruitment.review');
          if(!staff)rateLimit(req,user.id,'recruitment');
          const data=await body(req,3*1024*1024);
          if(!data||typeof data.action!=='string')throw new PortalError(400,'Invalid recruitment action.');
          if(staff)rateLimit(req,user.id,['submit','assist'].includes(data.action)?'recruitment':'recruitment-staff');
          if(store.session(session)?.id!==user.id)throw new PortalError(401,'Sign in again.');
          return json(res,200,data.action==='assist'?await api.assist(user.id,data):api.action(user.id,data,origin));
        }
      }
      if(method==='GET'&&route==='/api/my-cases'){
        store.v3.permit(user.id,'tickets.view');
        return json(res,200,{items:store.all('SELECT id,subject,closed FROM v3_tickets WHERE assignee=? ORDER BY closed,updated DESC',user.id)});
      }
      if(route.startsWith('/api/v5/')){
        const api=store.upgrade5;
        if(method==='GET'&&route==='/api/v5/member-avatar'){
          store.requireActive(user.id);
          if(!api.hasAccess(user.id,'community_chat'))throw new PortalError(403,'Chat access required.');
          const member=store.user(url.searchParams.get('user'));
          const photo=member&&!member.banned&&!member.closed_at&&store.avatar(member.id);
          if(!photo)throw new PortalError(404,'No profile photo.');
          res.writeHead(200,{'Content-Type':'image/jpeg','Cache-Control':'private, max-age=300'});
          return res.end(photo.jpeg);
        }
        if(method==='GET'&&route==='/api/v5/mention-members')return json(res,200,{members:api.mentionMembers(user.id,url.searchParams.get('q'))});
        if(method==='GET'&&route==='/api/v5/chat'){
          return json(res,200,api.messages(user.id,Number(url.searchParams.get('after')||0),url.searchParams.get('target')));
        }
        if(method==='GET'&&route==='/api/v5/reports')return json(res,200,{reports:api.reports(user.id)});
        if(method==='POST'&&route==='/api/v5/chat'){
          const d=await body(req);
          return json(res,201,api.send(user.id,d?.text,d?.replyTo||null,d?.mentions));
        }
        if(method==='POST'&&route==='/api/v5/chat-action'){
          rateLimit(req,user.id,'v5-action');
          return json(res,200,api.messageAction(user.id,await body(req)));
        }
        if(method==='POST'&&route==='/api/v5/moderate'){
          rateLimit(req,user.id,'v5-moderate');
          const d=await body(req);
          return json(res,200,api.moderate(user.id,d?.action,d?.messageId,d?.targetId,d?.reason,d?.minutes));
        }
        if(method==='GET'&&route==='/api/v5/gallery-limits')return json(res,200,{tiers:api.galleryLimits(user.id)});
        if(method==='POST'&&route==='/api/v5/gallery-limits'){
          const d=await body(req);return json(res,200,api.setGalleryLimit(user.id,d?.tier,d?.maximum));
        }
        if(method==='GET'&&route==='/api/v5/releases')return json(res,200,{releases:api.releases(user.id)});
        if(method==='POST'&&route==='/api/v5/releases'){
          rateLimit(req,user.id,'v5-release');
          const d=await body(req),action=d?.action;
          if(action==='create')return json(res,201,api.createRelease(user.id,d));
          if(action==='audience')return json(res,200,api.audience(user.id,d));
          if(action==='transition')return json(res,200,api.transition(user.id,d.releaseId,d.state,d.confirmation));
          throw new PortalError(400,'Invalid release action.');
        }
        if(method==='GET'&&route==='/api/v5/my-betas')return json(res,200,{betas:api.myBetas(user.id)});
        if(method==='GET'&&route==='/api/v5/feedback'){
          return json(res,200,{feedback:api.feedbackList(user.id,url.searchParams.get('releaseId'))});
        }
        if(method==='POST'&&route==='/api/v5/feedback'){
          rateLimit(req,user.id,'v5-feedback');
          const d=await body(req);return json(res,201,api.feedback(user.id,d?.releaseId,d?.text));
        }
        if(method==='GET'&&route==='/api/v5/feature-access')
          return json(res,200,{community_chat:api.hasAccess(user.id,'community_chat'),
            vip_menu_gallery:api.hasAccess(user.id,'vip_menu_gallery')});
        if(method==='GET'&&route==='/api/v5/menu'){
          return json(res,200,api.menu(user.id,url.searchParams.get('bot')));
        }
        if(method==='GET'&&route==='/api/v5/menu-image'){
          const jpeg=api.image(user.id,url.searchParams.get('bot'),url.searchParams.get('image'));
          res.writeHead(200,{'Content-Type':'image/jpeg'});return res.end(jpeg);
        }
        if(method==='POST'&&route==='/api/v5/menu-upload'){
          rateLimit(req,user.id,'v5-menu-upload');
          const bot=url.searchParams.get('bot');
          const image=await menuJpeg(await readBody(req,3*1024*1024));
          return json(res,201,api.addImage(user.id,bot,image));
        }
        if(method==='POST'&&route==='/api/v5/menu'){
          rateLimit(req,user.id,'v5-menu');
          const d=await body(req);
          if(d?.action==='configure')return json(res,200,api.menuConfigure(user.id,d.bot,d));
          if(d?.action==='remove')return json(res,200,api.removeImage(user.id,d.bot,d.image));
          throw new PortalError(400,'Unknown menu action.');
        }
      }
      if(method==='GET'&&route==='/api/vip')return json(res,200,store.vip.status(user.id));
      if(method==='GET'&&route==='/api/vip/backups')return json(res,200,{backups:store.vip.backups(user.id)});
      if(method==='GET'&&route==='/api/vip/analytics')return json(res,200,store.vip.analytics(user.id,url.searchParams.get('botId')));
      if(method==='GET'&&route==='/api/vip/profile'){
        store.v3.permit(user.id,'vip.grant');
        const membership=store.vip.membership(url.searchParams.get('user'));
        return json(res,200,{tier:membership?.tier||null});
      }
      if(method==='GET'&&route==='/api/vip/members')return json(res,200,{members:store.vip.members(user.id),plans:store.vip.plans()});
      if(method==='GET'&&route==='/api/diagnostics')return json(res,200,store.diagnostics.report(user.id,url.searchParams.get('botId')));
      if(method==='GET'&&route==='/api/owner/maintenance'){
        store.v3.permit(user.id,'founder');
        return json(res,200,{bots:store.botAvailability()});
      }
      if(method==='POST'&&route==='/api/owner/maintenance'){
        const data=await body(req,2_900_000);
        if(data.logoUpload!==undefined)data.logoData=await catalogueWebp(data.logoUpload);
        return json(res,200,{bots:store.setBotMaintenance(user.id,data)});
      }
      if(method==='GET'&&route==='/api/owner/diagnostics')return json(res,200,store.diagnostics.fleet(user.id));
      if(method==='POST'&&route==='/api/vip'){
        const data=await body(req);rateLimit(req,user.id,'vip-'+String(data?.action||'').slice(0,20));
        const action=data?.action;let result;
        if(action==='buy')result=store.vip.buy(user.id,data);
        else if(action==='renewal')result=store.vip.setRenewal(user.id,data.enabled);
        else if(action==='claim')result=store.vip.claim(user.id);
        else if(action==='branding')result=store.vip.branding(user.id,data.title);
        else if(action==='backup')result=store.vip.backup(user.id,data.deploymentId);
        else if(action==='restore')result=store.vip.restore(user.id,data.backupId);
        else if(action==='configure')result=store.vip.configure(user.id,data);
        else if(action==='grant')result=store.vip.grant(user.id,data);
        else if(action==='revoke')result=store.vip.revoke(user.id,data.userId);
        else throw new PortalError(400,'Unknown VIP action.');
        return json(res,200,result);
      }
      if(method==='GET'&&route==='/api/owner/recovery')return json(res,200,{items:store.recovery.inbox(user.id)});
      if(method==='POST'&&route==='/api/owner/recovery'){
        const data=await body(req);
        rateLimit(req,user.id,'review-recovery');
        return json(res,200,store.recovery.review(user.id,data?.requestId,data?.action,data?.phone));
      }
      if(route==='/api/ai-support/home'&&method==='GET')return json(res,200,store.aiSupport.home(user.id));
      if(route==='/api/ai-support/conversation'&&method==='GET'){
        const id=url.searchParams.get('id')||'';
        return json(res,200,{messages:store.aiSupport.messages(user.id,id)});
      }
      if(route==='/api/ai-support/message'&&method==='POST'){
        rateLimit(req,user.id,'ai-support-message');
        const data=await body(req);
        return json(res,200,await store.aiSupport.message(user.id,data));
      }
      if(route==='/api/ai-support/stream'&&method==='POST'){
        rateLimit(req,user.id,'ai-support-message');
        const data=await body(req);
        res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8',
          'Cache-Control':'no-cache, no-transform','Connection':'keep-alive','X-Accel-Buffering':'no'});
        try{
          const result=await store.aiSupport.message(user.id,data,delta=>{
            if(!res.destroyed)res.write('data: '+JSON.stringify({delta})+'\n\n');
          });
          if(!res.destroyed){
            res.write('data: '+JSON.stringify({done:true,conversationId:result.conversationId,usage:result.usage})+'\n\n');
            res.end();
          }
        }catch(error){
          if(!res.destroyed){
            res.write('data: '+JSON.stringify({error:error.status?error.message:'RAYMON AI SUPPORT is temporarily unavailable.'})+'\n\n');
            res.end();
          }
        }
        return;
      }
      if(route==='/api/ai-support/repair'&&method==='POST'){
        rateLimit(req,user.id,'ai-support-repair');
        return json(res,202,store.aiSupport.repair(user.id,await body(req)));
      }
      if(route==='/api/ai-support/repair-status'&&method==='GET'){
        const botId=url.searchParams.get('botId')||'';
        return json(res,200,store.aiSupport.status(user.id,botId));
      }
      if(route==='/api/ai-support/escalate'&&method==='POST'){
        rateLimit(req,user.id,'ai-support-escalate');
        return json(res,201,store.aiSupport.escalate(user.id,await body(req)));
      }
      if(route==='/api/owner/ai-admin'&&method==='GET')return json(res,200,store.aiSupport.adminOverview(user.id));
      if(route==='/api/owner/ai-admin'&&method==='POST'){
        rateLimit(req,user.id,'ai-admin-founder');
        const data=await body(req);
        if(data?.action==='restore')return json(res,200,store.aiSupport.securityRestore(user.id,data.userId));
        return json(res,200,store.aiSupport.adminSettings(user.id,data||{}));
      }
      if(route==='/api/owner/ai-support'&&method==='GET')return json(res,200,store.aiSupport.founderOverview(user.id));
      if(route==='/api/owner/ai-support'&&method==='POST'){
        rateLimit(req,user.id,'ai-support-founder');
        const data=await body(req);
        return json(res,200,store.aiSupport.founder(user.id,data?.action,data));
      }
      if(route==='/api/owner/raymon-pricing'&&method==='GET'){
        if(!user.is_owner)throw new PortalError(403,'Founder access required.');
        return json(res,200,{pricing:store.raymonPricing()});
      }
      if(route==='/api/owner/raymon-pricing'&&method==='POST'){
        rateLimit(req,user.id,'raymon-pricing-founder');
        const data=await body(req);
        return json(res,200,{pricing:store.updateRaymonPricing(user.id,data)});
      }
      if(route==='/api/owner/v2-pricing'&&method==='GET'){
        if(!user.is_owner)throw new PortalError(403,'Founder access required.');
        return json(res,200,{pricing:store.v2Pricing()});
      }
      if(route==='/api/owner/v2-pricing'&&method==='POST'){
        rateLimit(req,user.id,'v2-pricing-founder');
        const data=await body(req);
        return json(res,200,{pricing:store.updateV2Pricing(user.id,data)});
      }
      if(route.startsWith('/api/v3/')){
        const fresh=()=>{if(store.session(session)?.id!==user.id)throw new PortalError(401,'Sign in to continue.');};
        if(await v3Route({store,req,res,url,user,fresh,rateLimit}))return;
      }
      if(method==='POST'&&route==='/api/auth/set-password'){
        const data=await body(req), email=emailAddress(user.email);
        if(!email)throw new PortalError(409,'This account email cannot be used for password sign-in.');
        rateLimit(req,email,'set-password');
        const encoded=await passwordWork(newPassword(data?.password));
        return finishAuth(res,session,store.setPasswordForSession(user.id,email,encoded),200);
      }
      if(method==='POST'&&route==='/api/logout'){
        store.logout(session);
        res.setHeader('Set-Cookie',cookie(sessionName,'',0));
        return json(res,200,{ok:true});
      }
      if(method==='POST'&&route==='/api/pair'){
        const data=await body(req);
        if(data?.deploymentId!==undefined&&typeof data.deploymentId!=='string')throw new PortalError(400,'Select a bot.');
        store.pair(user.id,typeof data?.phone==='string'?data.phone.trim().replace(/[ ()-]/g,''):null,
          {add:data?.add===true,id:data?.deploymentId,settings:data?.settings,botType:data?.botType});
        return json(res,202,{ok:true});
      }
      if(method==='POST'&&route==='/api/deployment-ai'){
        const data=await body(req);
        const saved=store.saveDeploymentAi(user.id,data?.deploymentId,data);
        return json(res,200,{ok:true,ai:saved});
      }
      if(method==='POST'&&route==='/api/bot-settings'){
        const data=await body(req);
        store.saveSettings(user.id,data?.deploymentId,data?.settings);
        return json(res,200,{ok:true});
      }
      if(route==='/api/group-settings'&&method==='POST'){
        const data=await body(req);
        const token=store.groupSettings(user.id,data?.deploymentId,data);
        return json(res,202,{token});
      }
      if(route==='/api/group-settings'&&method==='GET'){
        return json(res,200,store.groupResult(user.id,url.searchParams.get('bot'),url.searchParams.get('token')));
      }
      if(method==='GET'&&route==='/api/identity/catalogue')return json(res,200,{catalogue:store.identity.catalogueFor(user.id),selection:store.identity.selections(user.id),appearances:store.identity.appearances(user.id),badges:store.identity.badges(user.id)});
      if(method==='GET'&&route==='/api/identity/appearances')return json(res,200,{appearances:store.identity.appearances(user.id)});
      if(method==='GET'&&route==='/api/identity/badges')return json(res,200,{badges:store.identity.badges(user.id),showcase:store.all('SELECT badge_key FROM identity_showcase WHERE user_id=?',user.id).map(x=>x.badge_key),earnedCoins:store.identity.earnedCoins(user.id)});
      if(method==='GET'&&route==='/api/identity/profile')return json(res,200,{profile:store.identity.profileSettings(user.id)});
      if(method==='POST'&&route==='/api/identity/profile')return json(res,200,store.identity.updateProfile(user.id,await body(req,2_900_000)));
      if(method==='POST'&&route==='/api/identity/design')return json(res,200,{selection:store.identity.selectDesign(user.id,await body(req))});
      if(method==='POST'&&route==='/api/identity/appearance'){
        const data=await body(req);return json(res,200,store.identity.saveAppearance(user.id,data?.name));
      }
      if(method==='POST'&&route==='/api/identity/appearance/apply'){
        const data=await body(req);return json(res,200,{selection:store.identity.applyAppearance(user.id,data?.id)});
      }
      if(method==='POST'&&route==='/api/identity/appearance/delete'){
        const data=await body(req);return json(res,200,store.identity.deleteAppearance(user.id,data?.id));
      }
      if(method==='POST'&&route==='/api/identity/showcase'){
        const data=await body(req);return json(res,200,store.identity.showcase(user.id,data?.badges));
      }
      if(method==='GET'&&route==='/api/founder/identity-settings'){
        store.v3.permit(user.id,'founder');
        const settings=store.identity.settings();return json(res,200,{viewsEnabled:!!settings.views_enabled,tierLimits:store.identity.limits(),designAccess:store.identity.access(),catalogue:require('./identity-studio').catalogue});
      }
      if(method==='POST'&&route==='/api/founder/identity-settings')return json(res,200,store.identity.founderSettings(user.id,await body(req)));
      if(method==='POST'&&route==='/api/admin/profile-moderation'){
        rateLimit(req,user.id,'profile-moderation');const data=await body(req);
        return json(res,200,store.identity.moderateProfile(user.id,data?.userId,data?.field));
      }
      if(method==='POST'&&route==='/api/founder/identity-award'){
        const data=await body(req);return json(res,200,store.identity.founderAward(user.id,data?.userId,data?.badgeKey,data?.action));
      }
      if(method==='POST'&&route==='/api/profile'){
        const data=await body(req), username=optionalUsername(data?.username);
        const name=typeof data?.name==='string'?data.name.trim():undefined;
        if((data?.name!==undefined&&(name===undefined||!name||name.length>90))||
          (data?.theme!==undefined&&!store.vip.themeAllowed(user.id,data.theme)))throw new PortalError(400,'Check your profile fields.');
        return json(res,200,store.dashboard(store.updateProfile(user.id,{username,name,theme:data?.theme})));
      }
      if(route==='/api/profile/avatar'){
        if(method==='GET'){
          const photo=store.avatar(user.id);
          if(!photo)throw new PortalError(404,'No profile photo.');
          res.writeHead(200,{'Content-Type':'image/jpeg'});
          return res.end(photo.jpeg);
        }
        if(method==='POST'){
          rateLimit(req,user.id,'profile-avatar');
          const type=req.headers['content-type'];
          const jpeg=type==='application/json'
            ?((await body(req))?.remove===true?null:undefined)
            :await avatarJpeg(await readBody(req,3*1024*1024));
          if(jpeg===undefined)throw new PortalError(400,'Choose a photo or remove the current one.');
          store.setAvatar(user.id,jpeg);
          return json(res,200,store.dashboard(store.user(user.id)));
        }
      }
      if(method==='POST'&&route==='/api/rewards/daily'){
        const amount=store.claimDaily(user.id);
        return json(res,200,{...store.dashboard(store.user(user.id)),claimedAmount:amount});
      }
      if(method==='POST'&&route==='/api/auth/change-password'){
        const data=await body(req);
        const password=newPassword(data?.password);
        if(data.confirmation!==password)throw new PortalError(400,'Passwords do not match.');
        const saved=await reauthenticate(req,user,data.currentPassword,'change-password');
        store.changePassword(user.id,saved.email,saved.digest,await passwordWork(password));
        return finishAuth(res,session,store.user(user.id),200);
      }
      if(method==='POST'&&route==='/api/auth/close-account'){
        const data=await body(req);
        if(data?.confirmation!=='DELETE')throw new PortalError(400,'Type DELETE to confirm.');
        const saved=await reauthenticate(req,user,data.password,'close-account');
        store.closeAccount(user.id,saved.email,saved.digest);
        res.setHeader('Set-Cookie',cookie(sessionName,'',0));
        return json(res,200,{ok:true});
      }
      if(method==='GET'&&route==='/api/notifications')return json(res,200,{notices:store.notices(user)});
      if(method==='POST'&&route==='/api/notifications'){
        const data=await body(req);
        if(data?.action==='mark-all-read')store.markAllNoticesRead(user);
        else store.updateNotice(user,data?.id,data?.action);
        return json(res,200,{notices:store.notices(user)});
      }
      if(method==='GET'&&route==='/api/bot-events'){
        const id=url.searchParams.get('deploymentId');
        if(!id)throw new PortalError(400,'Select a bot.');
        return json(res,200,{events:store.eventLogs(user.id,id)});
      }
      if(method==='POST'&&route==='/api/owner/announcements'){
        const data=await body(req);
        const title=typeof data?.title==='string'?data.title.trim():'';
        const description=typeof data?.description==='string'?data.description.trim():'';
        if(!title||title.length>90||!description||description.length>1600)throw new PortalError(400,'Enter a title and announcement.');
        store.publishAnnouncement(user.id,title,description);
        return json(res,201,{ok:true});
      }
      if(method==='POST'&&route==='/api/control'){
        const data=await body(req);
        if(data?.deploymentId!==undefined&&typeof data.deploymentId!=='string')throw new PortalError(400,'Select a bot.');
        store.control(user.id,data?.action,data?.deploymentId);
        return json(res,200,{ok:true});
      }
      if(method==='POST'&&route==='/api/transfers'){
        const data=await body(req), email=emailAddress(data?.email);
        if(!email)throw new PortalError(400,'Enter the recipient’s portal email address.');
        rateLimit(req,user.id,'transfer');
        store.transfer(user.id,email,data.amount,data.requestId);
        return json(res,200,{ok:true});
      }
      if(route==='/api/owner/admin-number'&&method==='POST'){
        const data=await body(req);
        store.setAdminNumberVisibility(user.id,data.userId,data.visible);
        return json(res,200,{ok:true});
      }
      if(route==='/api/owner/appeals'&&method==='GET')return json(res,200,store.listBanAppeals(user.id));
      if(route==='/api/owner/appeals'&&method==='POST'){
        const data=await body(req);
        if(data?.action==='permissions')store.v3.setAppealPermissions(user.id,data);
        else return json(res,200,store.reviewBanAppeal(user.id,data));
        return json(res,200,{ok:true});
      }
      if(route==='/api/owner'&&method==='GET'){
        return json(res,200,store.staffAccountData(user.id,url.searchParams.get('search')||'',url.searchParams.get('user')||undefined));
      }
      if(route==='/api/owner/rewards'&&method==='POST'){
        if(!user.is_owner)throw new PortalError(403,'Owner access required.');
        store.updateRewardConfig(user.id,await body(req));
        return json(res,200,{ok:true});
      }
      if(route==='/api/owner'&&method==='POST'){
        const data=await body(req);
        if(!data||typeof data.userId!=='string')throw new PortalError(400,'Select a user.');
        store.admin(user.id,data.userId,data);
        return json(res,200,{ok:true});
      }
      throw new PortalError(404,'Page not found.');
    }catch(error){
      if(!(error instanceof PortalError))console.error('Portal request failed.');
      if(!res.headersSent)json(res,error.status||500,{error:error.status?error.message:'Something went wrong. Try again.'});
      else res.end();
    }
  });
  server.requestTimeout=120_000;
  return server;
}

function portalPaths(env,cwd=process.cwd()){
  const legacy=path.resolve(cwd,'data/portal');
  const mount=env.RAILWAY_VOLUME_MOUNT_PATH&&path.resolve(cwd,env.RAILWAY_VOLUME_MOUNT_PATH);
  const withinMount=target=>mount&&(target===mount||target.startsWith(mount.endsWith(path.sep)?mount:mount+path.sep));
  const dir=env.PORTAL_DATA_DIR?path.resolve(cwd,env.PORTAL_DATA_DIR):(!mount||withinMount(legacy)?legacy:mount);
  const worker=env.WORKER_DATA_DIR?path.resolve(cwd,env.WORKER_DATA_DIR):path.join(dir,'worker');
  return {dir,worker,legacy,portalPersistent:!!withinMount(dir),workerPersistent:!!withinMount(worker)};
}

function clearRetiredSessions(root, database) {
  if (!fs.existsSync(root) || !fs.existsSync(database)) return;
  const {DatabaseSync} = require('node:sqlite');
  const db = new DatabaseSync(database, {readOnly: true});
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  let removed = 0, temporaryBytes = 0, retiredBytes = 0, orphaned = 0, preV7BackupsRemoved = 0, preV7BackupAllocatedBytes = 0;
  function discardFile(file, age = 0){
    const st=fs.lstatSync(file,{throwIfNoEntry:false});
    if(st?.isFile() && Date.now()-st.mtimeMs>=age){
      fs.unlinkSync(file);
      temporaryBytes+=st.size;
    }
  }
  function directoryBytes(dir){
    let total=0;
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      const target=path.join(dir,entry.name);
      const st=fs.lstatSync(target,{throwIfNoEntry:false});
      if(!st)continue;
      if(st.isFile())total+=st.size;
      else if(st.isDirectory())total+=directoryBytes(target);
    }
    return total;
  }
  function removeDeploymentDirectory(dir){
    const st=fs.lstatSync(dir,{throwIfNoEntry:false});
    if(!st?.isDirectory()||st.isSymbolicLink())return 0;
    const bytes=directoryBytes(dir);
    fs.rmSync(dir,{recursive:true,force:true});
    return bytes;
  }
  function directoryAllocatedBytes(dir){
    let total=0;
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      const target=path.join(dir,entry.name);
      const st=fs.lstatSync(target,{throwIfNoEntry:false});
      if(!st||st.isSymbolicLink())continue;
      if(st.isFile())total+=Number(st.blocks||0)*512;
      else if(st.isDirectory())total+=directoryAllocatedBytes(target);
    }
    return total;
  }
  try {
    const rows = db.prepare('SELECT id, generation, state, phone, linked, intent FROM deployments').all();
    const known = new Set(rows.filter(row=>uuid.test(row.id)).map(row=>row.id));
    // A cancelled deployment is explicitly retired. Remove only its own
    // UUID-named directory; active deployment folders are never traversed here.
    for(const row of rows){
      if(!uuid.test(row.id)||row.state!=='cancelled')continue;
      const dir=path.join(root,row.id);
      const bytes=removeDeploymentDirectory(dir);
      if(bytes){retiredBytes+=bytes;removed++;}
    }
    // Recover storage left behind after a deployment row was removed. Only
    // direct child directories with a UUID name and no database row qualify.
    for(const entry of fs.readdirSync(root,{withFileTypes:true})){
      if(!entry.isDirectory()||!uuid.test(entry.name)||known.has(entry.name))continue;
      const bytes=removeDeploymentDirectory(path.join(root,entry.name));
      if(bytes){retiredBytes+=bytes;orphaned++;}
    }
    for (const row of rows) {
      const {id,generation,state}=row;
      if (!uuid.test(id) || !uuid.test(generation) || state==='cancelled') continue;
      const dir = path.join(root, id);
      if (!fs.lstatSync(dir, {throwIfNoEntry: false})?.isDirectory()) continue;
      const temp = path.join(dir,'tmp');
      if(fs.lstatSync(temp,{throwIfNoEntry:false})?.isDirectory()){
        for(const name of fs.readdirSync(temp)){
          if(/^raymon-\d+-\d+-[a-f0-9]+\.[a-z0-9]+$/i.test(name))discardFile(path.join(temp,name));
        }
      }
      const auth=path.join(dir,'auth-'+generation);
      if(fs.lstatSync(auth,{throwIfNoEntry:false})?.isDirectory()){
        discardFile(path.join(auth,'.outgoing-retry.json.tmp'));
        discardFile(path.join(auth,'.outgoing-retry.json'),15*60000);
        // A .pre-v7 directory is a rollback copy, never the live auth path.
        // Retire it only when this deployment is online, linked, running, and
        // its current credentials identify the same WhatsApp number.
        if(typeof row.linked==='number'){
          try{
            const creds=JSON.parse(fs.readFileSync(path.join(auth,'creds.json'),'utf8'));
            const currentPhone=String(creds.me?.id||'').split('@')[0].split(':')[0].replace(/\D/g,'');
            const expectedPhone=String(row.phone||'').replace(/\D/g,'');
            const backup=path.join(dir,'auth-'+generation+'.pre-v7');
            const backupStat=fs.lstatSync(backup,{throwIfNoEntry:false});
            if(creds.registered===true&&currentPhone&&currentPhone===expectedPhone&&backupStat?.isDirectory()&&!backupStat.isSymbolicLink()){
              preV7BackupAllocatedBytes+=directoryAllocatedBytes(backup);
              fs.rmSync(backup,{recursive:true,force:true});
              preV7BackupsRemoved++;
            }
          }catch(error){
            console.warn('Preserved pre-v7 auth backup; current credentials could not be verified:',error.code||error.name);
          }
        }
      }
      for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        if (!entry.isDirectory() || !entry.name.startsWith('auth-')) continue;
        const old = entry.name.slice(5).replace(/\.pre-v7$/, '');
        if (!uuid.test(old) || old === generation) continue;
        fs.rmSync(path.join(dir, entry.name), {recursive: true, force: true});
        removed++;
      }
    }
    const disk = fs.statfsSync(root);
    console.log('Worker storage cleanup:', JSON.stringify({
      retiredDirectories:removed, orphanedDirectories:orphaned,
      retiredBytes, temporaryBytes, preV7BackupsRemoved, preV7BackupAllocatedBytes,
      freeMiB:Math.floor(disk.bavail*disk.bsize/1048576),
      totalBlocksMiB:Math.floor(disk.blocks*disk.bsize/1048576)
    }));
  } finally {
    db.close();
  }
}
if(require.main===module){
  const {dir,worker,legacy,portalPersistent,workerPersistent}=portalPaths(process.env);
  if(!process.env.PORTAL_DATA_DIR&&dir!==legacy&&fs.existsSync(path.join(legacy,'portal.sqlite')))
    throw new Error('An existing portal database was found outside the selected volume. Back it up and migrate it before switching paths.');
  if(process.env.RAILWAY_SERVICE_ID&&!portalPersistent)
    console.error('Portal data is outside a Railway volume. Accounts and coin balances may be lost on redeploy.');
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  process.umask(0o077);
  const port=Number(process.env.PORT||3000);
  if (workerPersistent) {
    try { clearRetiredSessions(worker, path.join(dir, 'portal.sqlite')); }
    catch (error) { console.warn('Retired session cleanup failed:', error.stack || error.code || error.name); }
  }
  const store=new Store(path.join(dir,'portal.sqlite'),Date.now,Math.max(1,Math.min(30,Number(process.env.MAX_BOTS)||8)));
  const origin=process.env.PUBLIC_ORIGIN||'http://localhost:3000';
  const sendMail=createMailer(process.env.RESEND_API_KEY,process.env.PORTAL_EMAIL_FROM);
  const server=createServer({store,origin,sendMail,mediaDir:path.join(dir,'homepage-media'),
    workerToken:process.env.WORKER_TOKEN,railwayProxy:!!process.env.RAILWAY_SERVICE_ID,
    links:{community:process.env.PORTAL_COMMUNITY_URL,support:process.env.PORTAL_SUPPORT_URL}});
  const runWorker=process.env.PORTAL_RUN_WORKER==='1'||
    (!!process.env.RAILWAY_SERVICE_ID&&process.env.PORTAL_RUN_WORKER!=='0');
  if(runWorker&&process.env.RAILWAY_SERVICE_ID&&!workerPersistent)
    console.error('Worker sessions are outside a Railway volume. WhatsApp accounts may need to link again after redeploy.');
  const stopNotices=sendMail&&startRenewalNotices(store,sendMail,origin);
  const settlePrizes=()=>{
    try{store.v3.settleAutomatic();}catch(error){console.error('Could not process leaderboard prizes:',error.message);}
    try{store.vip.tick();}catch(error){console.error('VIP renewals failed:',error.message);}
  };
  let grading=false;
  const gradeTimer=setInterval(async()=>{
    if(grading||!process.env.GEMINI_API_KEY)return;
    grading=true;try{await store.recruitment.work();}catch{console.warn('Recruitment grading delayed.');}finally{grading=false;}
  },3000);
  gradeTimer.unref();
  const prizeTimer=setInterval(settlePrizes,60_000);
  prizeTimer.unref();
  settlePrizes();
  let stopWorker,closing=false;
  server.listen(port,'::',()=>{
    const actualPort=server.address().port;
    console.log('Raymon portal listening on port '+actualPort);
    if(runWorker)stopWorker=startWorker({
      root:worker,
      url:'http://127.0.0.1:'+actualPort,token:process.env.WORKER_TOKEN
    });
  });
  async function stop(){
    if(closing)return;
    closing=true;
    const serverClosed=new Promise(resolve=>server.close(resolve));
    await stopWorker?.();
    await stopNotices?.();
    clearInterval(prizeTimer);clearInterval(gradeTimer);
    await serverClosed;
    store.db.close();
  }
  process.once('SIGTERM',()=>void stop());
  process.once('SIGINT',()=>void stop());
}
module.exports={createServer,portalPaths,startRenewalNotices};
