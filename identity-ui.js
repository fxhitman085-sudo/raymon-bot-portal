'use strict';
(()=>{
  const $=id=>document.getElementById(id);
  const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
  const api=async(path,data)=>{
    const r=await fetch(path,{method:data?'POST':'GET',headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined,cache:'no-store'});
    const v=await r.json();if(!r.ok)throw new Error(v.error||'Request failed');return v;
  };
  const categories=[['effects','Profile Effects'],['themes','Profile Themes'],['names','Name Templates'],['avatars','Avatar Themes']];
  const badgeLabel=key=>{
    const coin={'coin_3000':'Coin Collector I','coin_10000':'Coin Collector II','coin_50000':'Coin Collector III','coin_100000':'Coin Legend'};
    if(coin[key])return coin[key];
    const m=key.match(/^vip_(silver|gold|diamond)_(\d+)m$/);
    return m?m[1].toUpperCase()+' VIP · '+(m[2]==='12'?'1 Year':m[2]+' Months'):key;
  };
  async function initEditor(){
    const panel=$('identity-studio-panel');if(!panel)return;
    const status=el('p','Loading Identity Studio…','muted'),grid=el('div',undefined,'identity-grid'),actions=el('div',undefined,'actions'),saved=el('div',undefined,'identity-saved'),badgeList=el('div',undefined,'identity-badges');
    const profileForm=el('form',undefined,'identity-profile-form'),bioLabel=el('label','About Me / Bio'),bio=el('textarea'),bannerLabel=el('label','Profile banner (JPG, PNG, WebP or GIF · up to 2 MB)'),banner=el('input'),saveProfile=el('button','Save Profile Details','button primary');
    bio.maxLength=500;bio.rows=3;bio.placeholder='Tell the community a little about yourself';banner.type='file';banner.accept='image/jpeg,image/png,image/webp,image/gif';saveProfile.type='submit';
    profileForm.append(bioLabel,bio,bannerLabel,banner,saveProfile);
    panel.append(status,profileForm);
    profileForm.addEventListener('submit',async event=>{
      event.preventDefault();try{
        const data={bio:bio.value};
        if(banner.files[0]){const file=banner.files[0];if(file.size>2*1024*1024)throw new Error('Banner must be 2 MB or smaller.');
          data.banner=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('Could not read banner.'));reader.readAsDataURL(file);});}
        await api('/api/identity/profile',data);status.textContent='Profile details saved. Your banner is now public.';
      }catch(e){status.textContent=e.message;}
    });
    let data;
    try{data=await api('/api/identity/catalogue');}catch(e){status.textContent=e.message;return;}
    const profileData=await api('/api/identity/profile');bio.value=profileData.profile.bio||'';
    const me=await api('/api/me');if(me.user?.username){const share=el('a','View / share my public profile','button subtle');share.href='/u/'+encodeURIComponent(me.user.username);share.target='_blank';share.rel='noopener';panel.append(share);}
    status.textContent='Choose a design in each category. Your selections combine into one profile appearance.';
    for(const [category,label] of categories){
      const wrap=el('section',undefined,'identity-category'),head=el('h3',label),select=el('select');
      select.dataset.category=category;
      const blank=el('option','Choose '+label);blank.value='';select.append(blank);
      for(const d of data.catalogue.filter(x=>x.category===category)){
        const o=el('option',d.name+(d.unlocked?'':' · '+d.accessTiers.map(t=>t.toUpperCase()).join('/')));
        o.value=d.id;o.disabled=!d.unlocked;select.append(o);
      }
      select.value=data.selection[category]||'';
      select.addEventListener('change',async()=>{
        if(!select.value)return;
        try{await api('/api/identity/design',{category,designId:select.value});status.textContent=label+' updated.';}
        catch(e){status.textContent=e.message;select.value=data.selection[category]||'';}
      });
      wrap.append(head,select);grid.append(wrap);
    }
    const random=el('button','Randomise Appearance','button subtle'),applyRandom=el('button','Apply Random Appearance','button primary'),save=el('button','Save Appearance','button primary');
    random.type=applyRandom.type=save.type='button';applyRandom.hidden=true;
    random.addEventListener('click',async()=>{
      const unlocked=data.catalogue.filter(x=>x.unlocked),picked={};
      for(const [category] of categories){const choices=unlocked.filter(x=>x.category===category);if(choices.length)picked[category]=choices[Math.floor(Math.random()*choices.length)].id;}
      for(const s of grid.querySelectorAll('select'))s.value=picked[s.dataset.category]||'';
      applyRandom.dataset.selection=JSON.stringify(picked);applyRandom.hidden=false;status.textContent='Random appearance preview ready. Apply it when you are happy with the combination.';
    });
    applyRandom.addEventListener('click',async()=>{try{const picked=JSON.parse(applyRandom.dataset.selection||'{}');for(const [category,designId] of Object.entries(picked))await api('/api/identity/design',{category,designId});applyRandom.hidden=true;status.textContent='Random appearance applied.';}catch(e){status.textContent=e.message;}});
    save.addEventListener('click',async()=>{
      const name=prompt('Name this appearance');if(!name)return;
      try{await api('/api/identity/appearance',{name});await refreshSaved();status.textContent='Appearance saved.';}
      catch(e){status.textContent=e.message;}
    });
    actions.append(random,applyRandom,save);
    const savedHeading=el('h3','Saved appearances');saved.append(savedHeading);
    const refreshSaved=async()=>{
      saved.replaceChildren(savedHeading);
      const result=await api('/api/identity/appearances');
      if(!result.appearances.length)saved.append(el('p','No saved appearances yet.','muted'));
      for(const item of result.appearances){
        const row=el('div',undefined,'identity-saved-row'),name=el('strong',item.name),apply=el('button','Apply','button subtle'),remove=el('button','Delete','button subtle');
        apply.type=remove.type='button';
        apply.addEventListener('click',async()=>{try{await api('/api/identity/appearance/apply',{id:item.id});status.textContent='Appearance applied. Reload Identity Studio to refresh its preview.';}catch(e){status.textContent=e.message;}});
        remove.addEventListener('click',async()=>{try{await api('/api/identity/appearance/delete',{id:item.id});await refreshSaved();}catch(e){status.textContent=e.message;}});
        row.append(name,apply,remove);saved.append(row);
      }
    };
    await refreshSaved();
    const badgesHeading=el('h3','Your achievements'),note=el('p','Select which earned achievements appear on your public profile.','muted');
    badgeList.append(badgesHeading,note);
    try{
      const result=await api('/api/identity/badges');
      const selected=new Set(result.showcase||result.badges.map(x=>x.badge_key));
      for(const badge of result.badges){
        const label=el('label',undefined,'identity-badge-option'),input=el('input');input.type='checkbox';input.value=badge.badge_key;input.checked=selected.has(badge.badge_key);label.append(input,el('span',badgeLabel(badge.badge_key)));badgeList.append(label);
      }
      const showcase=el('button','Save badge showcase','button subtle');showcase.type='button';
      showcase.addEventListener('click',async()=>{try{await api('/api/identity/showcase',{badges:[...badgeList.querySelectorAll('input:checked')].map(x=>x.value)});status.textContent='Badge showcase saved.';}catch(e){status.textContent=e.message;}});
      badgeList.append(showcase);
    }catch(e){badgeList.append(el('p',e.message,'muted'));}
    panel.append(grid,actions,saved,badgeList);
  }
  async function initPublicProfile(){
    const username=decodeURIComponent(location.pathname.slice(3).split('/')[0]||'');
    if(!username)return;
    document.body.replaceChildren();
    const main=el('main',undefined,'identity-public-page'),loading=el('p','Loading profile…','muted');main.append(loading);document.body.append(main);
    try{
      const {profile:p}=await api('/api/public-profile?username='+encodeURIComponent(username));
      main.replaceChildren();
      const banner=el('div',undefined,'identity-public-banner');
      if(p.banner)banner.style.backgroundImage='url('+p.banner+')';
      const head=el('header',undefined,'identity-public-head'),avatar=el('div',undefined,'identity-public-avatar');
      avatar.textContent=(p.displayName||p.username||'R').trim().split(/\s+/).slice(0,2).map(x=>x[0]||'').join('').toUpperCase();
      if(p.avatarVersion){const img=el('img');img.src='/api/public-avatar?username='+encodeURIComponent(p.username)+'&v='+encodeURIComponent(p.avatarVersion);img.alt='';avatar.replaceChildren(img);}
      const names=el('div',undefined,'identity-public-names');names.append(el('h1',p.displayName),el('p','@'+p.username));
      if(p.vip)names.append(el('span',p.vip.tier.toUpperCase()+' VIP','identity-vip-pill'));
      head.append(avatar,names);
      const bio=el('section',undefined,'identity-public-section');bio.append(el('h2','About Me'),el('p',p.bio||'No bio added yet.'));
      const designs=el('section',undefined,'identity-public-section');designs.append(el('h2','Profile Appearance'));
      designs.append(el('p',Object.entries(p.designs||{}).map(([k,v])=>categories.find(x=>x[0]===k)?.[1]+': '+(v.name||v)).join(' · ')||'Standard RAYMON profile'));
      main.dataset.themeId=p.designs?.themes?.id||'';main.dataset.effectId=p.designs?.effects?.id||'';head.dataset.nameStyle=p.designs?.names?.id||'';avatar.dataset.avatarTheme=p.designs?.avatars?.id||'';
      const badges=el('section',undefined,'identity-public-section');badges.append(el('h2','Achievements'));
      for(const b of p.badges||[])badges.append(el('span',badgeLabel(b.badge_key),'identity-public-badge'));
      const meta=el('section',undefined,'identity-public-meta');meta.append(el('span','Joined '+new Date(p.joinedAt).toLocaleDateString()),el('span',p.vip?'VIP active':'Standard member'));
      if(p.vipDuration!==null&&p.vipDuration!==undefined){const days=Math.floor(p.vipDuration/86400000);meta.append(el('span',p.vip.tier.toUpperCase()+' membership · '+days+' days'));}
      if(p.profileViews!==null)meta.append(el('span',p.profileViews+' profile views'));
      const back=el('a','← RAYMON Portal','identity-public-back');back.href='/';
      main.append(back,banner,head,bio,designs,badges,meta);
    }catch(e){loading.textContent=e.message;}
  }
  async function initFounder(){
    const panel=$('founder-identity-panel');if(!panel||panel.dataset.loaded)return;
    panel.dataset.loaded='1';
    const status=$('identity-founder-status');
    try{
      const settings=await api('/api/founder/identity-settings');panel.hidden=false;
      $('identity-views-enabled').checked=settings.viewsEnabled;
      for(const tier of ['silver','gold','diamond'])$('identity-limit-'+tier).value=settings.tierLimits[tier]??0;
      const designs=settings.catalogue||[];
      const fillDesigns=()=>{
        const select=$('identity-design-id'),category=$('identity-design-category').value,current=select.value;
        select.replaceChildren();
        for(const d of designs.filter(x=>x.category===category)){const option=el('option',d.name);option.value=d.id;select.append(option);}
        if([...select.options].some(x=>x.value===current))select.value=current;
        loadAccess();
      };
      const loadAccess=()=>{
        const d=settings.designAccess.find(x=>x.design_id===$('identity-design-id').value);
        const access=d?.access_tiers||[];
        for(const tier of ['silver','gold','diamond'])$('identity-access-'+tier).checked=access.includes(tier);
        $('identity-design-enabled').checked=d?!!d.enabled:true;
      };
      $('identity-design-category').addEventListener('change',fillDesigns);
      $('identity-design-id').addEventListener('change',loadAccess);
      fillDesigns();
      $('identity-founder-settings').addEventListener('submit',async event=>{
        event.preventDefault();
        try{const result=await api('/api/founder/identity-settings',{viewsEnabled:$('identity-views-enabled').checked,tierLimits:{silver:Number($('identity-limit-silver').value),gold:Number($('identity-limit-gold').value),diamond:Number($('identity-limit-diamond').value)}});
          status.textContent='Identity settings saved.';Object.assign(settings.tierLimits,result.tierLimits);
        }catch(e){status.textContent=e.message;}
      });
      $('identity-design-access').addEventListener('submit',async event=>{
        event.preventDefault();
        try{const id=$('identity-design-id').value,tiers=['silver','gold','diamond'].filter(t=>$('identity-access-'+t).checked),enabled=$('identity-design-enabled').checked;
          await api('/api/founder/identity-settings',{designAccess:[{id,tiers,enabled}]});
          const old=settings.designAccess.find(x=>x.design_id===id);if(old){old.access_tiers=tiers;old.enabled=Number(enabled);}status.textContent='Design access updated.';
        }catch(e){status.textContent=e.message;}
      });
      const badgeSelect=$('identity-award-badge');
      const labels=[['coin_3000','Coin Collector I'],['coin_10000','Coin Collector II'],['coin_50000','Coin Collector III'],['coin_100000','Coin Legend']];
      for(const tier of ['silver','gold','diamond'])for(const months of [1,3,5,12])labels.push(['vip_'+tier+'_'+months+'m',tier.toUpperCase()+' VIP · '+(months===12?'1 Year':months+' Months')]);
      for(const [key,label] of labels){const o=el('option',label);o.value=key;badgeSelect.append(o);}
      $('identity-founder-award').addEventListener('submit',async event=>{
        event.preventDefault();
        try{const result=await api('/api/founder/identity-award',{userId:$('identity-award-user').value.trim(),badgeKey:badgeSelect.value,action:$('identity-award-action').value});
          status.textContent='Achievement action saved. Current active achievements: '+result.badges.length+'.';
        }catch(e){status.textContent=e.message;}
      });
    }catch(e){panel.hidden=true;panel.dataset.loaded='';}
  }
  document.addEventListener('DOMContentLoaded',()=>{
    if(location.pathname.startsWith('/u/'))initPublicProfile();
    else initEditor();
    $('view-owner')?.addEventListener('click',()=>setTimeout(initFounder,0));
    $('member-search-form')?.addEventListener('submit',async event=>{event.preventDefault();const results=$('member-search-results');results.replaceChildren();try{const data=await api('/api/public-members?q='+encodeURIComponent($('member-search-input').value));if(!data.members.length){results.append(el('p','No matching members found.','muted'));return;}for(const m of data.members){const a=el('a',m.displayName+' · @'+m.username+(m.vip?' · '+m.vip.toUpperCase()+' VIP':''),'event');a.href='/u/'+encodeURIComponent(m.username);a.target='_blank';a.rel='noopener';results.append(a);}}catch(e){results.append(el('p',e.message,'muted'));}});
    $('identity-moderation-form')?.addEventListener('submit',async event=>{event.preventDefault();const id=$('identity-moderation-user').value,field=$('identity-moderation-field').value;if(!id)return; if(!confirm('Remove this member’s '+field+'?'))return;try{await api('/api/admin/profile-moderation',{userId:id,field});alert('Profile content removed.');}catch(e){alert(e.message);}});
  });
})();
