'use strict';
const sharp=require('sharp');
const WIDTH=1080,HEIGHT=1440;
const esc=value=>String(value).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const groups=[
 {title:'BOT COMMANDS',tag:'CORE',items:[['.menu','Open this command menu'],['.ping','Check the live connection'],['.alive','View uptime'],['.ai name','See your AI assistant name'],['.ssview','View available WhatsApp status viewers']]},
 {title:'SOCIAL DOWNLOADS',tag:'MEDIA',items:[['.download <link>','Download public TikTok / Instagram media'],['.download <link> audio','Extract audio as MP3']]},
 {title:'AI ASSISTANT',tag:'INTELLIGENCE',items:[['Zimmy, <your request>','Chat naturally with your named AI'],['Reply to Zimmy','Continue the recent conversation']]}
];
async function renderMenu(name='RAYMON V2',aiName='Zimmy',prefix='.'){
 const rows=[];
 let y=390;
 for(const group of groups){
  rows.push('<rect x="68" y="'+(y-46)+'" width="944" height="62" rx="18" fill="#142332" stroke="#38536a" stroke-width="2"/>');
  rows.push('<text x="100" y="'+(y-6)+'" fill="#dce9f4" font-size="28" font-weight="700" letter-spacing="2">'+esc(group.title)+'</text>');
  rows.push('<text x="970" y="'+(y-6)+'" text-anchor="end" fill="#75c9e8" font-size="18" letter-spacing="2">'+esc(group.tag)+'</text>');
  y+=58;
  for(const [command,description] of group.items){
   rows.push('<text x="104" y="'+y+'" fill="#8bd8f2" font-size="27" font-weight="700">'+esc(command.replace(/^\./,prefix))+'</text>');
   rows.push('<text x="104" y="'+(y+34)+'" fill="#c2ccd6" font-size="20">'+esc(description.replace('Zimmy',aiName))+'</text>');
   y+=92;
  }
  y+=24;
 }
 const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+WIDTH+'" height="'+HEIGHT+'" viewBox="0 0 '+WIDTH+' '+HEIGHT+'"><defs><linearGradient id="bg" x2="1" y2="1"><stop stop-color="#080e16"/><stop offset="1" stop-color="#101e2b"/></linearGradient><linearGradient id="accent"><stop stop-color="#5ab7d7"/><stop offset="1" stop-color="#a9dff0"/></linearGradient><pattern id="grid" width="42" height="42" patternUnits="userSpaceOnUse"><path d="M42 0H0V42" fill="none" stroke="#8ab8d0" stroke-opacity=".07"/></pattern></defs><rect width="1080" height="1440" fill="url(#bg)"/><rect width="1080" height="1440" fill="url(#grid)"/><rect x="34" y="34" width="1012" height="1372" rx="34" fill="none" stroke="#35536a" stroke-width="2"/><rect x="68" y="72" width="944" height="250" rx="26" fill="#132536" stroke="#4b718a" stroke-width="2"/><rect x="68" y="72" width="12" height="250" rx="6" fill="url(#accent)"/><text x="108" y="138" fill="#8bd8f2" font-size="20" letter-spacing="6" font-weight="700">RAYMON STUDIO • WHATSAPP</text><text x="108" y="220" fill="#f2f7fb" font-size="64" font-weight="800">'+esc(name)+'</text><text x="110" y="270" fill="#bdcbd7" font-size="25">A smarter way to manage your WhatsApp experience</text><rect x="108" y="286" width="248" height="4" rx="2" fill="url(#accent)"/>'+rows.join('')+'<text x="108" y="1350" fill="#8ea4b6" font-size="19" letter-spacing="2">POWERED BY HITMAN • RAYMON STUDIO</text><text x="972" y="1350" text-anchor="end" fill="#8bd8f2" font-size="19">V2.0</text></svg>';
 return sharp(Buffer.from(svg)).png().toBuffer();
}
module.exports={renderMenu};
