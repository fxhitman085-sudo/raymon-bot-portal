'use strict';
(()=>{
const byId=id=>document.getElementById(id);
const escapeText=value=>String(value??'');
async function api(path,data){
 const response=await fetch(path,{method:data===undefined?'GET':'POST',credentials:'same-origin',cache:'no-store',headers:data===undefined?{}:{'Content-Type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)});
 const value=await response.json().catch(()=>({error:'Unexpected server response.'}));
 if(!response.ok)throw new Error(value.error||'Request failed.');
 return value;
}
const tierName=t=>({silver:'Silver VIP',gold:'Gold VIP',diamond:'Diamond VIP'}[t]||'');
const categoryMap={effect:['effectId','effect'],theme:['themeId','theme'],name:['nameId','name'],avatar:['avatarId','avatar']};
const achievementNames=[
 ...['silver','gold','diamond'].flatMap(t=>['1m','3m','5m','1y'].map(k=>({id:'vip_'+t+'_'+k,label:tierName(t)+' · '+({1m:'1 Month',3m:'3 Months',5m:'5 Months',1y:'1 Year'}[k])}))),
 {id:'coin_3000',label:'3,000 lifetime coins · Coin Collector I'},
 {id:'coin_10000',label:'10,000 lifetime coins · Coin Collector II'},
 {id:'coin_50000',label:'50,000 lifetime coins · Coin Collector III'},
 {id:'coin_100000',label:'100,000 lifetime coins · Coin Legend'}
];
function showError(message){
 const loading=byId('identity-loading'),error=byId('identity-error');
 if(loading)loading.classList.add('identity-hidden');
 if(error){error.textContent=message;error.classList.remove('identity-hidden');}
}
function make(tag,text,cls){
 const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node;
}
async function loadPublic(username){
 try{
  const data=await api('/api/public-profile?'+new URLSearchParams({username}));
  byId('identity-loading').classList.add('identity-hidden');
  const host=byId('public-profile');host.classList.remove('identity-hidden');
  const designByCategory=Object.fromEntries(data.designs.map(d=>[d.category,d]));
  const theme=designByCategory.theme?.styleKey||'standard';
  const hueFor=value=>[...String(value||'standard')].reduce((n,ch)=>n+ch.charCodeAt(0),0)%360;
  const hue=hueFor(theme);
  host.style.setProperty('--profile-hue',String(hue));
  host.style.setProperty('--effect-hue',String(hueFor(designByCategory.effect?.styleKey)));
  host.style.setProperty('--name-hue',String(hueFor(designByCategory.name?.styleKey)));
  host.style.setProperty('--avatar-hue',String(hueFor(designByCategory.avatar?.styleKey)));
  for(const [key,value] of [['effect',designByCategory.effect?.styleKey],['name',designByCategory.name?.styleKey],['avatar',designByCategory.avatar?.styleKey]]){if(value)host.dataset[key]=value;else delete host.dataset[key];}
  byId('public-name').textContent=data.name;
  byId('public-username').textContent='@'+data.username;
  byId('public-about').textContent=data.about||'';
  byId('public-joined').textContent=new Date(data.created).toLocaleDateString(undefined,{month:'long',year:'numeric'});
  byId('public-vip').textContent=tierName(data.vip);
  byId('public-vip-duration').textContent=data.vip?durationLabel(data.vipStarted):'No active VIP';
  if(data.views===null)byId('public-views-wrap').classList.add('identity-hidden');
  else byId('public-views').textContent=Number(data.views).toLocaleString();
  const avatar=byId('public-avatar');avatar.textContent=[...data.name.split(/\s+/)].slice(0,2).map(x=>x[0]||'').join('').toUpperCase();
  if(data.avatarVersion){const img=make('img');img.alt='';img.src='/api/public-avatar?'+new URLSearchParams({username,v:data.avatarVersion});avatar.replaceChildren(img);}
  if(data.banner)byId('public-banner').style.backgroundImage='url("/api/public-banner?'+new URLSearchParams({username})+'")';
  const designs=byId('public-designs');designs.replaceChildren();
  for(const item of data.designs)designs.append(make('span',item.label,'identity-design-chip identity-'+item.category));
  const badges=byId('public-badges');badges.replaceChildren();
  for(const item of data.badges)badges.append(make('span',item.label,'identity-badge'));
  if(!data.badges.length)badges.append(make('span','No showcased achievements yet.','identity-muted'));
  byId('identity-back').href='/';
 }catch(error){showError(error.message);}
}
function durationLabel(started){
 if(!started)return 'Active';
 const months=Math.max(0,Math.floor((Date.now()-started)/(30*86400000)));
 if(months>=12)return Math.floor(months/12)+' year'+(months>=24?'s':'');
 return months+' month'+(months===1?'':'s');
}
async function loadStudio(){
 const [data]=await Promise.all([api('/api/identity')]);
 const catalog=data.catalog,state=data.state;
 for(const [category,[key]] of Object.entries(categoryMap)){
  const select=byId('design-'+category);select.replaceChildren();
  const none=make('option','No selection');none.value='';select.append(none);
  for(const d of catalog.designs.filter(x=>x.category===category)){
   const option=make('option',d.label+(d.locked?' · '+d.requiredTier.toUpperCase()+' VIP':''));option.value=d.id;option.dataset.styleKey=d.styleKey;option.disabled=d.locked;select.append(option);
  }
  select.value=state[key]||'';
  select.addEventListener('change',updatePreview);
 }
 byId('identity-about').value=state.about||'';
 byId('identity-save-limit').textContent='Saved appearance limit: '+(catalog.limits[(catalog.tier||'silver')+'_slots']||0)+' for your current tier.';
 renderPresets(state.presets||[]);
 renderAchievements(data.achievements||[],state.showcase||[]);
 updatePreview();
 byId('identity-loading').classList.add('identity-hidden');
 byId('identity-studio').classList.remove('identity-hidden');
}
function appearancePayload(){
 const out={about:byId('identity-about').value};
 for(const [category,[key]] of Object.entries(categoryMap))out[key]=byId('design-'+category).value||null;
 return out;
}
function updatePreview(){
 const selected=Object.fromEntries(Object.entries(categoryMap).map(([cat])=>[cat,byId('design-'+cat).selectedOptions[0]?.dataset.styleKey||'']));
 const parts=Object.values(selected).filter(Boolean);
 const hueFor=value=>[...String(value||'standard')].reduce((n,ch)=>n+ch.charCodeAt(0),0)%360;
 const theme=selected.theme||'standard',hue=hueFor(theme);
 const preview=byId('identity-preview-copy').parentElement;preview.style.setProperty('--profile-hue',String(hue));
 preview.style.setProperty('--effect-hue',String(hueFor(selected.effect)));
 preview.style.setProperty('--name-hue',String(hueFor(selected.name)));
 preview.style.setProperty('--avatar-hue',String(hueFor(selected.avatar)));
 for(const [key,value] of Object.entries({effect:selected.effect,name:selected.name,avatar:selected.avatar})){if(value)preview.dataset[key]=value;else delete preview.dataset[key];}
 byId('identity-preview-copy').textContent=parts.length?parts.map((value,i)=>value.replaceAll('-',' ')).join('  ·  '):'Standard profile appearance';
}
async function saveStudio(){
 await api('/api/identity',appearancePayload());
 if(typeof note==='function')note('Your profile appearance has been updated.');
}
async function randomise(){
 const {state}=await api('/api/identity/randomise',{});
 for(const [category,[key]] of Object.entries(categoryMap))byId('design-'+category).value=state[key]||'';
 updatePreview();
}
function renderPresets(rows){
 const host=byId('identity-presets');host.replaceChildren();
 if(!rows.length){host.append(make('p','No saved appearances yet.','identity-muted'));return;}
 for(const item of rows){
  const row=make('div',undefined,'identity-preset');row.append(make('strong',item.name));
  const actions=make('div',undefined,'identity-actions');
  const button=make('button','Apply','button subtle');button.type='button';button.addEventListener('click',async()=>{
   try{const result=await api('/api/identity/preset',{action:'apply',id:item.id});for(const [cat,[key]] of Object.entries(categoryMap))byId('design-'+cat).value=result.state[key]||'';byId('identity-about').value=result.state.about||'';updatePreview();}
   catch(e){showError(e.message);}
  });
  const update=make('button','Update with current design','button subtle');update.type='button';update.addEventListener('click',async()=>{const name=prompt('Appearance name',item.name);if(!name)return;try{const {presets}=await api('/api/identity/preset',{action:'update',id:item.id,name});renderPresets(presets);}catch(e){showError(e.message);}});
  const remove=make('button','Delete','button subtle');remove.type='button';remove.addEventListener('click',async()=>{if(!confirm('Delete this saved appearance?'))return;try{const {presets}=await api('/api/identity/preset',{action:'remove',id:item.id});renderPresets(presets);}catch(e){showError(e.message);}});
  actions.append(button,update,remove);row.append(actions);host.append(row);
 }
}
function renderAchievements(rows,selected){
 const host=byId('identity-achievements');host.replaceChildren();
 const unlocked=new Map(rows.map(x=>[x.id,x]));
 for(const item of achievementNames){
  if(!unlocked.has(item.id))continue;
  const label=make('label',undefined,'identity-achievement-choice'),input=document.createElement('input');
  input.type='checkbox';input.value=item.id;input.checked=selected.includes(item.id);label.append(input,make('span',item.label));host.append(label);
 }
 if(!host.children.length)host.append(make('p','No achievements unlocked yet.','identity-muted'));
}
async function uploadBanner(){
 const file=byId('identity-banner-file').files[0];if(!file)throw new Error('Choose a banner first.');
 if(file.size>3*1024*1024)throw new Error('Banner must be under 3 MB.');
 const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(new Error('Could not read banner.'));reader.readAsDataURL(file);});
 await api('/api/identity/banner',{mime:file.type,data});if(typeof note==='function')note('Banner uploaded and displayed on your profile.');
}
function wireStudio(){
 byId('identity-save').addEventListener('click',()=>saveStudio().catch(e=>showError(e.message)));
 byId('identity-random').addEventListener('click',()=>randomise().catch(e=>showError(e.message)));
 byId('identity-preset-save').addEventListener('click',async()=>{
  const name=prompt('Name this appearance');if(!name)return;
  try{const {presets}=await api('/api/identity/preset',{action:'save',name});renderPresets(presets);}
  catch(e){showError(e.message);}
 });
 byId('identity-banner-upload').addEventListener('click',()=>uploadBanner().catch(e=>showError(e.message)));
 byId('identity-showcase-save').addEventListener('click',async()=>{
  const ids=[...byId('identity-achievements').querySelectorAll('input:checked')].map(x=>x.value);
  try{await api('/api/identity/showcase',{ids});if(typeof note==='function')note('Badge showcase saved.');}
  catch(e){showError(e.message);}
 });
}
async function founderLoad(){
 const host=byId('founder-identity');if(!host||host.dataset.loaded==='1')return;
 host.dataset.loaded='1';host.textContent='Loading Identity Studio controls…';
 try{
  const data=await api('/api/owner/identity');host.replaceChildren();
  const settings=data.settings;
  const form=make('form',undefined,'v3-form');
  const enabled=document.createElement('input');enabled.type='checkbox';enabled.checked=!!settings.views_enabled;
  const enabledLabel=make('label','Enable profile view counters','reward-toggle');enabledLabel.prepend(enabled);form.append(enabledLabel);
  const limits={};
  for(const tier of ['silver','gold','diamond']){
   const field=document.createElement('input');field.type='number';field.min=0;field.max=30;field.value=settings[tier+'_slots'];field.required=true;
   const label=make('label',tier.toUpperCase()+' saved appearances');label.append(field);form.append(label);limits[tier]=field;
  }
  const save=make('button','Save profile settings','button primary');save.type='submit';form.append(save);
  form.addEventListener('submit',async e=>{e.preventDefault();try{await api('/api/owner/identity',{action:'settings',viewsEnabled:enabled.checked,limits:Object.fromEntries(Object.entries(limits).map(([k,v])=>[k,Number(v.value)]))});if(typeof note==='function')note('Profile settings saved.');}catch(err){if(typeof note==='function')note(err.message,true);}});
  host.append(form,make('h3','Design access · 200 built-in designs'));
  const designHost=make('div',undefined,'v3-stack');
  for(const d of data.designs){
   const row=make('div',undefined,'identity-preset');row.append(make('strong',d.label+' · '+d.category));
   const tier=document.createElement('select');for(const t of ['silver','gold','diamond']){const o=make('option',t.toUpperCase());o.value=t;tier.append(o);}tier.value=d.requiredTier;
   const active=document.createElement('input');active.type='checkbox';active.checked=!!d.active;
   const saveDesign=make('button','Save','button subtle');saveDesign.type='button';
   saveDesign.addEventListener('click',async()=>{try{await api('/api/owner/identity',{action:'design',id:d.id,requiredTier:tier.value,active:active.checked});if(typeof note==='function')note('Design access updated.');}catch(e){if(typeof note==='function')note(e.message,true);}});
   row.append(tier,make('label','Available'),active,saveDesign);designHost.append(row);
  }
  host.append(designHost,make('h3','Manually award or revoke an achievement'));
  const awardForm=make('form',undefined,'v3-form');
  const search=document.createElement('input');search.placeholder='Member username, email or name';search.required=true;
  const result=document.createElement('select');result.required=true;
  const find=make('button','Find member','button subtle');find.type='button';
  find.addEventListener('click',async()=>{try{const value=await api('/api/owner?'+new URLSearchParams({search:search.value}));result.replaceChildren();for(const u of value.users||value.accounts||[]){const o=make('option',u.name+' · '+u.email);o.value=u.id;result.append(o);}}catch(e){if(typeof note==='function')note(e.message,true);}});
  const achievement=document.createElement('select');for(const a of achievementNames){const o=make('option',a.label);o.value=a.id;achievement.append(o);}
  const mode=document.createElement('select');for(const m of ['award','revoke']){const o=make('option',m==='award'?'Award':'Revoke');o.value=m;mode.append(o);}
  const reason=document.createElement('input');reason.maxLength=180;reason.placeholder='Reason for audit log';reason.required=true;
  awardForm.append(search,find,result,achievement,mode,reason);
  const submit=make('button','Apply achievement action','button primary');submit.type='submit';awardForm.append(submit);
  awardForm.addEventListener('submit',async e=>{e.preventDefault();try{await api('/api/owner/identity',{action:'achievement',userId:result.value,achievementId:achievement.value,mode:mode.value,reason:reason.value});if(typeof note==='function')note('Achievement action saved.');}catch(err){if(typeof note==='function')note(err.message,true);}});
  host.append(awardForm,make('h3','Recent achievement actions'));
  for(const item of data.recent)host.append(make('p',item.name+' · '+item.action+' · '+item.achievement_id+' · '+new Date(item.created).toLocaleString(),'identity-muted'));
 }catch(error){host.textContent=error.message;host.dataset.loaded='0';}
}
if(byId('identity-page')){
 const path=location.pathname;
 if(path==='/identity-studio'){byId('identity-back').href='/';byId('identity-back').textContent='Back to dashboard';wireStudio();loadStudio().catch(e=>showError(e.message));}
 else loadPublic(decodeURIComponent(path.split('/').pop()));
}else{
 const launch=byId('view-identity');
 if(launch)launch.addEventListener('click',()=>location.assign('/identity-studio'));
 const ownProfile=byId('view-public-profile');
 if(ownProfile)ownProfile.addEventListener('click',()=>{const username=typeof current!=='undefined'?current?.user?.username:null;if(username)location.assign('/u/'+encodeURIComponent(username));else if(typeof note==='function')note('Set a username before opening your public profile.',true);});
 const panel=byId('founder-identity-panel');
 if(panel)panel.addEventListener('toggle',()=>{if(panel.open)founderLoad();});
}
})();