'use strict';
const CATEGORY_NAMES={
 'owner controls':'OWN','owner control':'OWN',
 'bot information':'BOT','bot info':'BOT',
 'general':'GEN',
 'group':'GRP','moderation':'GRP','group management':'GRP','group moderation':'GRP',
 'media tools':'MEDIA','media':'MEDIA',
 'ai':'AI','ai tools':'AI',
 'tools':'TOOLS','group tools':'TOOLS','tagall':'TOOLS',
 'access':'ACC','announcements':'UPD','updates':'UPD',
 'fun':'FUN','games':'FUN'
};
const CATEGORY_ORDER=['OWN','BOT','AI','MEDIA','GRP','GEN','TOOLS','FUN','UPD','ACC'];
function displayCategory(value){const key=String(value||'GEN').trim().toLowerCase();return CATEGORY_NAMES[key]||key.toUpperCase().slice(0,8);}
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
  '╭'+category,
  ...items,
  '╰'
 ].join('\\n'));
 return [name,...sections].join('\\n');
}
module.exports={prepareGroups,buildV2MenuText};
