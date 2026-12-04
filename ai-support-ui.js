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
  let conversationId=null,selectedBot='',home=null;
  const node=(tag,text,className)=>{
    const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(className)el.className=className;return el;
  };
  function addMessage(role,content){
    const item=node('article',undefined,'v3-message');
    item.append(node('strong',role==='user'?'You':'RAYMON AI SUPPORT'),node('p',content));
    $('ai-support-messages').append(item);
  }
  function renderUsage(usage){
    $('ai-support-usage').textContent='AI repairs today: '+usage.used+' / '+usage.limit+
      ' used · '+usage.remaining+' remaining. Guidance chats are unlimited.';
    $('ai-support-repair').hidden=!selectedBot||!usage.enabled||usage.remaining<1;
  }
  async function loadHome(){
    home=await request('/api/ai-support/home');
    const select=$('ai-support-bot'),prior=select.value;
    select.replaceChildren(new Option('General portal support',''));
    for(const bot of home.bots)select.append(new Option(bot.phone+' · '+bot.state,bot.id));
    select.value=home.bots.some(bot=>bot.id===prior)?prior:'';
    selectedBot=select.value;renderUsage(home.usage);
    if(!home.configured){$('support-message').textContent='AI is awaiting Gemini configuration. You can still contact the admin support team.';$('ai-support-form').hidden=true;$('ai-support-escalate').hidden=true;$('support-inbox-button').hidden=false;$('support-inbox-button').textContent='Open a support ticket';}
    else {$('support-message').textContent='Tell us what is wrong. I can guide you through fixes and request approved safe repairs.';$('ai-support-form').hidden=false;$('support-inbox-button').hidden=true;}
    if(!conversationId){
      $('ai-support-messages').replaceChildren();
      addMessage('assistant','Hello! I’m RAYMON AI SUPPORT. I can help troubleshoot your portal account and bot. Choose a bot if the issue is bot-specific.');
    }
  }
  async function sendMessage(text){
    const result=await request('/api/ai-support/message',{text,conversationId,botId:selectedBot||null});
    conversationId=result.conversationId;
    addMessage('user',text);addMessage('assistant',result.answer);renderUsage(result.usage);
    $('ai-support-escalate').hidden=false;
  }
  $('ai-support-launch').addEventListener('click',async()=>{
    try{
      if(!(typeof current!=='undefined'&&current?.user))throw new Error('Sign in to use RAYMON AI SUPPORT.');
      conversationId=null;$('ai-support-messages').replaceChildren();
      await loadHome();$('support-dialog').showModal();
    }catch(error){if(typeof note==='function')note(error.message,true);}
  });
  $('ai-support-bot').addEventListener('change',event=>{
    selectedBot=event.target.value;renderUsage(home.usage);conversationId=null;
    $('ai-support-messages').replaceChildren();
    addMessage('assistant','What would you like help with?');
  });
  $('ai-support-form').addEventListener('submit',event=>{
    event.preventDefault();
    const input=$('ai-support-input'),text=input.value.trim();if(!text)return;
    const button=event.submitter;button.disabled=true;
    sendMessage(text).then(()=>{input.value='';}).catch(error=>{if(typeof note==='function')note(error.message,true);})
      .finally(()=>{button.disabled=false;});
  });
  $('ai-support-repair').addEventListener('click',async event=>{
    const button=event.currentTarget;button.disabled=true;
    try{
      const result=await request('/api/ai-support/repair',{botId:selectedBot});
      addMessage('assistant',result.message);
      renderUsage(result.usage);
      if(result.pending){
        const bot=selectedBot;
        const poll=async()=>{await new Promise(resolve=>setTimeout(resolve,5000));try{const status=await request('/api/ai-support/repair-status?botId='+encodeURIComponent(bot));if(status.pending){poll();return;}renderUsage(status.usage);addMessage('assistant',status.expired?'The reconnect could not be verified in time, so no repair credit was used. You can try again or send this to an admin.':'Your bot is back online. One repair credit has been used.');}catch{}};poll();
      }
    }catch(error){if(typeof note==='function')note(error.message,true);}
    finally{button.disabled=false;}
  });
  $('ai-support-escalate').addEventListener('click',async event=>{
    const button=event.currentTarget;button.disabled=true;
    try{
      const result=await request('/api/ai-support/escalate',{conversationId});
      addMessage('assistant','I have sent the conversation to the admin support inbox. Case '+(result.caseNumber||'created')+'.');
      $('support-inbox-button').hidden=false;
    }catch(error){if(typeof note==='function')note(error.message,true);}
    finally{button.disabled=false;}
  });
  $('support-inbox-button').addEventListener('click',()=>{
    $('support-dialog').close();
    document.getElementById('view-tickets')?.click();
  });
  const panel=$('founder-ai-support-panel');
  if(panel){
    panel.addEventListener('toggle',()=>{if(panel.open)loadFounder().catch(error=>note(error.message,true));});
  }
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
  $('ai-support-settings-form')?.addEventListener('submit',async event=>{
    event.preventDefault();const button=event.submitter;button.disabled=true;
    try{
      await request('/api/owner/ai-support',{action:'settings',enabled:$('ai-support-enabled').checked,dailyLimit:Number($('ai-support-daily-limit').value)});
      await loadFounder();note('AI support settings saved.');
    }catch(error){note(error.message,true);}finally{button.disabled=false;}
  });
})();
