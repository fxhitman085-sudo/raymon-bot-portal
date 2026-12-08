'use strict';
const CATEGORY_NAMES={
 'owner controls':'CONTROL','owner control':'CONTROL',
 'bot information':'STATUS','bot info':'STATUS',
 'general':'GENERAL',
 'media tools':'MEDIA','media':'MEDIA',
 'ai':'AI','ai tools':'AI',
 'moderation':'GROUPS','group management':'GROUPS',
 'access':'ACCESS','announcements':'UPDATES','updates':'UPDATES',
 'fun':'GAMES','tagall':'GROUP TOOLS'
};
const CATEGORY_ORDER=['CONTROL','STATUS','AI','MEDIA','GROUPS','GENERAL','GROUP TOOLS','GAMES','UPDATES','ACCESS'];
function displayCategory(value){const key=String(value||'GENERAL').trim().toLowerCase();return CATEGORY_NAMES[key]||key.toUpperCase();}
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
  '╭─〈 '+category+' 〉',
  ...items
 ].join('\\n'));
 return ['╭─〈 '+name+' · COMMAND MENU 〉',...sections].join('\\n');
}
module.exports={prepareGroups,buildV2MenuText};
