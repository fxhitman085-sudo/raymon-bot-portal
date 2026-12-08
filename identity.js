'use strict';
const {randomUUID}=require('node:crypto');
const tiers=['silver','gold','diamond'];
const categories=['effect','theme','name','avatar'];
const milestones=[['1m',30*86400000,'1 Month'],['3m',90*86400000,'3 Months'],['5m',150*86400000,'5 Months'],['1y',365*86400000,'1 Year']];
const coinMilestones=[[3000,'coin_3000','Coin Collector I'],[10000,'coin_10000','Coin Collector II'],[50000,'coin_50000','Coin Collector III'],[100000,'coin_100000','Coin Legend']];
const labels={
 effect:['Aurora Glow','Nebula Drift','Electric Pulse','Solar Flare','Crystal Aura','Prism Wave','Starlight','Blue Ember','Silver Spark','Golden Orbit','Cyber Current','Nova Burst','Frostline','Radiant Edge','Quantum Field','Moonlit','Voltage','Plasma Ring','Cosmic Dust','Eclipse','Glacier','Afterglow','Ion Trail','Hologram','Starforge','Deep Space','Luminous','Comet Tail','Sapphire Mist','Titanium','Nightfall','Laser Grid','Orbit Rings','Meteor Shower','Photon','Celestial','Static Bloom','Arctic Light','Solar Wind','Chrome Pulse','Dreamwave','Infinity','Blue Horizon','Diamond Dust','Supernova','Dark Matter','Skyline','Aurora Storm','Stellar Core','Ethereal'],
 theme:['Obsidian','Arctic Blue','Royal Violet','Silver Horizon','Golden Hour','Deep Ocean','Midnight City','Neon District','Monochrome','Cosmic Night','Emerald Glass','Rose Quartz','Sunset Grid','Frosted Chrome','Sapphire','Graphite','Cyberpunk','Starlight','Desert Dusk','Aurora','Velvet','Electric Blue','Lunar','Crimson Night','Pearl','Holographic','Tidal','Titanium','Prism','After Hours','Cloud Nine','Vaporwave','Glacier','Solar','Mystic','Retro Wave','Dark Forest','Moonstone','Skyline','Phantom','Radiance','Cobalt','Iridescent','Nova','Minimal','Royal Gold','Celestial','Night Drive','Diamond','Ethereal'],
 name:['Classic','Wide Letter','Modern','Condensed','Outline','Soft Glow','Chrome','Neon','Gradient','Serif Luxe','Mono','Bold','Italic','Shadow','Double Line','Pixel','Holographic','Capsule','Minimal','Elegant','Futurist','Stencil','Rounded','Sharp Edge','Satin','Metallic','Aurora','Electric','Royal','Signature','Arcade','Techno','Geometric','Editorial','Glitch','Orbit','Prism','Sleek','Diamond Cut','Retro','Nova','Monument','Blueprint','Velocity','Sculpted','Glass','Starlight','Cipher','Prestige','Ethereal'],
 avatar:['Silver Ring','Gold Halo','Diamond Crest','Neon Circuit','Orbit Frame','Crystal Edge','Chrome Frame','Aurora Rim','Pulse Ring','Royal Crest','Frost Frame','Prism Border','Solar Halo','Lunar Frame','Cyber Grid','Sapphire Edge','Titanium Ring','Hologram Frame','Nova Border','Electric Arc','Celestial Ring','Shadow Frame','Glacier Rim','Starlight Frame','Emerald Crest','Rose Gold','Laser Border','Cosmic Ring','Velvet Frame','Meteor Edge','Pearl Halo','Obsidian Crest','Radiant Frame','Violet Arc','Blue Ember','Infinity Ring','Photon Frame','Midnight Crest','Prism Halo','Chrome Orbit','Frosted Glass','Solar Edge','Diamond Orbit','Neon Bloom','Satin Frame','Royal Halo','Skyline Rim','Quantum Crest','Platinum','Ethereal']
};
const tierRank=t=>tiers.indexOf(t)+1;
class Identity {
 constructor(store,ErrorType){
  this.s=store;this.Error=ErrorType;
  const avatarColumns=store.all('PRAGMA table_info(portal_avatars)').map(column=>column.name);
  if(!avatarColumns.includes('mime'))store.db.exec("ALTER TABLE portal_avatars ADD COLUMN mime TEXT NOT NULL DEFAULT 'image/jpeg'");
  store.db.exec(\`
   CREATE TABLE IF NOT EXISTS identity_designs(id TEXT PRIMARY KEY,category TEXT NOT NULL,label TEXT NOT NULL,style_key TEXT NOT NULL,required_tier TEXT NOT NULL DEFAULT 'silver',active INTEGER NOT NULL DEFAULT 1,sort_order INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS identity_settings(singleton INTEGER PRIMARY KEY CHECK(singleton=1),views_enabled INTEGER NOT NULL DEFAULT 1,silver_slots INTEGER NOT NULL DEFAULT 3,gold_slots INTEGER NOT NULL DEFAULT 5,diamond_slots INTEGER NOT NULL DEFAULT 10);
   INSERT OR IGNORE INTO identity_settings(singleton) VALUES(1);
   CREATE TABLE IF NOT EXISTS identity_state(user_id TEXT PRIMARY KEY REFERENCES users(id),effect_id TEXT,theme_id TEXT,name_id TEXT,avatar_id TEXT,about TEXT NOT NULL DEFAULT '',banner_mime TEXT,banner_data BLOB,showcase TEXT NOT NULL DEFAULT '[]',presets TEXT NOT NULL DEFAULT '[]');
   CREATE TABLE IF NOT EXISTS identity_views(user_id TEXT PRIMARY KEY REFERENCES users(id),views INTEGER NOT NULL DEFAULT 0);
   CREATE TABLE IF NOT EXISTS identity_achievements(user_id TEXT NOT NULL REFERENCES users(id),achievement_id TEXT NOT NULL,source TEXT NOT NULL,awarded_at INTEGER NOT NULL,actor TEXT,revoked INTEGER NOT NULL DEFAULT 0,reason TEXT NOT NULL DEFAULT '',PRIMARY KEY(user_id,achievement_id));
   CREATE TABLE IF NOT EXISTS identity_audit(id TEXT PRIMARY KEY,actor TEXT NOT NULL,user_id TEXT NOT NULL,action TEXT NOT NULL,achievement_id TEXT NOT NULL,reason TEXT NOT NULL,created INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS vip_loyalty(user_id TEXT NOT NULL REFERENCES users(id),tier TEXT NOT NULL,started INTEGER NOT NULL,ended INTEGER,PRIMARY KEY(user_id,tier));
  \`);
  store.run('INSERT OR IGNORE INTO vip_loyalty(user_id,tier,started,ended) SELECT user_id,tier,started,expiry FROM vip_memberships');
  for(const category of categories)labels[category].forEach((label,i)=>{
   const id=category+'_'+String(i+1).padStart(2,'0');
   const required_tier=i<10?'silver':i<25?'gold':'diamond';
   store.run('INSERT OR IGNORE INTO identity_designs(id,category,label,style_key,required_tier,active,sort_order) VALUES(?,?,?,?,?,1,?)',id,category,label,label.toLowerCase().replace(/[^a-z0-9]+/g,'-'),required_tier,i);
  });
  for(const row of store.all('SELECT user_id FROM portal_profiles WHERE username IS NULL OR username=\'\'')){
   const username='member_'+row.user_id.replace(/-/g,'').slice(0,10);
   store.updateUsername(row.user_id,username);
  }
 }
 fail(status,message){throw new this.Error(status,message);}
 requireFounder(actor){this.s.v3.permit(actor,'founder');}
 activeTier(userId){return this.s.vip.membership(userId)?.tier||null;}
 settings(){return this.s.get('SELECT * FROM identity_settings WHERE singleton=1');}
 catalog(userId){
  const tier=this.activeTier(userId),rank=tierRank(tier);
  return {tier,designs:this.s.all('SELECT id,category,label,style_key AS styleKey,required_tier AS requiredTier,active FROM identity_designs WHERE active=1 ORDER BY category,sort_order')
   .map(d=>({...d,locked:!rank||rank<tierRank(d.requiredTier)})),limits:this.settings()};
 }
 state(userId){
  const row=this.s.get('SELECT * FROM identity_state WHERE user_id=?',userId)||{};
  return {effectId:row.effect_id||null,themeId:row.theme_id||null,nameId:row.name_id||null,avatarId:row.avatar_id||null,
   about:row.about||'',showcase:JSON.parse(row.showcase||'[]'),presets:JSON.parse(row.presets||'[]')};
 }
 save(userId,data){
  this.s.requireActive(userId);
  if(!data||typeof data!=='object')this.fail(400,'Invalid Identity Studio settings.');
  const prior=this.state(userId),tier=this.activeTier(userId),rank=tierRank(tier);
  const selected={effectId:data.effectId===undefined?prior.effectId:data.effectId,themeId:data.themeId===undefined?prior.themeId:data.themeId,nameId:data.nameId===undefined?prior.nameId:data.nameId,avatarId:data.avatarId===undefined?prior.avatarId:data.avatarId};
  const cols=['effect','theme','name','avatar'];
  for(const [key,category] of [['effectId','effect'],['themeId','theme'],['nameId','name'],['avatarId','avatar']]){
   const id=selected[key];if(id===null)continue;
   const d=this.s.get('SELECT * FROM identity_designs WHERE id=? AND category=? AND active=1',id,category);
   if(!d) this.fail(400,'That design is unavailable.');
   if(!rank||rank<tierRank(d.required_tier))this.fail(403,'Your VIP tier does not unlock '+d.label+'.');
  }
  const about=data.about===undefined?prior.about:String(data.about).trim();
  if(about.length>280||/[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F]/.test(about))this.fail(400,'About Me must be 280 characters or fewer.');
  this.s.run(\`INSERT INTO identity_state(user_id,effect_id,theme_id,name_id,avatar_id,about) VALUES(?,?,?,?,?,?)
   ON CONFLICT(user_id) DO UPDATE SET effect_id=excluded.effect_id,theme_id=excluded.theme_id,name_id=excluded.name_id,avatar_id=excluded.avatar_id,about=excluded.about\`,
   userId,selected.effectId,selected.themeId,selected.nameId,selected.avatarId,about);
  return this.state(userId);
 }
 savePreset(userId,name){
  this.s.requireActive(userId);name=String(name||'').trim();
  if(!name||name.length>32)this.fail(400,'Enter a preset name up to 32 characters.');
  const state=this.state(userId),presets=state.presets,limits=this.settings(),tier=this.activeTier(userId);
  const max=tier?(limits[tier+'_slots']||0):0;
  if(presets.length>=max)this.fail(409,'You have reached your saved appearance limit.');
  presets.push({id:randomUUID(),name,appearance:{effectId:state.effectId,themeId:state.themeId,nameId:state.nameId,avatarId:state.avatarId,about:state.about},created:this.s.clock()});
  this.s.run('INSERT INTO identity_state(user_id,presets) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET presets=excluded.presets',userId,JSON.stringify(presets));
  return presets;
 }
 usePreset(userId,id){
  const item=this.state(userId).presets.find(p=>p.id===id);if(!item)this.fail(404,'Saved appearance not found.');
  this.save(userId,item.appearance);return this.state(userId);
 }
 updatePreset(userId,id,name){
  this.s.requireActive(userId);name=String(name||'').trim();
  if(!name||name.length>32)this.fail(400,'Enter a preset name up to 32 characters.');
  const state=this.state(userId),presets=state.presets,item=presets.find(p=>p.id===id);
  if(!item)this.fail(404,'Saved appearance not found.');
  item.name=name;item.appearance={effectId:state.effectId,themeId:state.themeId,nameId:state.nameId,avatarId:state.avatarId,about:state.about};
  this.s.run('INSERT INTO identity_state(user_id,presets) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET presets=excluded.presets',userId,JSON.stringify(presets));
  return presets;
 }
 deletePreset(userId,id){
  this.s.requireActive(userId);const presets=this.state(userId).presets.filter(p=>p.id!==id);
  this.s.run('INSERT INTO identity_state(user_id,presets) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET presets=excluded.presets',userId,JSON.stringify(presets));
  return presets;
 }
 tick(){for(const row of this.s.all('SELECT DISTINCT user_id FROM vip_loyalty'))this.awardAuto(row.user_id);}
 randomise(userId){
  const tier=this.activeTier(userId),rank=tierRank(tier);
  const result={};
  for(const [category,key] of [['effect','effectId'],['theme','themeId'],['name','nameId'],['avatar','avatarId']]){
   const rows=this.s.all('SELECT id FROM identity_designs WHERE category=? AND active=1',category)
    .filter(d=>rank&&rank>=tierRank(this.s.get('SELECT required_tier FROM identity_designs WHERE id=?',d.id).required_tier));
   result[key]=rows.length?rows[Math.floor(Math.random()*rows.length)].id:null;
  }
  return this.save(userId,result);
 }
 vipStarted(userId,tier,now,expiry){
  this.s.run('UPDATE vip_loyalty SET ended=? WHERE user_id=? AND ended>? AND tier<>?',now,userId,now,tier);
  const prior=this.s.get('SELECT started,ended FROM vip_loyalty WHERE user_id=? AND tier=?',userId,tier);
  const started=prior&&prior.ended!==null&&prior.ended>now?prior.started:now;
  this.s.run(`INSERT INTO vip_loyalty(user_id,tier,started,ended) VALUES(?,?,?,?)
   ON CONFLICT(user_id,tier) DO UPDATE SET started=excluded.started,ended=excluded.ended`,userId,tier,started,expiry);
 }
 vipRenewed(userId,tier,expiry){this.s.run('UPDATE vip_loyalty SET ended=? WHERE user_id=? AND tier=?',expiry,userId,tier);}
 vipEnded(userId,tier,now){this.s.run('UPDATE vip_loyalty SET ended=? WHERE user_id=? AND tier=? AND ended>?',now,userId,tier,now);}
 awardAuto(userId){
  const now=this.s.clock(),loyalty=this.s.all('SELECT tier,started,ended FROM vip_loyalty WHERE user_id=?',userId);
  for(const row of loyalty)for(const [key,ms] of milestones)if(Math.min(now,row.ended??now)-row.started>=ms)
   this.award(userId,'vip_'+row.tier+'_'+key,'automatic','',false);
  const earned=this.s.get("SELECT COALESCE(SUM(CASE WHEN delta>0 AND kind NOT IN ('transfer_in','refund','reversal','refund_reversal') THEN delta ELSE 0 END),0) AS total FROM ledger WHERE user_id=?",userId).total;
  for(const [threshold,id] of coinMilestones)if(earned>=threshold)this.award(userId,id,'automatic','',false);
 }
 award(userId,achievementId,source='automatic',actor='',audit=true){
  const allowed=new Set([...tiers.flatMap(t=>milestones.map(([key])=>'vip_'+t+'_'+key)),...coinMilestones.map(x=>x[1])]);
  if(!allowed.has(achievementId))this.fail(400,'Unknown achievement.');
  const prior=this.s.get('SELECT * FROM identity_achievements WHERE user_id=? AND achievement_id=?',userId,achievementId);
  if(prior?.revoked)return false;
  this.s.run('INSERT OR IGNORE INTO identity_achievements(user_id,achievement_id,source,awarded_at,actor) VALUES(?,?,?,?,?)',userId,achievementId,source,this.s.clock(),actor||null);
  return true;
 }
 achievements(userId){
  this.awardAuto(userId);
  const rows=this.s.all('SELECT achievement_id AS id,source,awarded_at AS awardedAt,revoked FROM identity_achievements WHERE user_id=? AND revoked=0 ORDER BY awarded_at',userId);
  return rows.map(r=>({...r,label:this.achievementLabel(r.id)}));
 }
 achievementLabel(id){
  if(id.startsWith('coin_'))return coinMilestones.find(x=>x[1]===id)?.[2]||id;
  const m=id.match(/^vip_(silver|gold|diamond)_(1m|3m|5m|1y)$/);
  if(!m)return id;
  const item=milestones.find(x=>x[0]===m[2]);
  return m[1][0].toUpperCase()+m[1].slice(1)+' VIP · '+item[2];
 }
 showcase(userId,ids){
  this.s.requireActive(userId);
  if(!Array.isArray(ids)||ids.length>20||ids.some(x=>typeof x!=='string'))this.fail(400,'Choose up to 20 earned achievements.');
  const earned=new Set(this.achievements(userId).map(x=>x.id));
  if(ids.some(id=>!earned.has(id)))this.fail(400,'You can only showcase achievements you have earned.');
  this.s.run('INSERT INTO identity_state(user_id,showcase) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET showcase=excluded.showcase',userId,JSON.stringify([...new Set(ids)]));
  return this.state(userId);
 }
 avatarFor(username){
  const row=this.s.get('SELECT u.id FROM users u JOIN portal_profiles p ON p.user_id=u.id WHERE p.username=? COLLATE NOCASE AND p.closed_at IS NULL AND u.banned=0',username);
  return row?this.s.avatar(row.id):null;
 }
 bannerFor(username){
  return this.s.get('SELECT banner_mime AS mime,banner_data AS data FROM identity_state s JOIN portal_profiles p ON p.user_id=s.user_id JOIN users u ON u.id=s.user_id WHERE p.username=? COLLATE NOCASE AND p.closed_at IS NULL AND u.banned=0 AND s.banner_data IS NOT NULL',username)||null;
 }
 setBanner(userId,mime,bytes){
  this.s.requireActive(userId);
  if(!['image/jpeg','image/png','image/webp','image/gif'].includes(mime)||!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>3*1024*1024)this.fail(400,'Choose a JPG, PNG, WebP or GIF banner under 3 MB.');
  this.s.run('INSERT INTO identity_state(user_id,banner_mime,banner_data) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET banner_mime=excluded.banner_mime,banner_data=excluded.banner_data',userId,mime,bytes);
 }
 publicProfile(username,viewerId=null){
  const user=this.s.get(\`SELECT u.id,u.name,u.created,u.banned,p.username,p.closed_at FROM users u JOIN portal_profiles p ON p.user_id=u.id
   WHERE p.username=? COLLATE NOCASE AND p.closed_at IS NULL AND u.banned=0\`,username);
  if(!user)this.fail(404,'This profile is unavailable.');
  const cfg=this.settings(),state=this.state(user.id),vip=this.s.vip.membership(user.id),achievements=this.achievements(user.id);
  const vipPeriod=vip&&this.s.get('SELECT started FROM vip_loyalty WHERE user_id=? AND tier=?',user.id,vip.tier);
  let views=this.s.get('SELECT views FROM identity_views WHERE user_id=?',user.id)?.views||0;
  if(cfg.views_enabled&&viewerId!==user.id){
   this.s.run('INSERT INTO identity_views(user_id,views) VALUES(?,1) ON CONFLICT(user_id) DO UPDATE SET views=views+1',user.id);
   views++;
  }
  const showcased=new Set(state.showcase);
  const badgeRows=achievements.filter(a=>showcased.has(a.id));
  const designIds=[state.effectId,state.themeId,state.nameId,state.avatarId].filter(Boolean);
  const designs=designIds.length?this.s.all('SELECT id,category,label,style_key AS styleKey,required_tier AS requiredTier FROM identity_designs WHERE id IN ('+designIds.map(()=>'?').join(',')+')',...designIds).filter(d=>tierRank(vip?.tier)>=tierRank(d.requiredTier)) :[];
  const avatar=this.s.avatar(user.id);
  return {name:user.name,username:user.username,created:user.created,avatarVersion:avatar?.version||null,
   vip:vip?.tier||null,vipStarted:vipPeriod?.started||vip?.started||null,about:state.about,designs,badges:badgeRows,views:cfg.views_enabled?views:null,
   banner:!!this.s.get('SELECT banner_data FROM identity_state WHERE user_id=? AND banner_data IS NOT NULL',user.id)};
 }
 removeMedia(actor,userId,media,reason=''){
  const staff=this.s.v3.permit(actor,'users.moderate'),target=this.s.user(userId);
  if(!target||target.closed_at)this.fail(404,'Member not found.');
  if(!staff.is_owner&&target.is_owner)this.fail(403,'Only the Founder can moderate the Founder profile.');
  if(!['avatar','banner'].includes(media)||typeof reason!=='string'||reason.length>180)this.fail(400,'Choose a profile image to remove and enter a short reason.');
  if(media==='avatar')this.s.setAvatar(userId,null);
  else this.s.run('UPDATE identity_state SET banner_mime=NULL,banner_data=NULL WHERE user_id=?',userId);
  this.s.v3.audit(actor,'identity.media_removed',userId,'Removed profile '+media+': '+reason);
  return {ok:true};
 }
 admin(actor,action,data){
  this.requireFounder(actor);
  if(action==='settings'){
   const {viewsEnabled,limits}=data||{};
   if(typeof viewsEnabled!=='boolean'||!limits||!['silver','gold','diamond'].every(t=>Number.isInteger(limits[t])&&limits[t]>=0&&limits[t]<=30))this.fail(400,'Invalid Identity Studio settings.');
   this.s.run('UPDATE identity_settings SET views_enabled=?,silver_slots=?,gold_slots=?,diamond_slots=? WHERE singleton=1',Number(viewsEnabled),limits.silver,limits.gold,limits.diamond);
   this.s.v3.audit(actor,'identity.settings','profiles','Updated profile settings');
  }else if(action==='design'){
   const {id,requiredTier,active}=data||{};
   if(!this.s.get('SELECT id FROM identity_designs WHERE id=?',id)||!tiers.includes(requiredTier)||typeof active!=='boolean')this.fail(400,'Invalid design settings.');
   this.s.run('UPDATE identity_designs SET required_tier=?,active=? WHERE id=?',requiredTier,Number(active),id);
   this.s.v3.audit(actor,'identity.design',id,'Updated design access');
  }else if(action==='achievement'){
   const {userId,achievementId,mode,reason=''}=data||{};
   this.s.requireActive(userId);
   if(!['award','revoke'].includes(mode)||typeof reason!=='string'||reason.length>180)this.fail(400,'Invalid achievement action.');
   const allowed=new Set([...tiers.flatMap(t=>milestones.map(([key])=>'vip_'+t+'_'+key)),...coinMilestones.map(x=>x[1])]);
   if(!allowed.has(achievementId))this.fail(400,'Unknown achievement.');
   if(mode==='award'){
    this.s.run(\`INSERT INTO identity_achievements(user_id,achievement_id,source,awarded_at,actor,revoked,reason) VALUES(?,?,'manual',?,?,0,?)
     ON CONFLICT(user_id,achievement_id) DO UPDATE SET source='manual',awarded_at=excluded.awarded_at,actor=excluded.actor,revoked=0,reason=excluded.reason\`,
     userId,achievementId,this.s.clock(),actor,reason);
   }else{
    this.s.run(\`INSERT INTO identity_achievements(user_id,achievement_id,source,awarded_at,actor,revoked,reason) VALUES(?,?,'manual',?,?,1,?)
     ON CONFLICT(user_id,achievement_id) DO UPDATE SET source='manual',actor=excluded.actor,revoked=1,reason=excluded.reason\`,
     userId,achievementId,this.s.clock(),actor,reason);
   }
   this.s.run('INSERT INTO identity_audit VALUES(?,?,?,?,?,?,?)',randomUUID(),actor,userId,mode,achievementId,reason,this.s.clock());
   this.s.v3.audit(actor,'identity.achievement',userId,mode+' '+achievementId+': '+reason);
  }else this.fail(400,'Unknown Identity Studio admin action.');
  return this.adminOverview(actor);
 }
 adminOverview(actor){
  this.requireFounder(actor);
  return {settings:this.settings(),designs:this.s.all('SELECT id,category,label,required_tier AS requiredTier,active FROM identity_designs ORDER BY category,sort_order'),
   recent:this.s.all('SELECT a.*,u.name,u.email FROM identity_audit a JOIN users u ON u.id=a.user_id ORDER BY a.created DESC LIMIT 50')};
 }
}
module.exports={Identity};
