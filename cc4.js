'use strict';
/* Control Center 4.0: reorganize existing live controls rather than cloning them. */
const cc4Pages=[
  ['overview','Overview','layout-dashboard','Overview & system health','Platform performance and urgent operational status'],
  ['users','Manage Users','users','User Management','Search accounts, balances and moderation'],
  ['bots','Manage Bots','bot','Bot Operations','Connection health and pairing diagnostics'],
  ['finance','Finance','wallet','Financial Center','Payments, packages and approved revenue'],
  ['vip','VIP','crown','VIP Management','Memberships and plan administration'],
  ['releases','Beta & Releases','flask-conical','Beta Testing & Global Launch','Test upcoming features, select VIP tiers and launch globally'],
  ['recruitment','Admin Recruitment','shield-check','Admin Recruitment','Applications and recruitment rounds'],
  ['support','Support','headset','Support Center','Customer requests and priority tickets'],
  ['chat','Community Chat','messages-square','Community Moderation','Reported messages and chat moderation'],
  ['staff','Staff','shield-check','Staff Directory','Appointments and staff management'],
  ['roles','Roles','sliders-horizontal','Role Permissions','Configure access for Adm Lvl 1–7'],
  ['marketing','Marketing','megaphone','Marketing Center','Rewards, referrals and announcements'],
  ['recovery','Recovery','key-round','Account Recovery','Verified password reset approvals'],
  ['maintenance','Maintenance','wrench','Bot Maintenance','Control which bot products accept new deployments'],
  ['audit','Audit','scroll-text','Audit & Security','Administration records and accountability']
];
let cc4Page='overview',cc4Ready=false,cc4Seq=0;
function cc4Build(){
  if(cc4Ready)return;
  const area=$('owner-view');
  const shell=element('div',undefined,'cc4-shell');
  shell.id='cc4-shell';
  const sidebar=element('aside',undefined,'cc4-sidebar');
  sidebar.setAttribute('aria-label','Control Center navigation');
  const identity=element('div',undefined,'cc4-brand');
  identity.append(element('span','R','cc4-brand-mark'));
  const identityText=element('div');
  identityText.append(element('strong','RAYMON CONTROL'),element('small','CONTROL CENTER 4.0'));
  identity.append(identityText);sidebar.append(identity);
  const nav=element('nav',undefined,'cc4-nav');
  const navGroups=new Map();
  const groupNames={overview:'COMMAND CENTER',users:'ACCOUNTS & STAFF',staff:'ACCOUNTS & STAFF',roles:'ACCOUNTS & STAFF',recruitment:'ACCOUNTS & STAFF',bots:'BOT OPERATIONS',maintenance:'BOT OPERATIONS',releases:'BOT OPERATIONS',finance:'BUSINESS & REVENUE',vip:'BUSINESS & REVENUE',marketing:'BUSINESS & REVENUE',support:'SUPPORT & COMMUNITY',chat:'SUPPORT & COMMUNITY',recovery:'SECURITY',audit:'SECURITY'};
  for(const [key,label,icon] of cc4Pages){
    const groupName=groupNames[key]||'MORE';
    if(!navGroups.has(groupName)){
      const group=element('div',undefined,'cc4-nav-group');
      group.append(element('p',groupName,'cc4-nav-heading'));
      nav.append(group);navGroups.set(groupName,group);
    }
    const button=element('button',undefined,'cc4-link');
    button.id='cc4-tab-'+key;
    button.type='button';button.dataset.cc4Tab=key;
    button.setAttribute('aria-controls','cc4-pane-'+key);
    const glyph=element('span',undefined,'cc4-glyph');
    glyph.textContent=({overview:'▦',users:'♙',bots:'◈',finance:'▣',vip:'♛',support:'☏',staff:'♜',roles:'⚙',marketing:'✦',recovery:'♢',audit:'≡'})[key]||'•';
    const title=element('span',label);
    button.append(glyph,title);
    button.addEventListener('click',()=>cc4Show(key));
    navGroups.get(groupName).append(button);
  }
  sidebar.append(nav);
  const workspace=element('div',undefined,'cc4-workspace');
  const top=element('div',undefined,'cc4-topbar');
  const topText=element('div');
  const eyebrow=element('p','PLATFORM MANAGEMENT','cc4-eyebrow');
  const heading=element('h2','Overview');heading.id='cc4-section-title';
  const subtitle=element('p','','cc4-subtitle');subtitle.id='cc4-section-subtitle';
  topText.append(eyebrow,heading,subtitle);
  const status=element('div','● Secure administration','cc4-system-status');
  top.append(topText,status);
  workspace.append(top);
  for(const [key] of cc4Pages){
    const pane=element('section',undefined,'cc4-pane');
    pane.id='cc4-pane-'+key;
    pane.setAttribute('aria-labelledby','cc4-section-title');
    pane.hidden=true;
    workspace.append(pane);
  }
  shell.append(sidebar,workspace);
  area.querySelector('.owner-head').insertAdjacentElement('afterend',shell);
  const move=(id,page)=>{
    const item=$(id);
    if(!item)return;
    $('cc4-pane-'+page).append(item);
  };
  for(const id of ['platform-stats'])move(id,'overview');
  for(const id of ['search-form','staff-accounts','admin-detail'])move(id,'users');
  for(const id of ['staff-diagnostic-panel'])move(id,'bots');
  for(const id of ['founder-packages-panel','founder-payments-panel'])move(id,'finance');
  move('staff-vip-panel','vip');
  move('staff-inbox-panel','support');
  move('founder-staff-panel','staff');
  for(const id of ['founder-rewards','staff-promos-panel','staff-referrals-panel','staff-announcements'])move(id,'marketing');
  move('founder-v2-pricing-panel','finance');
  move('founder-ai-support-panel','support');
  move('founder-ai-admin-panel','roles');
  move('staff-recovery-panel','recovery');
  move('founder-audit-panel','audit');
  const stat=$('platform-stats');
  stat.classList.add('cc4-legacy-stat');
  const metricHost=element('div',undefined,'cc4-metrics');
  metricHost.id='cc4-metrics';
  stat.insertAdjacentElement('beforebegin',metricHost);
  const activity=element('div',undefined,'cc4-overview-bottom');
  activity.append(element('article','Platform health information refreshes when you open the overview.','cc4-information'));
  $('cc4-pane-overview').append(activity);
  const back=element('button','Back to users','button subtle');
  back.type='button';
  back.addEventListener('click',()=>{
    selectedUser=null;
    $('admin-detail').hidden=true;
    $('search').focus();
  });
  $('admin-detail').prepend(back);
  const menu=element('button','Owner menu','button subtle cc4-menu-toggle');
  menu.type='button';
  nav.id='cc4-navigation';
  menu.setAttribute('aria-controls',nav.id);
  menu.setAttribute('aria-expanded','false');
  menu.addEventListener('click',()=>{
    menu.setAttribute('aria-expanded',String(menu.getAttribute('aria-expanded')!=='true'));
  });
  sidebar.insertBefore(menu,nav);
  nav.addEventListener('click',event=>{
    if(event.target.closest('button'))menu.setAttribute('aria-expanded','false');
  });
  cc4Ready=true;
  cc4Show('overview');
}
async function showProfileVip(panel,target){
  panel.replaceChildren(element('p','Loading membership…','muted'));
  try{
    const {tier}=await request('/api/vip/profile?user='+encodeURIComponent(target.id));
    if(!panel.isConnected)return;
    const form=element('form',undefined,'v3-form');
    form.append(element('p','Current membership · '+(tier?vipLabel(tier)+' VIP':'Standard')));
    const choice=element('select');
    for(const key of ['silver','gold','diamond'])choice.append(new Option(vipLabel(key),key));
    if(tier)choice.value=tier;
    v3Field(form,'VIP tier',choice);
    const duration=vipGrantDuration(form);
    const save=async payload=>{
      await request('/api/vip',{...payload,userId:target.id});
      if(panel.isConnected)await showProfileVip(panel,target);
      note('Membership updated for '+target.name+'.');
    };
    v3Submit(form,'Save VIP',()=>save({action:'grant',tier:choice.value,...duration()}));
    panel.replaceChildren(form);
    if(tier)panel.append(v3Button('Remove VIP',async()=>{
      if(window.confirm('Remove VIP from '+target.name+' immediately?'))await save({action:'revoke'});
    }));
  }catch(error){panel.replaceChildren(element('p',error.message,'muted'));}
}
function profileMenu(target){
  const detail=$('admin-detail');
  const menu=$('profile-menu');
  $('profile-vip-controls')?.remove();
  const vipPanel=element('section');
  vipPanel.id='profile-vip-controls';
  vipPanel.hidden=true;
  menu.after(vipPanel);
  $('admin-number-setting')?.remove();
  const visibility=element('label',undefined,'reward-toggle');
  visibility.id='admin-number-setting';
  const check=element('input');check.type='checkbox';check.checked=!!target.showAdminNumber;
  visibility.append(check,element('span','Show number in .admin'));
  const canSet=current?.user?.isOwner&&(target.staff||target.founder)&&!target.banned&&!target.closed_at;
  visibility.hidden=!canSet;
  menu.after(visibility);
  check.addEventListener('change',async()=>{
    const visible=check.checked;
    check.disabled=true;
    try{
      await request('/api/owner/admin-number',{userId:target.id,visible});
      target.showAdminNumber=visible;note('Staff number visibility saved.');
    }catch(error){check.checked=!visible;note(error.message,true);}
    finally{check.disabled=false;}
  });
  const select=$('action');
  const coins=value=>['grant','remove'].includes(value);
  const options=Array.from(select.options);
  const sections=[
    ['coins','Coins',!$('owner-action').hidden&&options.some(o=>coins(o.value))],
    ['account','Account',!$('owner-action').hidden&&options.some(o=>!coins(o.value))],
    ['vip','Manage VIP',can('vip.grant')&&!target.closed_at&&!target.banned],
    ['role','Role',!$('appoint-area').hidden],
    ['bots','Bots',!$('staff-bots').hidden],
    ['history','History',!$('staff-coin-history').hidden||!$('founder-account-audit').hidden]
  ].filter(item=>item[2]);
  const activate=key=>{
    detail.dataset.section=key;
    vipPanel.hidden=key!=='vip';
    if(key==='vip')showProfileVip(vipPanel,target);
    for(const button of menu.children)button.setAttribute('aria-pressed',String(button.value===key));
    if(key==='coins'||key==='account'){
      for(const option of options)option.hidden=coins(option.value)!==(key==='coins');
      if(select.selectedOptions[0]?.hidden)select.value=options.find(o=>!o.hidden).value;
      $('amount-field').hidden=!coins(select.value);
    }
  };
  const prior=detail.dataset.account===target.id?detail.dataset.section:null;
  detail.dataset.account=target.id;
  menu.replaceChildren();
  for(const [key,label] of sections){
    const button=element('button',label,'profile-option');
    button.type='button';button.value=key;
    button.addEventListener('click',()=>activate(key));
    menu.append(button);
  }
  activate(sections.some(([key])=>key===prior)?prior:sections[0]?.[0]||'');
}
function cc4Allowed(key,user){
  const permissions=new Set(user?.staff?.permissions||[]);
  if(user?.isOwner)return true;
  if(!user||!permissions.size)return false;
  const any=(...values)=>values.some(v=>permissions.has(v));
  switch(key){
    case 'overview':return true;
    case 'users':return any('users.view','coins.view','deployments.view','users.moderate','coins.adjust');
    case 'bots':return any('diagnostics.view','deployments.view','deployments.manage');
    case 'finance':return false;
    case 'vip':return any('vip.view','vip.plans','vip.grant');
    case 'releases':return false;
    case 'recruitment':return any('recruitment.review');
    case 'support':return any('tickets.view');
    case 'chat':return any('users.moderate');
    case 'staff':return any('staff.manage.lower');
    case 'roles':return false;
    case 'marketing':return any('promos.view','referrals.view','announcements.publish');
    case 'recovery':return any('passwords.review');
    case 'maintenance':return !!user?.isOwner;
    case 'audit':return any('staff.manage.lower');
    default:return false;
  }
}
function cc4Access(user){
  cc4Build();
  for(const [key] of cc4Pages)$('cc4-tab-'+key).hidden=!cc4Allowed(key,user);
  if(!cc4Allowed(cc4Page,user))cc4Page='overview';
  cc4Show(cc4Page,false);
}
function cc4Show(page,fetchData=true){
  const user=current?.user;
  if(user&&!cc4Allowed(page,user))return;
  cc4Page=page;
  const meta=cc4Pages.find(p=>p[0]===page);
  if(!meta)return;
  const staffPanel=$('founder-staff-panel');
  if(staffPanel&&(page==='staff'||page==='roles')){
    const destination=$('cc4-pane-'+page);
    if(staffPanel.parentElement!==destination)destination.append(staffPanel);
    staffPanel.classList.toggle('cc4-role-mode',page==='roles');
    if(!staffPanel.hidden&&!staffPanel.open)staffPanel.open=true;
  }
  for(const [key] of cc4Pages){
    $('cc4-pane-'+key).hidden=key!==page;
    $('cc4-tab-'+key).setAttribute('aria-current',key===page?'page':'false');
  }
  $('cc4-section-title').textContent=meta[3];
  $('cc4-section-subtitle').textContent=meta[4];
  if(fetchData&&page==='recruitment')window.recStaff?.().catch(e=>note(e.message,true));
  if(fetchData&&page==='chat'&&typeof v5LoadModeration==='function')v5LoadModeration().catch(e=>note(e.message,true));
  if(fetchData&&page==='releases'&&typeof v5LoadReleases==='function')v5LoadReleases().catch(e=>note(e.message,true));
  if(fetchData&&page==='overview')cc4LoadOverview().catch(e=>note(e.message,true));
  if(fetchData&&page==='maintenance')cc4LoadMaintenance().catch(e=>note(e.message,true));
  if(fetchData&&(page==='users'||(page==='marketing'&&current?.user?.isOwner))&&canAccounts())ownerList().catch(e=>note(e.message,true));
  if(fetchData&&(page==='staff'||page==='roles')&&!staffPanel?.hidden)loadStaff().catch(e=>note(e.message,true));
}
async function cc4LoadMaintenance(){
  if(!current?.user?.isOwner)return;
  const pane=$('cc4-pane-maintenance');
  pane.replaceChildren(element('p','Loading bot availability…','muted'));
  const result=await request('/api/owner/maintenance');
  if(!pane.isConnected||cc4Page!=='maintenance')return;
  pane.replaceChildren();
  const intro=element('p','Choose independently whether each bot can accept new deployments. Existing connected bots continue running, and existing owners can still reconnect their own deployment.','cc4-subtitle');
  pane.append(intro);
  for(const [key,title] of [['raymon','RAYMON BOT'],['raymon_v2','RAYMON V2']]){
    const state=result.bots[key]||{enabled:false,message:''};
    const card=element('article',undefined,'panel cc4-maintenance-card');
    const head=element('div',undefined,'cc4-maintenance-head');
    const copy=element('div');
    copy.append(element('h3',title),element('p',key==='raymon_v2'?'Second-generation bot deployments':'Original bot deployments','muted'));
    const toggleLabel=element('label',undefined,'cc4-maintenance-toggle');
    const toggle=element('input');toggle.type='checkbox';toggle.checked=state.enabled;
    const toggleText=element('span',state.enabled?'Maintenance ON':'Available');
    toggle.addEventListener('change',()=>{toggleText.textContent=toggle.checked?'Maintenance ON':'Available';});
    toggleLabel.append(toggle,toggleText);
    head.append(copy,toggleLabel);
    const nameLabel=element('label','Listing name');
    const nameInput=element('input');nameInput.type='text';nameInput.maxLength=40;nameInput.value=state.displayName||title;
    nameLabel.append(nameInput);
    const descriptionLabel=element('label','Short listing description');
    const description=element('textarea');description.rows=2;description.maxLength=140;
    description.value=state.description||'';description.placeholder='Briefly describe this bot for users.';
    descriptionLabel.append(description);
    const logoLabel=element('label','Bot logo · shown only on the Deploy Bot listing card');
    const logoInput=element('input');logoInput.type='file';logoInput.accept='image/png,image/jpeg,image/webp';
    logoLabel.append(logoInput);
    const logoHint=element('p',state.logoData?'A listing logo is currently uploaded.':'No custom listing logo uploaded.','small');
    const removeLabel=element('label',undefined,'cc4-maintenance-toggle');
    const removeLogo=element('input');removeLogo.type='checkbox';
    removeLabel.append(removeLogo,element('span','Remove current listing logo'));
    const noticeLabel=element('label','Notice shown to users when deployment is unavailable');
    const message=element('textarea');message.rows=3;message.maxLength=300;
    message.placeholder='This bot is temporarily unavailable while we perform maintenance. Please try again later.';
    message.value=state.message||'';
    noticeLabel.append(message);
    const save=element('button','Save '+title+' settings','button primary');
    save.type='button';
    save.addEventListener('click',()=>action(save,async()=>{
      const payload={botType:key,enabled:toggle.checked,message:message.value.trim(),
        name:nameInput.value.trim(),description:description.value.trim(),removeLogo:removeLogo.checked};
      const file=logoInput.files?.[0];
      if(file){
        if(file.size>2*1024*1024)throw new Error('Choose a logo under 2 MB.');
        payload.logoUpload=await new Promise((resolve,reject)=>{
          const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('Could not read that logo.'));
          reader.readAsDataURL(file);
        });
      }
      const bots=(await request('/api/owner/maintenance',payload)).bots;
      toggle.checked=!!bots[key]?.enabled;
      toggleText.textContent=toggle.checked?'Maintenance ON':'Available';
      logoHint.textContent=bots[key]?.logoData?'A listing logo is currently uploaded.':'No custom listing logo uploaded.';
      removeLogo.checked=false;logoInput.value='';
      note(title+' listing and availability settings saved.');
      window.renderBotCatalogue?.(current?.catalogue||[]);
    }));
    card.append(head,nameLabel,descriptionLabel,logoLabel,logoHint,removeLabel,noticeLabel,save);
    pane.append(card);
  }
}
async function cc4LoadOverview(){
  if(!current?.user)return;
  const seq=++cc4Seq,metrics=await request('/api/v3/overview');
  if(seq!==cc4Seq||!current?.user)return;
  const host=$('cc4-metrics');
  host.replaceChildren();
  const cards=[
    ['users','Registered Users','users'],
    ['bots','Total Deployed Bots','bot'],
    ['online','Online Bots','radio'],
    ['revenue','Approved Revenue','wallet'],
    ['tickets','Open Support Tickets','headset'],
    ['vip','Active VIP Members','crown'],
    ['staff','Administrators','shield-check'],
    ['coins','Purchased Coins','coins']
  ];
  for(const [key,title,icon] of cards){
    const value=key==='bots'?metrics.bots?.total:key==='online'?metrics.bots?.online:
      key==='revenue'?metrics.revenue:key==='coins'?metrics.coins:metrics[key];
    if(value===undefined)continue;
    const card=element('article',undefined,'cc4-metric');
    const heading=element('p',title,'cc4-metric-label');
    const number=element('strong',(key==='revenue'?'₦':'')+numberFormat.format(value));
    const footer=element('small',key==='revenue'?'Approved payments only':key==='online'?'Recently connected':'Live platform records');
    const mark=element('span',undefined,'cc4-metric-icon');
    mark.textContent=({users:'♙',bot:'◈',radio:'◉',wallet:'▣',headset:'☏',crown:'♛','shield-check':'♜',coins:'◆'})[icon];
    card.append(mark,heading,number,footer);host.append(card);
  }
  const bottom=$('cc4-pane-overview').querySelector('.cc4-information');
  if(bottom)bottom.textContent=metrics.workerAvailable===undefined?
    'Your overview shows only metrics permitted for your role.':
    metrics.workerAvailable?'● Pairing worker connected.':'● Pairing worker is currently not reporting a recent heartbeat.';
}
document.getElementById('view-owner')?.addEventListener('click',()=>{
  cc4Page='overview';
  if(current?.user)cc4Show('overview');
});
cc4Build();
