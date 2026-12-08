'use strict';
const CATEGORY_NAMES={
 'owner controls':'V2 CONTROL CENTRE','owner control':'V2 CONTROL CENTRE',
 'bot information':'BOT STATUS & INFO','bot info':'BOT STATUS & INFO',
 'general':'GENERAL',
 'account controls':'ACCOUNT CONTROLS',
 'away replies':'AWAY REPLIES',
 'games & fun':'GAMES & FUN','fun':'GAMES & FUN',
 'group moderation':'GROUP MODERATION','moderation':'GROUP MODERATION',
 'group utilities':'GROUP UTILITIES','group':'GROUP UTILITIES','tagall':'GROUP UTILITIES',
 'media tools':'MEDIA & DOWNLOADS','media':'MEDIA & DOWNLOADS',
 'ai':'AI INTELLIGENCE','ai tools':'AI INTELLIGENCE'
};
const CATEGORY_ORDER=['V2 CONTROL CENTRE','BOT STATUS & INFO','AI INTELLIGENCE','MEDIA & DOWNLOADS','GENERAL','ACCOUNT CONTROLS','AWAY REPLIES','GAMES & FUN','GROUP MODERATION','GROUP UTILITIES'];
function displayCategory(value){const key=String(value||'GENERAL').trim().toLowerCase();return CATEGORY_NAMES[key]||key.toUpperCase().slice(0,16);}
function prepareGroups(commands,prefix='.'){
 const groups=new Map();
 for(const command of commands||[]){
  if(!command||command.hidden||!command.name)continue;
  const category=displayCategory(command.category);
  if(!groups.has(category))groups.set(category,[]);
  groups.get(category).push(prefix+String(command.name).replace(/^\\.+/,''));
 }
 return [...groups.entries()].sort((a,b)=>{
  const ai=CATEGORY_ORDER.indexOf(a[0]),bi=CATEGORY_ORDER.indexOf(b[0]);
  return (ai<0?999:ai)-(bi<0?999:bi)||a[0].localeCompare(b[0]);
 });
}
function buildV2MenuText({name='RAYMON V2',prefix='.',commands=[]}={}){
 const groups=prepareGroups(commands,prefix);
 const sections=groups.map(([category,items])=>[
  '╭ '+category,
  ...items,
  '╰'
 ].join('\\n'));
 return [name,...sections].join('\\n');
}
module.exports={prepareGroups,buildV2MenuText};
