'use strict';
(()=>{
  const $=id=>document.getElementById(id);
  const request=async(path,data)=>{
    const options=data===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)};
    const response=await fetch(path,{...options,signal:AbortSignal.timeout(20000)});
    const value=await response.json();
    if(!response.ok)throw new Error(value.error||'Request failed.');
    return value;
  };
  let conversationId=null,selectedBot='',home=null,sending=false;
  const node=(tag,text,className)=>{
    const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(className)el.className=className;return el;
  };
  const cleanAssistantText=value=>String(value||'')
    .replace(/^\s{0,3}#{1,6}\s*/gm,'')
    .replace(/\*\*(.*?)\*\*/g,'$1')
    .replace(/__(.*?)__/g,'$1')
    .replace(/\*(.*?)\*/g,'$1')
    .replace(/~~(.*?)~~/g,'$1')
    .replace(/`{1,3}/g,'')
    .replace(/^\s*[-*•]\s+/gm,'')
    .replace(/^\s*[-_]{3,}\s*$/gm,'')
    .replace(/[ \t]+$/gm,'')
    .replace(/\n{3,}/g,'\n\n')
    .trim();
  const dateLabel=value=>{
    if(!value)return '';
    const date=new Date(value);return Number.isNaN(date.getTime())?'':date.toLocaleDateString();
  };
  function scrollMessages(){const host=$('ai-support-messages');host.scrollTop=host.scrollHeight;}
  function addMessage(role,content,created){
    if(role==='assistant')content=cleanAssistantText(content);
    const item=node('article',undefined,'ai-chat-message '+(role==='user'?'is-user':'is-assistant'));
    const label=node('span',role==='user'?'YOU':'RAYMON AI SUPPORT','ai-chat-role');
    const bubble=node('div',undefined,'ai-chat-bubble');
    bubble.append(node('p',content));
    if(created)bubble.append(node('time',dateLabel(created)));
    item.append(label,bubble);$('ai-support-messages').append(item);scrollMessages();return item;
  }
  function typing(){
    const item=node('article',undefined,'ai-chat-message is-assistant ai-chat-typing');
    item.append(node('span','RAYMON AI SUPPORT','ai-chat-role'));
    const bubble=node('div',undefined,'ai-chat-bubble');
    bubble.append(node('span','Thinking','ai-chat-thinking'),node('span','•••','ai-chat-dots'));
    item.append(bubble);$('ai-support-messages').append(item);scrollMessages();return item;
  }
  function renderUsage(usage){
    $('ai-support-usage').textContent='Repairs: '+usage.used+' / '+usage.limit+' used · '+usage.remaining+' remaining. Chats are unlimited.';
    $('ai-support-repair').hidden=!selectedBot||!usage.enabled||usage.remaining<1;
  }
  function renderAccount(account){
    const host=$('ai-support-account');host.replaceChildren();
    if(!account)return;
    const vip=account.account?.vip||{},portal=account.portal||{};
    const card=node('div',undefined,'ai-account-card');
    card.append(node('strong',(account.account?.name||'Your account')+' · '+(vip.tier||'normal').toUpperCase()));
    card.append(node('span',(account.account?.coins??'—')+' coins'));
    card.append(node('span','Bots: '+(account.account?.capacity?.used??0)+' / '+(account.account?.capacity?.limit??'—')));
    if(vip.expires)card.append(node('span','VIP expires '+dateLabel(vip.expires)));
    if(portal.workerAvailable===false)card.append(node('small','Portal worker status is currently unavailable.'));
    host.append(card);
  }
  function renderHistory(conversations){
    const host=$('ai-support-history');host.replaceChildren();
    if(!conversations?.length){host.append(node('p','No conversations yet.','ai-history-empty'));return;}
    for(const conversation of conversations){
      const button=node('button',undefined,'ai-history-item'+(conversation.id===conversationId?' active':''));
      button.type='button';button.append(node('strong',conversation.status==='escalated'?'Sent to admin':'Support conversation'));
      button.append(node('small',dateLabel(conversation.updated||conversation.created)));
      button.addEventListener('click',()=>openConversation(conversation.id));host.append(button);
    }
  }
  function welcome(){
    const host=$('ai-support-messages');host.replaceChildren();
    addMessage('assistant','Hello! I’m RAYMON AI SUPPORT. I can check your account information, explain portal features and guide you through bot or billing issues. What do you need help with?');
  }
  async function loadHome(){
    home=await request('/api/ai-support/home');
    const select=$('ai-support-bot'),prior=select.value;
    select.replaceChildren(new Option('General portal support',''));
    for(const bot of home.bots)select.append(new Option((bot.phone||'WhatsApp bot')+' · '+bot.state,bot.id));
    select.value=home.bots.some(bot=>bot.id===prior)?prior:'';
    selectedBot=select.value;renderUsage(home.usage);renderAccount(home.account);renderHistory(home.conversations);
    if(!home.configured){
      $('support-message').textContent='AI is awaiting Groq configuration. You can still contact the admin support team.';
      $('ai-support-form').hidden=true;$('ai-support-escalate').hidden=true;
      $('support-inbox-button').hidden=false;$('support-inbox-button').textContent='Open a support ticket';
    }else{
      $('support-message').textContent='Ask about your account, coins, VIP, deployment or any portal feature.';
      $('ai-support-form').hidden=false;$('support-inbox-button').hidden=true;
    }
    if(!conversationId)welcome();
  }
  async function openConversation(id){
    try{
      const selected=home?.conversations?.find(item=>item.id===id);
      if(selected){
        selectedBot=selected.bot_id||'';
        $('ai-support-bot').value=selectedBot;
        renderUsage(home.usage);
      }
      const result=await request('/api/ai-support/conversation?id='+encodeURIComponent(id));
      conversationId=id;$('ai-support-messages').replaceChildren();
      for(const message of result.messages)addMessage(message.role,message.content,message.created);
      renderHistory(home?.conversations||[]);
      $('ai-support-escalate').hidden=false;
    }catch(error){if(typeof note==='function')note(error.message,true);}
  }
  function newConversation(){
    conversationId=null;$('ai-support-escalate').hidden=true;
    renderHistory(home?.conversations||[]);welcome();
  }
  async function streamMessage(text,onDelta){
    const response=await fetch('/api/ai-support/stream',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({text,conversationId,botId:selectedBot||null}),
      signal:AbortSignal.timeout(30000)
    });
    if(!response.ok){
      let value={};try{value=await response.json();}catch{}
      throw new Error(value.error||'Request failed.');
    }
    if(!response.body)throw new Error('Streaming is unavailable in this browser.');
    const reader=response.body.getReader(),decoder=new TextDecoder();
    let buffer='',result=null,streamError=null;
    const consume=line=>{
      const trimmed=line.trim();if(!trimmed.startsWith('data:'))return;
      let event;try{event=JSON.parse(trimmed.slice(5).trim());}catch{return;}
      if(typeof event.delta==='string')onDelta(event.delta);
      if(event.done)result=event;
      if(event.error)streamError=event.error;
    };
    while(true){
      const part=await reader.read();
      buffer+=decoder.decode(part.value||new Uint8Array(),{stream:!part.done});
      const lines=buffer.split(/\r?\n/);buffer=lines.pop()||'';
      for(const line of lines)consume(line);
      if(part.done)break;
    }
    if(buffer.trim())consume(buffer);
    if(streamError)throw new Error(streamError);
    if(!result)throw new Error('The support stream ended before the reply was complete.');
    return result;
  }
  async function sendMessage(text){
    if(sending)return;sending=true;
    const input=$('ai-support-input'),button=$('ai-support-form').querySelector('button[type="submit"]');
    addMessage('user',text);
    const indicator=typing();let assistantItem=null,answerNode=null;button.disabled=true;
    try{
      const result=await streamMessage(text,delta=>{
        if(!assistantItem){indicator.remove();assistantItem=addMessage('assistant','');answerNode=assistantItem.querySelector('p');}
        answerNode.textContent+=delta;scrollMessages();
      });
      conversationId=result.conversationId;
      if(!assistantItem){indicator.remove();assistantItem=addMessage('assistant','The assistant returned an empty reply.');}
      renderUsage(result.usage);$('ai-support-escalate').hidden=false;input.value='';
      home=await request('/api/ai-support/home');renderHistory(home.conversations);
    }catch(error){
      indicator.remove();
      if(assistantItem)answerNode.textContent+='\n\nResponse interrupted: '+error.message;
      else addMessage('assistant','I could not complete that reply: '+error.message+' Your message may have been saved. Please check conversation history or send this conversation to an administrator.');
      try{home=await request('/api/ai-support/home');renderHistory(home.conversations);}catch{}
      if(typeof note==='function')note(error.message,true);
    }finally{sending=false;button.disabled=false;input.focus();}
  }
  $('ai-support-launch').addEventListener('click',async()=>{
    try{
      if(!(typeof current!=='undefined'&&current?.user))throw new Error('Sign in to use RAYMON AI SUPPORT.');
      conversationId=null;$('ai-support-messages').replaceChildren();
      await loadHome();$('support-dialog').showModal();
    }catch(error){if(typeof note==='function')note(error.message,true);}
  });
  const supportDialog=$('support-dialog');
  const sidebarToggle=$('ai-support-sidebar-toggle');
  const sidebarBackdrop=$('ai-support-sidebar-backdrop');
  function closeSidebar(){
    supportDialog.classList.remove('ai-sidebar-open');
    sidebarToggle.setAttribute('aria-expanded','false');
    sidebarToggle.setAttribute('aria-label','Open conversation menu');
  }
  function toggleSidebar(){
    const opening=!supportDialog.classList.contains('ai-sidebar-open');
    supportDialog.classList.toggle('ai-sidebar-open',opening);
    sidebarToggle.setAttribute('aria-expanded',String(opening));
    sidebarToggle.setAttribute('aria-label',opening?'Close conversation menu':'Open conversation menu');
  }
  sidebarToggle.addEventListener('click',toggleSidebar);
  sidebarBackdrop.addEventListener('click',closeSidebar);
  $('ai-support-history').addEventListener('click',event=>{
    if(event.target.closest('.ai-history-item'))closeSidebar();
  });
  $('ai-support-new').addEventListener('click',()=>{newConversation();closeSidebar();});
  supportDialog.addEventListener('close',closeSidebar);
  supportDialog.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&supportDialog.classList.contains('ai-sidebar-open')){
      event.stopPropagation();closeSidebar();
    }
  });
  $('ai-support-bot').addEventListener('change',event=>{
    selectedBot=event.target.value;renderUsage(home.usage);newConversation();
  });
  $('ai-support-form').addEventListener('submit',event=>{
    event.preventDefault();const text=$('ai-support-input').value.trim();if(text)sendMessage(text);
  });
  $('ai-support-input').addEventListener('keydown',event=>{
    if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();$('ai-support-form').requestSubmit();}
  });
  $('ai-support-repair').addEventListener('click',async event=>{
    const button=event.currentTarget;button.disabled=true;
    try{
      const result=await request('/api/ai-support/repair',{botId:selectedBot});
      addMessage('assistant',result.message);renderUsage(result.usage);
      if(result.pending){
        const bot=selectedBot;
        const poll=async()=>{
          await new Promise(resolve=>setTimeout(resolve,5000));
          try{
            const status=await request('/api/ai-support/repair-status?botId='+encodeURIComponent(bot));
            if(status.pending){poll();return;}
            renderUsage(status.usage);
            addMessage('assistant',status.expired?'The reconnect could not be verified in time, so no repair credit was used. You can try again or send this to an admin.':'Your bot is back online. One repair credit has been used.');
          }catch{}
        };poll();
      }
    }catch(error){if(typeof note==='function')note(error.message,true);}
    finally{button.disabled=false;}
  });
  $('ai-support-escalate').addEventListener('click',async event=>{
    const button=event.currentTarget;button.disabled=true;
    try{
      const result=await request('/api/ai-support/escalate',{conversationId});
      addMessage('assistant','I have sent this conversation to the admin support inbox. Case '+(result.caseNumber||'created')+'.');
      $('support-inbox-button').hidden=false;
    }catch(error){if(typeof note==='function')note(error.message,true);}
    finally{button.disabled=false;}
  });
  $('support-inbox-button').addEventListener('click',()=>{
    $('support-dialog').close();document.getElementById('view-tickets')?.click();
  });
  const panel=$('founder-ai-support-panel');
  if(panel)panel.addEventListener('toggle',()=>{if(panel.open)loadFounder().catch(error=>note(error.message,true));});
  async function loadFounder(){
    const data=await request('/api/owner/ai-support');
    $('ai-support-enabled').checked=data.settings.enabled;
    $('ai-support-daily-limit').value=data.settings.dailyLimit;
    const host=$('ai-support-user-usage');host.replaceChildren();
    for(const user of data.users){
      const row=node('article',undefined,'v3-record');
      row.append(node('strong',user.name+' · '+user.email),node('p','Repairs today: '+user.used+' · Extra: '+user.bonus));
      const grant=node('button','Grant extra repairs','button subtle');grant.type='button';
      grant.addEventListener('click',async()=>{
        const amount=Number(prompt('How many extra repairs should be granted?','1'));
        if(!Number.isSafeInteger(amount)||amount<1)return;
        await request('/api/owner/ai-support',{action:'grant',userId:user.id,amount});await loadFounder();
      });
      const reset=node('button','Reset today','button subtle');reset.type='button';
      reset.addEventListener('click',async()=>{await request('/api/owner/ai-support',{action:'reset',userId:user.id});await loadFounder();});
      row.append(grant,reset);host.append(row);
    }
  }
  const adminPanel=$('founder-ai-admin-panel');
  async function loadAdminSecurity(){
    const data=await request('/api/owner/ai-admin');
    $('ai-admin-enabled').checked=data.admin.enabled;
    $('ai-admin-level').value=String(data.admin.level);
    $('ai-security-auto-suspend').checked=data.admin.autoSuspend;
    $('ai-security-suspend-minutes').value=data.admin.suspendMinutes;
    $('ai-admin-permissions').textContent='Effective permissions: '+(data.admin.permissions.length?data.admin.permissions.join(', '):'No permissions are assigned to this level yet.');
    const events=$('ai-security-events');events.replaceChildren();
    for(const item of data.security.events){
      const row=node('article',undefined,'v3-record');
      row.append(node('strong',item.name+' · '+item.email),node('p',item.event_type+' · '+item.detail+' · '+new Date(item.created).toLocaleString()));
      events.append(row);
    }
    if(!data.security.events.length)events.append(node('p','No security signals recorded.','muted'));
    const enforcement=$('ai-security-enforcement');enforcement.replaceChildren();
    for(const item of data.security.enforcement){
      const row=node('article',undefined,'v3-record');
      row.append(node('strong',item.name+' · '+item.email),node('p',item.action+' · '+item.reason+' · '+new Date(item.created).toLocaleString()));
      if(item.action==='temporary_suspend'){
        const restore=node('button','Restore account','button subtle');restore.type='button';
        restore.addEventListener('click',async()=>{await request('/api/owner/ai-admin',{action:'restore',userId:item.user_id});await loadAdminSecurity();});
        row.append(restore);
      }
      enforcement.append(row);
    }
    if(!data.security.enforcement.length)enforcement.append(node('p','No automatic enforcement actions.','muted'));
    const resets=$('ai-account-reset-history');
    if(resets){
      resets.replaceChildren();
      for(const item of data.security.resets||[]){
        const row=node('article',undefined,'v3-record');
        row.append(node('strong',item.name+' · '+item.email),
          node('p','Profile reset · previous username: '+(item.username||'none')+' · theme: '+item.theme+' · '+new Date(item.created).toLocaleString()));
        if(!item.restored){
          const restore=node('button','Restore previous profile','button subtle');restore.type='button';
          restore.addEventListener('click',async()=>{await request('/api/owner/ai-admin',{action:'restore-profile',snapshotId:item.id});await loadAdminSecurity();});
          row.append(restore);
        }else row.append(node('span','Restored','muted'));
        resets.append(row);
      }
      if(!(data.security.resets||[]).length)resets.append(node('p','No account profile resets.','muted'));
    }
  }
  if(adminPanel)adminPanel.addEventListener('toggle',()=>{if(adminPanel.open)loadAdminSecurity().catch(error=>note(error.message,true));});
  $('ai-admin-settings-form')?.addEventListener('submit',async event=>{
    event.preventDefault();const button=event.submitter;button.disabled=true;
    try{
      await request('/api/owner/ai-admin',{enabled:$('ai-admin-enabled').checked,level:Number($('ai-admin-level').value),
        autoSuspend:$('ai-security-auto-suspend').checked,suspendMinutes:Number($('ai-security-suspend-minutes').value)});
      await loadAdminSecurity();note('AI Admin settings saved.');
    }catch(error){note(error.message,true);}finally{button.disabled=false;}
  });
  $('ai-support-settings-form')?.addEventListener('submit',async event=>{
    event.preventDefault();const button=event.submitter;button.disabled=true;
    try{
      await request('/api/owner/ai-support',{action:'settings',enabled:$('ai-support-enabled').checked,dailyLimit:Number($('ai-support-daily-limit').value)});
      await loadFounder();note('AI support settings saved.');
    }catch(error){note(error.message,true);}finally{button.disabled=false;}
  });
})();