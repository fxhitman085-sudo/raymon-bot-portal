'use strict';

const {randomUUID}=require('node:crypto');

const lagosDay=stamp=>{
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Lagos',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(stamp);
  const values=Object.fromEntries(parts.map(part=>[part.type,part.value]));
  return values.year+'-'+values.month+'-'+values.day;
};

class AiSupport {
  constructor(store,ErrorType){
    this.s=store;this.Error=ErrorType;
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS ai_support_settings (
        singleton INTEGER PRIMARY KEY CHECK(singleton=1), enabled INTEGER NOT NULL DEFAULT 1,
        daily_limit INTEGER NOT NULL DEFAULT 2
      );
      INSERT OR IGNORE INTO ai_support_settings(singleton,enabled,daily_limit) VALUES(1,1,2);
      CREATE TABLE IF NOT EXISTS ai_support_conversations (
        id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),bot_id TEXT,
        status TEXT NOT NULL DEFAULT 'open',created INTEGER NOT NULL,updated INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ai_support_conversations_user ON ai_support_conversations(user_id,updated DESC);
      CREATE TABLE IF NOT EXISTS ai_support_messages (
        id TEXT PRIMARY KEY,conversation_id TEXT NOT NULL REFERENCES ai_support_conversations(id),
        role TEXT NOT NULL CHECK(role IN ('user','assistant')),content TEXT NOT NULL,created INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ai_support_messages_conversation ON ai_support_messages(conversation_id,created);
      CREATE TABLE IF NOT EXISTS ai_support_usage (
        user_id TEXT NOT NULL REFERENCES users(id),day TEXT NOT NULL,repairs_used INTEGER NOT NULL DEFAULT 0,
        bonus INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(user_id,day)
      );
      CREATE TABLE IF NOT EXISTS ai_support_pending (bot_id TEXT PRIMARY KEY REFERENCES deployments(id),user_id TEXT NOT NULL REFERENCES users(id),created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS ai_support_audit (
        id TEXT PRIMARY KEY,actor TEXT NOT NULL,target TEXT NOT NULL,action TEXT NOT NULL,amount INTEGER NOT NULL,created INTEGER NOT NULL
      );
    `);
  }
  fail(status,message){throw new this.Error(status,message);}
  settings(){
    const row=this.s.get('SELECT enabled,daily_limit FROM ai_support_settings WHERE singleton=1');
    return {enabled:!!row.enabled,dailyLimit:row.daily_limit};
  }
  usage(userId){
    const day=lagosDay(this.s.clock()),row=this.s.get('SELECT repairs_used,bonus FROM ai_support_usage WHERE user_id=? AND day=?',userId,day)||{repairs_used:0,bonus:0};
    const config=this.settings(),pending=this.s.get('SELECT count(*) AS n FROM ai_support_pending WHERE user_id=?',userId).n,limit=config.dailyLimit+row.bonus;
    return {day,used:row.repairs_used,pending,bonus:row.bonus,dailyLimit:config.dailyLimit,limit,remaining:Math.max(0,limit-row.repairs_used-pending),enabled:config.enabled};
  }
  home(userId){
    this.s.requireActive(userId);
    const conversations=this.s.all('SELECT id,bot_id,status,created,updated FROM ai_support_conversations WHERE user_id=? ORDER BY updated DESC LIMIT 20',userId);
    const bots=this.s.all('SELECT id,phone,state,linked,intent,last_seen FROM deployments WHERE user_id=? ORDER BY requested DESC',userId)
      .map(bot=>({id:bot.id,phone:bot.phone,state:bot.state,linked:!!bot.linked,intent:bot.intent,lastSeen:bot.last_seen}));
    return {usage:this.usage(userId),conversations,bots,configured:!!process.env.GROQ_API_KEY};
  }
  messages(userId,conversationId){
    const conversation=this.s.get('SELECT id FROM ai_support_conversations WHERE id=? AND user_id=?',conversationId,userId);
    if(!conversation)this.fail(404,'Support conversation not found.');
    return this.s.all('SELECT role,content,created FROM ai_support_messages WHERE conversation_id=? ORDER BY created,id LIMIT 60',conversationId);
  }
  async message(userId,data){
    this.s.requireActive(userId);
    const text=typeof data.text==='string'?data.text.trim():'';
    if(!text||text.length>4000)this.fail(400,'Write a message of up to 4,000 characters.');
    if(!process.env.GROQ_API_KEY)this.fail(503,'RAYMON AI SUPPORT is not connected yet. Please open a support ticket while the Founder configures Groq.');
    let conversationId=typeof data.conversationId==='string'?data.conversationId:'';
    let botId=typeof data.botId==='string'?data.botId:null;
    if(botId&&!this.s.get('SELECT id FROM deployments WHERE id=? AND user_id=?',botId,userId))this.fail(404,'That bot was not found in your account.');
    if(conversationId){
      const prior=this.s.get('SELECT id,bot_id FROM ai_support_conversations WHERE id=? AND user_id=?',conversationId,userId);
      if(!prior)this.fail(404,'Support conversation not found.');
      if(!botId)botId=prior.bot_id;
    }else{
      conversationId=randomUUID();
      this.s.run('INSERT INTO ai_support_conversations(id,user_id,bot_id,created,updated) VALUES(?,?,?,?,?)',conversationId,userId,botId,this.s.clock(),this.s.clock());
    }
    const now=this.s.clock();
    this.s.run('INSERT INTO ai_support_messages VALUES (?,?,?,?,?)',randomUUID(),conversationId,'user',text,now);
    const history=this.messages(userId,conversationId).slice(-20);
    const member=this.s.user(userId);
    const bot=botId?this.s.get('SELECT id,phone,state,linked,intent,last_seen,paid_until FROM deployments WHERE id=? AND user_id=?',botId,userId):null;
    const context={
      account:{name:member.name,plan:this.s.vip.membership(userId)?.tier||'normal',coins:member.coins},
      bot:bot?{id:bot.id,phoneSuffix:String(bot.phone||'').slice(-4),state:bot.state,linked:!!bot.linked,intent:bot.intent,lastSeen:bot.last_seen,paidUntil:bot.paid_until}:null,
      repairAllowance:this.usage(userId)
    };
    const systemPrompt=[
      'You are RAYMON AI SUPPORT for the authenticated customer of the RAYMON BOT portal.',
      'Help diagnose portal and bot issues in concise, friendly language. Use only the supplied account context; never guess account facts.',
      'Never request or reveal passwords, one-time codes, API keys, session files, tokens, or private information. Account IDs alone never verify identity.',
      'You cannot run shell commands, access other accounts, change billing, change passwords, or perform destructive actions.',
      'For a bot that is disconnected, explain that the customer may use the portal safe reconnect action. Never claim a repair is complete unless the portal verifies it.',
      'If you cannot resolve the issue safely, recommend opening an admin support ticket and summarize the diagnosis.',
      'The user can receive unlimited guidance. Only the separate safe reconnect operation consumes a repair allowance.',
      'ACCOUNT CONTEXT: '+JSON.stringify(context)
    ].join('\\n\\n');
    let answer;
    try{
      const messages=[{role:'system',content:systemPrompt},...history.map(item=>({role:item.role,content:item.content}))];
      const model=process.env.GROQ_MODEL||'openai/gpt-oss-120b';
      let response,payload;
      for(let attempt=0;attempt<3;attempt++){
        try{
          response=await fetch('https://api.groq.com/openai/v1/chat/completions',{
            method:'POST',
            headers:{Authorization:'Bearer '+process.env.GROQ_API_KEY,'Content-Type':'application/json'},
            body:JSON.stringify({model,messages,temperature:0.3,max_tokens:1200}),
            signal:AbortSignal.timeout(20_000)
          });
        }catch(error){
          if(attempt===2)throw error;
          await new Promise(resolve=>setTimeout(resolve,350*(attempt+1)));
          continue;
        }
        if(response.ok){payload=await response.json();break;}
        const status=response.status;
        if(attempt<2&&(status===429||status>=500)){
          const retry=Number(response.headers.get('retry-after'));
          await new Promise(resolve=>setTimeout(resolve,Number.isFinite(retry)&&retry>0?Math.min(retry*1000,1500):350*(attempt+1)));
          continue;
        }
        let providerCode='unknown';
        try{const failure=await response.json();providerCode=String(failure?.error?.code||failure?.error?.type||'unknown').slice(0,80);}catch{}
        console.warn('RAYMON AI SUPPORT Groq request failed:',JSON.stringify({status,code:providerCode,model}));
        this.fail(503,status===401||status===403?'RAYMON AI SUPPORT could not authenticate with Groq. Please contact the Founder.':'RAYMON AI SUPPORT is temporarily unavailable. Your message was saved; please try again or open a support ticket.');
      }
      const raw=payload?.choices?.[0]?.message?.content;
      answer=(typeof raw==='string'?raw:Array.isArray(raw)?raw.map(part=>part?.text||'').join(''):'').trim().slice(0,5000);
      if(!answer)throw new Error('Groq returned an empty response');
    }catch(error){
      console.warn('RAYMON AI SUPPORT Groq request failed:',error?.name||'provider error');
      this.fail(503,'RAYMON AI SUPPORT is temporarily unavailable. Your message was saved; please try again or open a support ticket.');
    }
    this.s.run('INSERT INTO ai_support_messages VALUES (?,?,?,?,?)',randomUUID(),conversationId,'assistant',answer,this.s.clock());
    this.s.run('UPDATE ai_support_conversations SET updated=? WHERE id=?',this.s.clock(),conversationId);
    return {conversationId,answer,usage:this.usage(userId)};
  }
  repair(userId,data){
    const botId=typeof data.botId==='string'?data.botId:'';
    return this.s.tx(()=>{
      this.s.requireActive(userId);
      const bot=this.s.get('SELECT id,state,linked,intent FROM deployments WHERE id=? AND user_id=?',botId,userId);
      if(!bot)this.fail(404,'That bot was not found in your account.');
      const usage=this.usage(userId);
      if(!usage.enabled)this.fail(403,'AI repairs are temporarily disabled by the Founder. You can still request support guidance.');
      if(usage.remaining<=0)this.fail(429,'You have used today’s AI repair allowance. You can still chat for guidance or open an admin ticket.');
      if(!bot.linked||bot.intent!=='run')this.fail(409,'This bot is not linked and running. Pair or resume it before requesting a safe reconnect.');
      if(this.s.get('SELECT bot_id FROM ai_support_pending WHERE bot_id=?',botId))this.fail(409,'A safe reconnect is already pending for this bot.');
      this.s.control(userId,'restart',botId);
      this.s.run('INSERT INTO ai_support_pending VALUES (?,?,?)',botId,userId,this.s.clock());
      return {ok:true,pending:true,message:'The safe reconnect request was accepted. The repair allowance is charged only after the portal verifies that your bot is online again.',usage:this.usage(userId)};
    });
  }
  status(userId,botId){
    this.s.requireActive(userId);
    const pending=this.s.get('SELECT bot_id,created FROM ai_support_pending WHERE bot_id=? AND user_id=?',botId,userId);
    if(pending){
      if(this.s.clock()-pending.created>180_000){this.s.run('DELETE FROM ai_support_pending WHERE bot_id=? AND user_id=?',botId,userId);return {pending:false,expired:true,usage:this.usage(userId)};}
      const bot=this.s.get('SELECT state FROM deployments WHERE id=? AND user_id=?',botId,userId);
      if(bot?.state==='online')this.s.tx(()=>{
        const current=this.s.get('SELECT bot_id FROM ai_support_pending WHERE bot_id=? AND user_id=?',botId,userId);
        if(!current)return;
        const day=lagosDay(this.s.clock());
        this.s.run('INSERT INTO ai_support_usage(user_id,day,repairs_used,bonus) VALUES(?,?,1,0) ON CONFLICT(user_id,day) DO UPDATE SET repairs_used=repairs_used+1',userId,day);
        this.s.run('DELETE FROM ai_support_pending WHERE bot_id=? AND user_id=?',botId,userId);
        this.s.run('INSERT INTO ai_support_audit VALUES (?,?,?,?,?,?)',randomUUID(),userId,userId,'safe-reconnect-verified',1,this.s.clock());
      });
      else return {pending:true,usage:this.usage(userId)};
    }
    return {pending:false,usage:this.usage(userId)};
  }
  escalate(userId,data){
    this.s.requireActive(userId);
    const conversationId=typeof data.conversationId==='string'?data.conversationId:'';
    const conversation=this.s.get('SELECT id,bot_id FROM ai_support_conversations WHERE id=? AND user_id=?',conversationId,userId);
    if(!conversation)this.fail(404,'Support conversation not found.');
    const messages=this.messages(userId,conversationId).slice(-20);
    const transcript=messages.map(item=>(item.role==='user'?'Customer':'RAYMON AI SUPPORT')+': '+item.content).join('\n');
    const bot=conversation.bot_id?this.s.get('SELECT phone,state FROM deployments WHERE id=? AND user_id=?',conversation.bot_id,userId):null;
    const context=bot?'\n\nRelated bot: '+bot.phone+' · '+bot.state:'';
    const result=this.s.v3.ticketAction(userId,false,{action:'create',subject:'RAYMON AI Support escalation',message:'Customer requested admin help.'+context+'\n\n'+transcript},null);
    this.s.run("UPDATE ai_support_conversations SET status='escalated',updated=? WHERE id=?",this.s.clock(),conversationId);
    return result;
  }
  founder(userId,action,data){
    const actor=this.s.v3.permit(userId,'founder');
    if(action==='settings'){
      const enabled=data.enabled===true,limit=Number(data.dailyLimit);
      if(!Number.isSafeInteger(limit)||limit<0||limit>100)this.fail(400,'Daily repair limit must be between 0 and 100.');
      this.s.run('UPDATE ai_support_settings SET enabled=?,daily_limit=? WHERE singleton=1',Number(enabled),limit);
      this.s.run('INSERT INTO ai_support_audit VALUES (?,?,?,?,?,?)',randomUUID(),actor.id,'*','settings',limit,this.s.clock());
    }else if(action==='grant'){
      const target=typeof data.userId==='string'?data.userId:'',amount=Number(data.amount);
      if(!this.s.get('SELECT id FROM users WHERE id=? AND banned=0',target))this.fail(404,'Active account not found.');
      if(!Number.isSafeInteger(amount)||amount<1||amount>100)this.fail(400,'Grant between 1 and 100 extra repairs.');
      const day=lagosDay(this.s.clock());
      this.s.run('INSERT INTO ai_support_usage(user_id,day,repairs_used,bonus) VALUES(?,?,0,?) ON CONFLICT(user_id,day) DO UPDATE SET bonus=bonus+excluded.bonus',target,day,amount);
      this.s.run('INSERT INTO ai_support_audit VALUES (?,?,?,?,?,?)',randomUUID(),actor.id,target,'grant',amount,this.s.clock());
    }else if(action==='reset'){
      const target=typeof data.userId==='string'?data.userId:'';
      if(!this.s.get('SELECT id FROM users WHERE id=?',target))this.fail(404,'Account not found.');
      const day=lagosDay(this.s.clock());
      this.s.run('INSERT INTO ai_support_usage(user_id,day,repairs_used,bonus) VALUES(?,?,0,0) ON CONFLICT(user_id,day) DO UPDATE SET repairs_used=0,bonus=0',target,day);
      this.s.run('INSERT INTO ai_support_audit VALUES (?,?,?,?,?,?)',randomUUID(),actor.id,target,'reset',0,this.s.clock());
    }else this.fail(400,'Unknown AI support action.');
    return {ok:true,settings:this.settings()};
  }
  founderOverview(userId){
    this.s.v3.permit(userId,'founder');
    const day=lagosDay(this.s.clock());
    const users=this.s.all(`SELECT u.id,u.name,u.email,COALESCE(x.repairs_used,0) AS used,
      COALESCE(x.bonus,0) AS bonus,? AS day
      FROM users u LEFT JOIN ai_support_usage x ON x.user_id=u.id AND x.day=?
      WHERE u.banned=0 ORDER BY u.created DESC LIMIT 200`,day,day);
    return {settings:this.settings(),users};
  }
}
module.exports={AiSupport,lagosDay};
