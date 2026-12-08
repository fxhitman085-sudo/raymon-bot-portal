'use strict';
const CATEGORY_NAMES={
 'owner controls':'OWNER','owner control':'OWNER',
 'bot information':'INFO','bot info':'INFO',
 'general':'GENERAL',
 'group':'GROUP','moderation':'GROUP','group management':'GROUP','group moderation':'GROUP',
 'media tools':'MEDIA','media':'MEDIA',
 'ai':'AI','ai tools':'AI',
 'tools':'TOOLS','group tools':'TOOLS','tagall':'TOOLS',
 'access':'ACCESS','announcements':'UPDATES','updates':'UPDATES',
 'fun':'FUN','games':'FUN'
};
const CATEGORY_ORDER=['OWNER','INFO','AI','MEDIA','GROUP','GENERAL','TOOLS','FUN','UPDATES','ACCESS'];
function displayCategory(value){const key=String(value||'GENERAL').trim().toLowerCase();return CATEGORY_NAMES[key]||key.toUpperCase().slice(0,10);}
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
  '╭〈'+category+'〉',
  ...items
 ].join('\\n'));
 return [name+' MENU',...sections].join('\\n');
}
module.exports={prepareGroups,buildV2MenuText};
