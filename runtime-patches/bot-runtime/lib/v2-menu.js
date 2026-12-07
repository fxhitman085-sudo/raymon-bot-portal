'use strict';
const sharp=require('sharp');
const escape=value=>String(value??'').replace(/[&<>"]/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[char]));
async function renderV2Menu({name='RAYMON V2',aiName='Zimmy',prefix='.',commands=[],artwork=null}={}){
 const visible=commands.filter(command=>!command.hidden);
 const categories=new Map();
 for(const command of visible){
  const category=String(command.category||'GENERAL').toUpperCase();
  if(!categories.has(category))categories.set(category,[]);
  categories.get(category).push(command);
 }
 const width=1080,header=280,footer=105,categoryHeight=68,rowHeight=54;
 const total=header+footer+[...categories.values()].reduce((sum,items)=>sum+categoryHeight+items.length*rowHeight+22,0);
 const height=Math.max(900,Math.min(9000,total));
 let y=header,parts=[];
 for(const [category,items] of categories){
  parts.push('<rect x="58" y="'+(y-45)+'" width="964" height="54" rx="16" fill="#162b3b" stroke="#31536b" stroke-width="2"/>');
  parts.push('<text x="88" y="'+(y-9)+'" fill="#9edcf0" font-size="25" font-weight="700" letter-spacing="2">'+escape(category)+'</text>');
  y+=categoryHeight-10;
  for(const command of items){
   const label=prefix+String(command.name||'').replace(/^\.+/,'');
   const description=String(command.description||command.usage||'').replace(/\s+/g,' ').slice(0,58);
   parts.push('<rect x="72" y="'+(y-31)+'" width="936" height="46" rx="10" fill="#0d1b28" fill-opacity=".82"/>');
   parts.push('<text x="96" y="'+(y+1)+'" fill="#8bd7f0" font-size="22" font-weight="700">'+escape(label)+'</text>');
   parts.push('<text x="400" y="'+(y+1)+'" fill="#d1dce5" font-size="18">'+escape(description)+'</text>');
   y+=rowHeight;
  }
  y+=22;
 }
 const artworkUri=artwork?'data:image/jpeg;base64,'+Buffer.from(artwork).toString('base64'):'';
 const hero=artworkUri?'<image href="'+artworkUri+'" x="58" y="58" width="964" height="184" preserveAspectRatio="xMidYMid slice"/>':'<rect x="58" y="58" width="964" height="184" rx="24" fill="#142a3b" stroke="#52768c" stroke-width="2"/>';
 const svg='<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="'+width+'" height="'+height+'" viewBox="0 0 '+width+' '+height+'"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#07111b"/><stop offset="1" stop-color="#142a3b"/></linearGradient><linearGradient id="accent"><stop stop-color="#55b8dc"/><stop offset="1" stop-color="#b0e5f3"/></linearGradient><pattern id="grid" width="44" height="44" patternUnits="userSpaceOnUse"><path d="M44 0H0V44" fill="none" stroke="#b8d8e8" stroke-opacity=".055"/></pattern></defs><rect width="100%" height="100%" fill="url(#bg)"/><rect width="100%" height="100%" fill="url(#grid)"/><rect x="28" y="28" width="'+(width-56)+'" height="'+(height-56)+'" rx="30" fill="none" stroke="#34536a" stroke-width="2"/>'+hero+'<rect x="58" y="58" width="964" height="184" rx="24" fill="#07111b" fill-opacity=".62" stroke="#52768c" stroke-width="2"/><rect x="58" y="58" width="12" height="184" rx="6" fill="url(#accent)"/><text x="96" y="112" fill="#8bd7f0" font-size="19" letter-spacing="5" font-weight="700">RAYMON STUDIO • WHATSAPP</text><text x="96" y="180" fill="#f4f8fb" font-size="58" font-weight="800">'+escape(name)+'</text><text x="98" y="218" fill="#bdccd7" font-size="22">Your WhatsApp command centre • AI powered by '+escape(aiName)+'</text>'+parts.join('')+'<text x="88" y="'+(height-66)+'" fill="#8ca4b6" font-size="18" letter-spacing="2">POWERED BY HITMAN • RAYMON STUDIO</text><text x="990" y="'+(height-66)+'" text-anchor="end" fill="#8bd7f0" font-size="18">V2.0</text></svg>';
 return sharp(Buffer.from(svg),{limitInputPixels:100000000}).png({compressionLevel:9}).toBuffer();
}
module.exports={renderV2Menu};
