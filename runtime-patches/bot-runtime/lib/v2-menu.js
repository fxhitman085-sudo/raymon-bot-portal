'use strict';
const CATEGORY_NAMES={'owner controls':'V2 CONTROL CENTRE','owner control':'V2 CONTROL CENTRE','bot information':'BOT STATUS & INFO','bot info':'BOT STATUS & INFO','general':'GENERAL','media tools':'MEDIA & DOWNLOADS','media':'MEDIA & DOWNLOADS','ai':'AI INTELLIGENCE','ai tools':'AI INTELLIGENCE','moderation':'GROUP MANAGEMENT','group management':'GROUP MANAGEMENT','access':'ACCESS & SECURITY','announcements':'UPDATES & ANNOUNCEMENTS','updates':'UPDATES & ANNOUNCEMENTS','fun':'COMMUNITY & FUN','tagall':'GROUP TOOLS'};
const CATEGORY_ORDER=['V2 CONTROL CENTRE','BOT STATUS & INFO','AI INTELLIGENCE','MEDIA & DOWNLOADS','GROUP MANAGEMENT','GENERAL','GROUP TOOLS','COMMUNITY & FUN','UPDATES & ANNOUNCEMENTS','ACCESS & SECURITY'];
function displayCategory(value){const key=String(value||'GENERAL').trim().toLowerCase();return CATEGORY_NAMES[key]||key.toUpperCase();}
function prepareGroups(commands,prefix='.'){
 const groups=new Map();
 for(const command of commands||[]){if(!command||command.hidden||!command.name)continue;const category=displayCategory(command.category);if(!groups.has(category))groups.set(category,[]);groups.get(category).push(prefix+String(command.name).replace(/^\\.+/,''));}
 return [...groups.entries()].sort((a,b)=>{const ai=CATEGORY_ORDER.indexOf(a[0]),bi=CATEGORY_ORDER.indexOf(b[0]);return (ai<0?999:ai)-(bi<0?999:bi)||a[0].localeCompare(b[0]);});
}
function buildV2MenuText({name='RAYMON V2',prefix='.',commands=[]}={}){
 const groups=prepareGroups(commands,prefix);
 const sections=groups.map(([category,items])=>'╭─〔 '+category+' 〕\n'+items.map((item,index)=>index===items.length-1?'╰─ '+item:'│ '+item).join('\n'));
 return ['╭━━〔 '+name+' • COMMAND MENU 〕━━╮','│ Use '+prefix+'help <command> for command details.','╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯',...sections,'','Powered by HITMAN • Raymon Studio'].join('\n');
}
module.exports={prepareGroups,buildV2MenuText};
