'use strict';

// RAYMON Identity Studio domain module.
// This module owns the catalogue, saved appearances, public profile metadata,
// achievement records and Founder award/revoke actions.
const {randomUUID}=require('node:crypto');
const categories=['effects','themes','names','avatars'];
const tiers=['silver','gold','diamond'];
const thresholds=[{months:1,label:'1 Month'},{months:3,label:'3 Months'},{months:5,label:'5 Months'},{months:12,label:'1 Year'}];
const coinMilestones=[{amount:3000,key:'coin_3000',name:'Coin Collector I'},{amount:10000,key:'coin_10000',name:'Coin Collector II'},{amount:50000,key:'coin_50000',name:'Coin Collector III'},{amount:100000,key:'coin_100000',name:'Coin Legend'}];
const slug=(s)=>String(s).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
function makeCatalogue(){
  const combine=(a,b)=>a.flatMap(x=>b.map(y=>x+' '+y)).slice(0,50);
  const styles={
    effects:combine(['Aurora','Neon','Prism','Stardust','Electric','Cosmic','Velvet','Chrome','Ember','Frost'],['Halo','Pulse','Drift','Bloom','Sparks']),
    themes:combine(['Midnight','Silverline','Golden','Neon','Arctic','Solar','Monochrome','Cyber','Deep Space','Minimal'],['Luxe','District','Glass','Garden','Studio']),
    names:combine(['Signature','Monolith','Velocity','Prestige','Horizon','Arcade','Orbit','Nova','Eclipse','Legacy'],['Classic','Serif','Display','Outline','Motion']),
    avatars:combine(['Silver','Gold','Diamond','Neon','Orbit','Aurora','Chrome','Prism','Pulse','Minimal'],['Crest','Ring','Frame','Halo','Edge'])
  };
  const out=[];
  for(const category of categories)for(let i=0;i<50;i++){
    out.push({id:category+'_'+String(i+1).padStart(2,'0'),category,name:(category==='effects'?'Effect':category==='themes'?'Theme':category==='names'?'Name': 'Avatar')+' · '+styles[category][i],
      index:i+1,defaultAccess:i<10?['silver','gold','diamond']:i<25?['gold','diamond']:['diamond']});
  }
  return out;
}
const catalogue=makeCatalogue();
class IdentityStudio{
  constructor(store,ErrorType){
    this.s=store;this.Error=ErrorType;
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS identity_profiles(
        user_id TEXT PRIMARY KEY REFERENCES users(id), bio TEXT NOT NULL DEFAULT '',
        banner_data TEXT NOT NULL DEFAULT '', profile_views INTEGER NOT NULL DEFAULT 0,
        updated INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS identity_settings(
        singleton INTEGER PRIMARY KEY CHECK(singleton=1), views_enabled INTEGER NOT NULL DEFAULT 1,
        tier_limits TEXT NOT NULL DEFAULT '{"silver":3,"gold":5,"diamond":10}',
        feature_access TEXT NOT NULL DEFAULT '{}'
      );
      INSERT OR IGNORE INTO identity_settings(singleton) VALUES(1);
      CREATE TABLE IF NOT EXISTS identity_design_access(
        design_id TEXT PRIMARY KEY, access_tiers TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE IF NOT EXISTS identity_selections(
        user_id TEXT NOT NULL REFERENCES users(id), category TEXT NOT NULL, design_id TEXT NOT NULL,
        PRIMARY KEY(user_id,category)
      );
      CREATE TABLE IF NOT EXISTS identity_appearances(
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL,
        selection_json TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS identity_appearances_user ON identity_appearances(user_id,created);
      CREATE TABLE IF NOT EXISTS identity_vip_loyalty(
        user_id TEXT NOT NULL REFERENCES users(id), tier TEXT NOT NULL,
        started INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(user_id,tier)
      );
      CREATE TABLE IF NOT EXISTS identity_badges(
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), badge_key TEXT NOT NULL,
        source TEXT NOT NULL CHECK(source IN ('automatic','manual')), awarded_by TEXT,
        awarded_at INTEGER NOT NULL, revoked_at INTEGER, revoked_by TEXT
      );
      CREATE INDEX IF NOT EXISTS identity_badges_user ON identity_badges(user_id,revoked_at);
      CREATE TABLE IF NOT EXISTS identity_showcase(
        user_id TEXT NOT NULL REFERENCES users(id), badge_key TEXT NOT NULL,
        PRIMARY KEY(user_id,badge_key)
      );
      CREATE TABLE IF NOT EXISTS identity_audit(
        id TEXT PRIMARY KEY, actor TEXT NOT NULL, user_id TEXT NOT NULL,
        action TEXT NOT NULL, badge_key TEXT NOT NULL, created INTEGER NOT NULL
      );
    `);
    for(const d of catalogue)store.run(
      'INSERT OR IGNORE INTO identity_design_access(design_id,access_tiers,enabled) VALUES(?,?,1)',
      d.id,JSON.stringify(d.defaultAccess));
    for(const u of store.all('SELECT id,name FROM users'))store.run(
      'INSERT OR IGNORE INTO identity_profiles(user_id) VALUES(?)',u.id);
    // Every existing account receives a stable public handle; members can edit it later.
    for(const u of store.all('SELECT p.user_id,u.name FROM portal_profiles p JOIN users u ON u.id=p.user_id WHERE p.username IS NULL AND p.closed_at IS NULL')){
      const base=String(u.name||'member').toLowerCase().replace(/[^a-z0-9_]/g,'').slice(0,14)||'member';
      const suffix=String(u.user_id).replace(/[^a-z0-9]/gi,'').slice(0,8).toLowerCase();
      store.updateUsername(u.user_id,base+'_'+suffix);
    }
  }
  fail(code,message){throw new this.Error(code,message);}
  settings(){return this.s.get('SELECT * FROM identity_settings WHERE singleton=1');}
  tier(userId){const m=this.s.vip.membership(userId);return m&&m.expiry>this.s.clock()?m.tier:null;}
  limits(){try{return JSON.parse(this.settings().tier_limits)}catch{return {silver:3,gold:5,diamond:10};}}
  access(){return this.s.all('SELECT * FROM identity_design_access').map(x=>({...x,access_tiers:JSON.parse(x.access_tiers)}));}
  catalogueFor(userId){
    const tier=this.tier(userId), access=new Map(this.access().map(x=>[x.design_id,x]));
    return catalogue.map(d=>{const rule=access.get(d.id);return {...d,accessTiers:rule?.access_tiers||[],unlocked:!!tier&&!!rule?.enabled&&rule.access_tiers.includes(tier)};});
  }
  selections(userId){
    return Object.fromEntries(this.s.all('SELECT category,design_id FROM identity_selections WHERE user_id=?',userId).map(x=>[x.category,x.design_id]));
  }
  searchMembers(query){
    const q=typeof query==='string'?query.trim().slice(0,40):'';if(q.length<2)return [];
    return this.s.all(`SELECT p.username,u.name,m.tier AS vipTier FROM portal_profiles p JOIN users u ON u.id=p.user_id
      LEFT JOIN vip_memberships m ON m.user_id=u.id AND m.expiry>?
      WHERE u.banned=0 AND p.closed_at IS NULL AND p.username IS NOT NULL
      AND (lower(p.username) LIKE lower(?) OR lower(u.name) LIKE lower(?))
      ORDER BY CASE WHEN lower(p.username)=lower(?) THEN 0 ELSE 1 END,lower(p.username) LIMIT 20`,
      this.s.clock(),'%'+q+'%','%'+q+'%',q).map(x=>({username:x.username,displayName:x.name,vip:x.vipTier||null}));
  }
  publicProfile(username,viewerId=null){
    const user=this.s.get(`SELECT u.id,u.name,u.created,u.banned,p.username,p.closed_at
      FROM users u JOIN portal_profiles p ON p.user_id=u.id WHERE lower(p.username)=lower(?)`,username);
    if(!user||user.banned||user.closed_at)return null;
    const vip=this.s.vip.status(user.id),settings=this.settings();
    if(viewerId!==user.id&&settings.views_enabled)this.s.run('UPDATE identity_profiles SET profile_views=profile_views+1 WHERE user_id=?',user.id);
    const identity=this.s.get('SELECT bio,banner_data,profile_views FROM identity_profiles WHERE user_id=?',user.id)||{};
    const vipStart=this.s.get('SELECT started FROM identity_vip_loyalty WHERE user_id=? AND tier=?',user.id,vip.tier)?.started||0;
    const badges=this.s.all('SELECT b.badge_key,b.awarded_at FROM identity_badges b JOIN identity_showcase s ON s.user_id=b.user_id AND s.badge_key=b.badge_key WHERE b.user_id=? AND b.revoked_at IS NULL ORDER BY b.awarded_at',user.id);
    const selected=this.s.all('SELECT category,design_id FROM identity_selections WHERE user_id=?',user.id).map(x=>({...x,name:catalogue.find(d=>d.id===x.design_id)?.name||x.design_id}));
    const avatar=this.s.avatar(user.id);
    return {username:user.username,displayName:user.name,joinedAt:user.created,vip:vip.tier&&vip.expires>this.s.clock()?{tier:vip.tier,expires:vip.expires}:null,
      bio:identity.bio||'',banner:identity.banner_data||'',avatarVersion:avatar?.version||null,
      profileViews:settings.views_enabled?(identity.profile_views||0):null,vipDuration:vip.tier&&vip.expires>this.s.clock()&&vipStart?Math.max(0,this.s.clock()-vipStart):null,designs:Object.fromEntries(selected.map(x=>[x.category,{id:x.design_id,name:x.name}])),badges};
  }
  profileSettings(userId){return this.s.get('SELECT bio,banner_data AS banner FROM identity_profiles WHERE user_id=?',userId)||{bio:'',banner:''};}
  updateProfile(userId,{bio,banner}){
    if(bio!==undefined&&(typeof bio!=='string'||bio.length>500))this.fail(400,'Bio must be 500 characters or fewer.');
    if(banner!==undefined&&(typeof banner!=='string'||banner.length>2_800_000))this.fail(400,'Banner must be a supported image under 2 MB.');
    if(banner!==undefined&&banner&&!/^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(banner))this.fail(400,'Choose a JPG, PNG, WebP or GIF banner.');
    this.s.run('UPDATE identity_profiles SET bio=coalesce(?,bio),banner_data=coalesce(?,banner_data),updated=? WHERE user_id=?',
      bio===undefined?null:bio,banner===undefined?null:banner,this.s.clock(),userId);
    return {ok:true};
  }
  selectDesign(userId,{category,designId}){
    if(!categories.includes(category))this.fail(400,'Unknown design category.');
    const design=catalogue.find(x=>x.id===designId&&x.category===category);
    const configured=this.s.get('SELECT access_tiers FROM identity_design_access WHERE design_id=? AND enabled=1',designId);
    const tier=this.tier(userId);
    if(!design||!configured||!tier||!JSON.parse(configured.access_tiers).includes(tier))this.fail(403,'This design is not available for your current VIP tier.');
    this.s.run('INSERT INTO identity_selections(user_id,category,design_id) VALUES(?,?,?) ON CONFLICT(user_id,category) DO UPDATE SET design_id=excluded.design_id',userId,category,designId);
    return this.selections(userId);
  }
  saveAppearance(userId,name){
    const clean=typeof name==='string'?name.trim().slice(0,32):'';
    if(!clean)this.fail(400,'Enter a name for this appearance.');
    const tier=this.tier(userId),limits=this.limits(),limit=tier?(limits[tier]||0):0;
    if(!limit)this.fail(403,'An active VIP membership is required to save appearances.');
    const count=this.s.get('SELECT count(*) AS n FROM identity_appearances WHERE user_id=?',userId).n;
    if(count>=limit)this.fail(409,'You have reached your saved appearance limit.');
    const id=randomUUID(),now=this.s.clock();
    this.s.run('INSERT INTO identity_appearances VALUES(?,?,?,?,?,?)',id,userId,clean,JSON.stringify(this.selections(userId)),now,now);
    return {id,name:clean,selection:this.selections(userId)};
  }
  appearances(userId){return this.s.all('SELECT id,name,selection_json,created,updated FROM identity_appearances WHERE user_id=? ORDER BY created',userId).map(x=>({...x,selection:JSON.parse(x.selection_json)}));}
  applyAppearance(userId,id){
    const row=this.s.get('SELECT * FROM identity_appearances WHERE id=? AND user_id=?',id,userId);
    if(!row)this.fail(404,'Saved appearance not found.');
    const selection=JSON.parse(row.selection_json);
    for(const [category,designId] of Object.entries(selection)){
      if(!categories.includes(category))this.fail(400,'Saved appearance contains an invalid category.');
      const design=catalogue.find(x=>x.id===designId&&x.category===category);
      const access=this.s.get('SELECT access_tiers FROM identity_design_access WHERE design_id=? AND enabled=1',designId);
      if(!design||!access||!this.tier(userId)||!JSON.parse(access.access_tiers).includes(this.tier(userId)))this.fail(403,'A design in this saved appearance is no longer available to your VIP tier.');
    }
    this.s.tx(()=>{
      this.s.run('DELETE FROM identity_selections WHERE user_id=?',userId);
      for(const [category,designId] of Object.entries(selection))this.s.run('INSERT INTO identity_selections(user_id,category,design_id) VALUES(?,?,?)',userId,category,designId);
    });
    return this.selections(userId);
  }
  deleteAppearance(userId,id){this.s.run('DELETE FROM identity_appearances WHERE id=? AND user_id=?',id,userId);return {ok:true};}
  earnedCoins(userId){
    const rows=this.s.all('SELECT delta,kind FROM ledger WHERE user_id=?',userId);let total=0;
    for(const row of rows){const kind=String(row.kind||'').toLowerCase();
      if(/refund|revers|chargeback|rollback|void/.test(kind))total-=Math.abs(row.delta);
      else if(row.delta>0)total+=row.delta;
    }
    return Math.max(0,total);
  }
  syncCoinAchievements(userId){
    const total=this.earnedCoins(userId);
    for(const m of coinMilestones)if(total>=m.amount&&!this.s.get('SELECT id FROM identity_badges WHERE user_id=? AND badge_key=?',userId,m.key))
      this.s.run('INSERT INTO identity_badges(id,user_id,badge_key,source,awarded_at) VALUES(?,?,?,?,?)',randomUUID(),userId,m.key,'automatic',this.s.clock());
  }
  badges(userId){this.syncCoinAchievements(userId);return this.s.all('SELECT badge_key,awarded_at FROM identity_badges WHERE user_id=? AND revoked_at IS NULL ORDER BY awarded_at',userId);}
  showcase(userId,keys){
    if(!Array.isArray(keys)||keys.length>40||keys.some(x=>typeof x!=='string'))this.fail(400,'Choose valid earned badges to showcase.');
    const earned=new Set(this.badges(userId).map(x=>x.badge_key));
    if(keys.some(x=>!earned.has(x)))this.fail(400,'You can only showcase badges you have earned.');
    this.s.run('UPDATE identity_profiles SET updated=? WHERE user_id=?',this.s.clock(),userId);
    this.s.run('DELETE FROM identity_showcase WHERE user_id=?',userId);
    for(const key of keys)this.s.run('INSERT INTO identity_showcase(user_id,badge_key) VALUES(?,?)',userId,key);
    return {ok:true};
  }
  beginVipStint(userId,tier,now=this.s.clock(),reset=false){
    const row=this.s.get('SELECT started FROM identity_vip_loyalty WHERE user_id=? AND tier=?',userId,tier);
    if(reset||!row||!row.started)this.s.run('INSERT INTO identity_vip_loyalty(user_id,tier,started) VALUES(?,?,?) ON CONFLICT(user_id,tier) DO UPDATE SET started=excluded.started',userId,tier,now);
    this.syncVipAchievements(userId);
  }
  syncVipAchievements(userId){
    const now=this.s.clock(),m=this.s.get('SELECT tier,expiry FROM vip_memberships WHERE user_id=?',userId);
    const active=m&&m.expiry>now?m:null;
    for(const tier of tiers){
      let row=this.s.get('SELECT started FROM identity_vip_loyalty WHERE user_id=? AND tier=?',userId,tier);
      if(!active||active.tier!==tier){
        if(row?.started)this.s.run('UPDATE identity_vip_loyalty SET started=0 WHERE user_id=? AND tier=?',userId,tier);
        continue;
      }
      if(!row||!row.started){this.s.run('INSERT INTO identity_vip_loyalty(user_id,tier,started) VALUES(?,?,?) ON CONFLICT(user_id,tier) DO UPDATE SET started=excluded.started',userId,tier,now);row={started:now};}
      const months=Math.floor((now-row.started)/(30.4375*86400000));
      for(const threshold of thresholds){
        const key='vip_'+tier+'_'+threshold.months+'m';
        if(months>=threshold.months&&!this.s.get('SELECT id FROM identity_badges WHERE user_id=? AND badge_key=?',userId,key))
          this.s.run('INSERT INTO identity_badges(id,user_id,badge_key,source,awarded_at) VALUES(?,?,?,?,?)',randomUUID(),userId,key,'automatic',now);
      }
    }
  }
  moderateProfile(actor,userId,field){
    this.s.v3.permit(actor,'users.moderate');
    if(!this.s.user(userId)||!['avatar','banner'].includes(field))this.fail(400,'Choose a valid member and profile item.');
    if(field==='avatar')this.s.run('DELETE FROM portal_avatars WHERE user_id=?',userId);
    else this.s.run("UPDATE identity_profiles SET banner_data='',updated=? WHERE user_id=?",this.s.clock(),userId);
    this.s.v3.audit(actor,'profile.moderate',userId,'Removed profile '+field+' after review');
    this.s.event(userId,null,'Profile content removed','An administrator removed your '+field+' because it did not meet RAYMON profile rules.');
    return {ok:true};
  }
  founderAward(actor,userId,badgeKey,action){
    this.s.v3.permit(actor,'founder');
    const allowed=[...coinMilestones.map(x=>x.key),...tiers.flatMap(t=>thresholds.map(x=>'vip_'+t+'_'+x.months+'m'))];
    if(!allowed.includes(badgeKey)||!['award','revoke'].includes(action))this.fail(400,'Choose a supported RAYMON achievement action.');
    const now=this.s.clock();
    if(action==='award'){
      if(!this.s.get('SELECT id FROM identity_badges WHERE user_id=? AND badge_key=? AND revoked_at IS NULL',userId,badgeKey))
        this.s.run('INSERT INTO identity_badges(id,user_id,badge_key,source,awarded_by,awarded_at) VALUES(?,?,?,?,?,?)',randomUUID(),userId,badgeKey,'manual',actor,now);
    }else{
      this.s.run('UPDATE identity_badges SET revoked_at=?,revoked_by=? WHERE user_id=? AND badge_key=? AND revoked_at IS NULL',now,actor,userId,badgeKey);
    }
    this.s.run('INSERT INTO identity_audit VALUES(?,?,?,?,?,?)',randomUUID(),actor,userId,action,badgeKey,now);
    this.s.v3.audit(actor,'identity.'+action,userId,badgeKey);
    return {ok:true,badges:this.badges(userId)};
  }
  founderSettings(actor,{viewsEnabled,tierLimits,designAccess}){
    this.s.v3.permit(actor,'founder');
    if(viewsEnabled!==undefined&&typeof viewsEnabled!=='boolean')this.fail(400,'Invalid profile view setting.');
    if(tierLimits!==undefined){
      for(const t of tiers)if(!Number.isSafeInteger(tierLimits[t])||tierLimits[t]<0||tierLimits[t]>50)this.fail(400,'Saved appearance limits must be between 0 and 50.');
      this.s.run('UPDATE identity_settings SET tier_limits=? WHERE singleton=1',JSON.stringify(tierLimits));
    }
    if(viewsEnabled!==undefined)this.s.run('UPDATE identity_settings SET views_enabled=? WHERE singleton=1',Number(viewsEnabled));
    if(Array.isArray(designAccess))for(const d of designAccess){
      if(!catalogue.some(x=>x.id===d.id)||!Array.isArray(d.tiers)||d.tiers.some(t=>!tiers.includes(t)))this.fail(400,'Invalid design access rule.');
      this.s.run('UPDATE identity_design_access SET access_tiers=?,enabled=? WHERE design_id=?',JSON.stringify(d.tiers),Number(d.enabled!==false),d.id);
    }
    this.s.v3.audit(actor,'identity.settings','all','Updated Identity Studio settings');
    return {viewsEnabled:!!this.settings().views_enabled,tierLimits:this.limits(),designAccess:this.access()};
  }
}
module.exports={IdentityStudio,categories,catalogue,coinMilestones,thresholds};
