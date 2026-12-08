const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {Store,OWNER_EMAIL}=require('./store');

function fixture(t){
  let now=Date.UTC(2026,0,1);
  const store=new Store(':memory:',()=>now,4);
  t.after(()=>store.db.close());
  const owner=randomUUID();
  store.tx(()=>{
    store.run('INSERT INTO users(id,email,name,created) VALUES (?,?,?,?)',owner,OWNER_EMAIL,'Founder',now);
    store.run('INSERT INTO owner VALUES (1,?)',owner);
    store.run('INSERT INTO passwords VALUES (?,?,?)',OWNER_EMAIL,owner,'test');
    store.createProfile(owner,'founder');
  });
  const member=store.register({email:'identity-member@example.test',name:'Identity Member',digest:'test',username:'identitymember'}).id;
  return {store,owner,member,advance(ms){now+=ms;},now:()=>now};
}

test('Identity Studio seeds exactly 200 designs with tier-gated access',t=>{
  const {store,member}=fixture(t);
  const catalogue=store.identity.catalogueFor(member);
  assert.equal(catalogue.length,200);
  for(const category of ['effects','themes','names','avatars'])
    assert.equal(catalogue.filter(x=>x.category===category).length,50);
  assert.equal(catalogue.filter(x=>x.unlocked).length,0);
  assert.equal(new Set(catalogue.map(x=>x.name)).size,200);
});

test('VIP users can combine designs and save within their tier limit',t=>{
  const {store,owner,member}=fixture(t);
  store.vip.grant(owner,{userId:member,tier:'silver',days:30});
  store.identity.selectDesign(member,{category:'effects',designId:'effects_01'});
  store.identity.selectDesign(member,{category:'themes',designId:'themes_01'});
  const saved=store.identity.saveAppearance(member,'My first look');
  assert.equal(Object.keys(saved.selection).length,2);
  assert.throws(()=>store.identity.selectDesign(member,{category:'names',designId:'names_11'}),{status:403});
  store.identity.selectDesign(member,{category:'names',designId:'names_01'});
  store.identity.applyAppearance(member,saved.id);
  assert.equal(store.identity.selections(member).names,undefined);
});

test('lifetime coin achievements persist after spending and can be revoked by Founder',t=>{
  const {store,owner,member}=fixture(t);
  store.credit(member,3000,'reward','Earned reward');
  assert.ok(store.identity.badges(member).some(x=>x.badge_key==='coin_3000'));
  store.credit(member,-2500,'purchase','Spent coins');
  assert.ok(store.identity.badges(member).some(x=>x.badge_key==='coin_3000'));
  store.identity.founderAward(owner,member,'coin_10000','award');
  assert.ok(store.identity.badges(member).some(x=>x.badge_key==='coin_10000'));
  store.identity.founderAward(owner,member,'coin_10000','revoke');
  assert.ok(!store.identity.badges(member).some(x=>x.badge_key==='coin_10000'));
});

test('VIP loyalty timers reset after expiry and achievements remain earned',t=>{
  const {store,owner,member,advance,now}=fixture(t);
  store.vip.grant(owner,{userId:member,tier:'silver',days:40});
  const started=store.get('SELECT started FROM identity_vip_loyalty WHERE user_id=? AND tier=?',member,'silver').started;
  advance(31*86400000);
  store.identity.syncVipAchievements(member);
  assert.ok(store.identity.badges(member).some(x=>x.badge_key==='vip_silver_1m'));
  advance(10*86400000);
  store.identity.syncVipAchievements(member);
  store.vip.revoke(owner,member);
  store.identity.syncVipAchievements(member);
  store.vip.grant(owner,{userId:member,tier:'silver',days:40});
  const restarted=store.get('SELECT started FROM identity_vip_loyalty WHERE user_id=? AND tier=?',member,'silver').started;
  assert.ok(restarted>started);
  assert.equal(restarted,now());
});

test('profile banners publish immediately and admins can remove them',t=>{
  const {store,owner,member}=fixture(t);
  store.identity.updateProfile(member,{bio:'Hello RAYMON',banner:'data:image/png;base64,YQ=='});
  assert.equal(store.identity.profileSettings(member).bio,'Hello RAYMON');
  assert.ok(store.identity.profileSettings(member).banner);
  store.identity.moderateProfile(owner,member,'banner');
  assert.equal(store.identity.profileSettings(member).banner,'');
});
