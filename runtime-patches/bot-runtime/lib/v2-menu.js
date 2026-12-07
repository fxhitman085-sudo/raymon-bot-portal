'use strict';

const sharp=require('sharp');
const escape=value=>String(value??'').replace(/[&<>"]/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[char]));

const CATEGORY_NAMES={
 'owner controls':'V2 CONTROL CENTRE',
 'owner control':'V2 CONTROL CENTRE',
 'bot information':'BOT STATUS & INFO',
 'bot info':'BOT STATUS & INFO',
 'general':'GENERAL',
 'media tools':'MEDIA & DOWNLOADS',
 'media':'MEDIA & DOWNLOADS',
 'ai':'AI INTELLIGENCE',
 'ai tools':'AI INTELLIGENCE',
 'moderation':'GROUP MANAGEMENT',
 'group management':'GROUP MANAGEMENT',
 'access':'ACCESS & SECURITY',
 'announcements':'UPDATES & ANNOUNCEMENTS',
 'updates':'UPDATES & ANNOUNCEMENTS',
 'fun':'COMMUNITY & FUN',
 'tagall':'GROUP TOOLS'
};
const CATEGORY_ORDER=[
 'V2 CONTROL CENTRE',
 'BOT STATUS & INFO',
 'AI INTELLIGENCE',
 'MEDIA & DOWNLOADS',
 'GROUP MANAGEMENT',
 'GENERAL',
 'GROUP TOOLS',
 'COMMUNITY & FUN',
 'UPDATES & ANNOUNCEMENTS',
 'ACCESS & SECURITY'
];
function displayCategory(value){
 const key=String(value||'GENERAL').trim().toLowerCase();
 return CATEGORY_NAMES[key]||key.toUpperCase();
}
function prepareGroups(commands,prefix){
 const groups=new Map();
 for(const command of commands||[]){
  if(!command||command.hidden||!command.name)continue;
  const category=displayCategory(command.category);
  if(!groups.has(category))groups.set(category,[]);
  groups.get(category).push(prefix+String(command.name).replace(/^\\.+/,''));
 }
 return [...groups.entries()]
  .sort((a,b)=>{
   const ai=CATEGORY_ORDER.indexOf(a[0]),bi=CATEGORY_ORDER.indexOf(b[0]);
   return (ai<0?999:ai)-(bi<0?999:bi)||a[0].localeCompare(b[0]);
  });
}
async function renderV2Menu({name='RAYMON V2',aiName='AI',prefix='.',commands=[],artwork=null}={}){
 const width=1080,heroHeight=570,titleHeight=176,footerHeight=112;
 const groups=prepareGroups(commands,prefix);
 const rowHeight=57,sectionGap=34,sectionTitleHeight=60,sectionBottom=30;
 const contentHeight=groups.reduce((sum,[,items])=>sum+sectionTitleHeight+items.length*rowHeight+sectionBottom+sectionGap,0);
 const height=Math.max(1150,heroHeight+titleHeight+contentHeight+footerHeight);
 let y=heroHeight+titleHeight,parts=[];
 for(const [category,items] of groups){
  const top=y,headingY=top+29;
  const bodyTop=top+72,bodyBottom=bodyTop+items.length*rowHeight+18;
  const heading= '〈 '+category+' 〉';
  const headingWidth=Math.min(850,Math.max(330,heading.length*19));
  const headingStart=(width-headingWidth)/2,headingEnd=headingStart+headingWidth;
  parts.push('<path d="M58 '+(top+26)+' H'+(headingStart-18)+' M'+(headingEnd+18)+' '+(top+26)+' H1022 V'+(bodyBottom-24)+' Q1022 '+bodyBottom+' 998 '+bodyBottom+' H82 Q58 '+bodyBottom+' 58 '+(bodyBottom-24)+' Z" fill="none" stroke="#d8eee4" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>');
  parts.push('<rect x="'+(headingStart-12)+'" y="'+(top+2)+'" width="'+(headingWidth+24)+'" height="50" rx="10" fill="#14523f"/>');
  parts.push('<text x="540" y="'+headingY+'" text-anchor="middle" fill="#ffffff" font-size="31" font-weight="800" letter-spacing=".5">'+escape(heading)+'</text>');
  items.forEach((label,index)=>{
   const rowY=bodyTop+index*rowHeight;
   parts.push('<text x="91" y="'+(rowY+36)+'" fill="#f5fbf7" font-size="36" font-weight="500">'+escape(label)+'</text>');
  });
  parts.push('<circle cx="1000" cy="'+bodyBottom+'" r="9" fill="#e7f4ec"/>');
  y=bodyBottom+sectionGap;
 }
 const artworkUri=artwork?'data:image/jpeg;base64,'+Buffer.from(artwork).toString('base64'):'';
 const hero=artworkUri
  ?'<image href="'+artworkUri+'" x="0" y="0" width="'+width+'" height="'+heroHeight+'" preserveAspectRatio="xMidYMid slice"/>'
  :'<rect x="0" y="0" width="'+width+'" height="'+heroHeight+'" fill="#101a20"/>';
 const svg='<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="'+width+'" height="'+height+'" viewBox="0 0 '+width+' '+height+'"><defs><linearGradient id="heroFade" x1="0" y1="0" x2="0" y2="1"><stop offset=".56" stop-color="#07100d" stop-opacity="0"/><stop offset="1" stop-color="#14523f" stop-opacity=".9"/></linearGradient><pattern id="texture" width="46" height="46" patternUnits="userSpaceOnUse"><path d="M46 0H0V46" fill="none" stroke="#e7f4ec" stroke-opacity=".035" stroke-width="1"/></pattern></defs><rect width="'+width+'" height="'+height+'" fill="#14523f"/>'+hero+'<rect x="0" y="0" width="'+width+'" height="'+heroHeight+'" fill="url(#heroFade)"/><rect x="0" y="'+heroHeight+'" width="'+width+'" height="'+(height-heroHeight)+'" fill="#14523f"/><rect x="0" y="'+heroHeight+'" width="'+width+'" height="'+(height-heroHeight)+'" fill="url(#texture)"/><rect x="28" y="28" width="'+(width-56)+'" height="'+(height-56)+'" rx="28" fill="none" stroke="#d8eee4" stroke-opacity=".42" stroke-width="2"/><text x="540" y="'+(heroHeight+82)+'" text-anchor="middle" fill="#ffffff" font-size="48" font-weight="800" letter-spacing=".2">'+escape(name)+' — COMMAND MENU</text><text x="540" y="'+(heroHeight+129)+'" text-anchor="middle" fill="#c9e3d5" font-size="22" letter-spacing="3">V2 WHATSAPP COMMAND DIRECTORY</text>'+parts.join('')+'<text x="78" y="'+(height-63)+'" fill="#d4e9dd" font-size="19" letter-spacing="2">POWERED BY HITMAN • RAYMON STUDIO</text><text x="1000" y="'+(height-63)+'" text-anchor="end" fill="#ffffff" font-size="20" font-weight="700">V2</text></svg>';
 return sharp(Buffer.from(svg),{limitInputPixels:100000000}).png({compressionLevel:9}).toBuffer();
}
module.exports={renderV2Menu,prepareGroups};
