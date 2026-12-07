const {sendList,lists}=require('./presentation');
const {GROUP_GAME_COMMANDS}=require('./games');
const {deletedMessagesCommand}=require('./deleted-messages');
const {isOwnerNumber}=require('./ownership');
const modules = [
  require('../commands/access'),
  require('../commands/announcements'),
  require('../commands/updates'),
  require('../commands/general'), require('../commands/owner'),
  require('../commands/moderation'), require('../commands/tagall'), require('../commands/fun'),
  require('../commands/media'), require('../commands/v2-media'), require('../commands/ai'), deletedMessagesCommand
];
const commandMap = new Map(modules.flat().map(command => [command.name, command]));

function isOwner(ctx) { return isOwnerNumber(ctx.config,ctx.senderNumber); }

function isMainOwner(ctx){return isOwnerNumber(ctx.sessions?.config,ctx.senderNumber);}
const limits=new Map();
async function executeCommand(ctx, name, args = [], fromNaturalLanguage = false) {
  if(ctx.isPaused?.()||await ctx.sessions?.isSenderBanned?.(ctx.senderNumber,ctx.sender,ctx.sock))return {ok:false,sent:true};
  let commandName=String(name||'').toLowerCase();
  if(commandName==='delete'&&args[0]?.toLowerCase()==='msg'){
    commandName='delete msg';
    args=args.slice(1);
  }
  if(commandName==='say'&&args[0]?.toLowerCase()==='cheese'){
    commandName='say cheese';
    args=args.slice(1);
  }
  const command = commandMap.get(commandName);
  if (!command) return { ok:false, message:`I don't have a command called “${name}”. Try ${ctx.prefix||'.'}menu to see what I can do.` };
  if(command.mainOwnerOnly&&!isMainOwner(ctx))return {ok:false,message:'That command is only available to the verified main bot owner.'};
  if(command.prefixOnly&&fromNaturalLanguage)return {ok:false,message:'Use the explicit command to perform that action.'};
  if(command.v2Only&&ctx.config?.name!=='RAYMON V2')return {ok:false,message:'That media tool is available on RAYMON V2.'};
  if(ctx.isGroup&&GROUP_GAME_COMMANDS.has(command.name)){
    const host=ctx.sessions?.gameHost?.(ctx.jid);
    if(host&&host.games!==ctx.games&&ctx.sessions?.executeGameCommand)return ctx.sessions.executeGameCommand(ctx,command.name,args,fromNaturalLanguage);
  }
  if (command.ownerOnly && !isOwner(ctx)) return { ok:false, message:'That command is only available to my verified owner.' };
  if (ctx.db.get('mode','private') === 'private' && !isOwner(ctx) && !command.allowPrivate) return { ok:false, message:'I’m in private mode, so only my owner can use me right now.' };
  if (command.groupOnly && !ctx.isGroup) return { ok:false, message:'Use that command inside a group chat.' };
  if (command.adminOnly && (!ctx.isGroup || !(await ctx.isGroupAdmin(ctx.sender, ctx.jid)))) return { ok:false, message:'You need to be a group admin to use that command.' };
  if (command.botAdmin && ctx.isGroup && !(await ctx.isGroupAdmin(ctx.botJid, ctx.jid))) return { ok:false, message:'I need to be a group admin to do that.' };
  if(ctx.isGroup&&GROUP_GAME_COMMANDS.has(command.name)&&ctx.message?.key&&ctx.sessions?.claimGroupGame&&!ctx.sessions.claimGroupGame(ctx.message))return {ok:true,sent:true};
  if(ctx.message?.key){
    const key=ctx.sender||ctx.senderNumber,now=Date.now();
    const recent=(limits.get(key)||[]).filter(t=>now-t<30000);
    if(recent.length>=12)return {ok:false,message:'Please wait a moment; limit is 12 commands per 30 seconds.'};
    recent.push(now);limits.set(key,recent);
    if(limits.size>2000)limits.delete(limits.keys().next().value);
  }
  try {
    try{ctx.updates?.register(ctx);}catch{ctx.logger?.warn?.('Update-user registration failed; the command can still run.');}
    if(ctx.sock?.sendMessage&&ctx.message?.key){
      const reaction=ctx.db.get('commandReaction','⚡');
      try{if(reaction)await ctx.sock.sendMessage(ctx.jid,{react:{text:reaction,key:ctx.message.key}});}catch{ctx.logger?.warn?.('Command reaction could not be delivered.');}
    }
    ctx.db.increment(`command:${command.name}`);
    const result=await command.execute(ctx, args, { fromNaturalLanguage });
    if(result?.ok&&result.message&&!result.sent&&!result.sentToOwner&&ctx.sock?.sendMessage){
      const artwork=lists.has(command.name);
      if(artwork||result.list)return await sendList(ctx,result.message,{artwork,mentions:result.mentions||[]});
    }
    return result;
  } catch (error) {
    ctx.logger.error({ err:error, command:command.name }, 'Command failed');
    return { ok:false, message:'That command ran into a problem. Please try again in a moment.' };
  }
}

function helpText(category,ctx) {
  const prefix=ctx?.prefix||'.',query=String(category||'');
  const exact=commandMap.get((query.startsWith(prefix)?query.slice(prefix.length):query.replace(/^\./,'')).toLowerCase());
  const usage=command=>command.usage.replace(/(^|[\s(])\.(?=[a-z])/gi,(_,before)=>before+prefix);
  if(exact?.mainOwnerOnly&&!isMainOwner(ctx||{}))return '';
  if(exact?.v2Only&&ctx?.config?.name!=='RAYMON V2')return '';
  if(exact)return `*${exact.name}*\n${exact.description}\nUsage: ${usage(exact)}\nPermission: ${exact.mainOwnerOnly?'Main owner':exact.ownerOnly?'Owner':exact.adminOnly?'Group admin':exact.allowPrivate?'Everyone (including private mode)':'Everyone in public mode'}${exact.groupOnly?' • Groups only':''}`;
  const entries = [...commandMap.values()].filter(c => !c.hidden && (!c.v2Only || ctx?.config?.name==='RAYMON V2') && (!category || c.category.toLowerCase() === category.toLowerCase()));
  const categories = [...new Set(entries.map(c=>c.category))];
  const v2=ctx?.config?.name==='RAYMON V2';
  const labels={'Owner controls':'Command Authority','Owner Control':'Command Authority','General':'Core Systems',
    'Group':'Community Operations','Media tools':'Creative Studio','Media':'Creative Studio','Tools':'Utility Lab','AI':'Intelligence Hub'};
  if(v2){
    return categories.map(cat=>{
      const commands=entries.filter(command=>command.category===cat).map(command=>`${prefix}${command.name}`);
      const rows=[];
      for(let i=0;i<commands.length;i+=3)rows.push(commands.slice(i,i+3).join('   ·   '));
      return `✦ ${labels[cat]||cat.toUpperCase()} ✦\\n${rows.join('\\n')}`;
    }).join('\\n\\n');
  }
  return categories.map(cat => [
    `* ${cat} *`,
    ...entries.filter(command => command.category === cat).map(command => `• ${prefix}${command.name}`)
  ].join('\\n')).join('\\n\\n');
}

module.exports = { commandMap, executeCommand, isOwner, isMainOwner, helpText };
