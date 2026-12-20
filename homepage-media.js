'use strict';
(()=>{
 const $=id=>document.getElementById(id),api='/api/owner/homepage-media';
 const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const id=()=>crypto.randomUUID(),fmt=bytes=>bytes>1048576?(bytes/1048576).toFixed(1)+' MB':Math.max(1,Math.round(bytes/1024))+' KB';
 let state={campaigns:[],library:[]},active=null,selected=0,dirty=false,dragIndex=null;
 const el=(tag,attrs={},content='')=>{const n=document.createElement(tag);Object.entries(attrs).forEach(([k,v])=>{if(k==='class')n.className=v;else if(k==='text')n.textContent=v;else n.setAttribute(k,v)});if(content)n.innerHTML=content;return n};
 const localInput=iso=>{if(!iso)return '';const d=new Date(iso);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)};
 const fromLocal=value=>value?new Date(value).toISOString():null;
 async function call(path,options){const r=await fetch(path,{credentials:'same-origin',cache:'no-store',...options});let data={};try{data=await r.json()}catch{}if(!r.ok)throw Error(data.error||'Request failed.');return data}
 function blank(){return {id:id(),name:'New campaign',status:'draft',startsAt:null,endsAt:null,settings:{sound:false,loop:true,transition:'fade',interval:8},items:[],views:0};}
 async function load(){const data=await call(api);state=data;render();}
 function saveModel(){if(!active)active=blank();active.name=$('hm-name').value.trim()||'Untitled campaign';active.startsAt=fromLocal($('hm-start').value);active.endsAt=fromLocal($('hm-end').value);active.settings.sound=$('hm-sound').checked;active.settings.loop=$('hm-loop').checked;active.settings.transition=$('hm-transition').value;active.settings.interval=Number($('hm-interval').value)||8;}
 function render(){
  const host=$('homepage-media-studio');if(!host)return;host.replaceChildren();
  const head=el('div',{class:'hm-toolbar'});head.append(el('div',{},'<strong>Campaign workspace</strong><p class="small muted">Build, preview, schedule and publish homepage media.</p>'));
  const create=el('button',{type:'button',class:'button primary',text:'+ New campaign'});create.onclick=()=>{active=blank();selected=0;dirty=true;render();};head.append(create);host.append(head);
  const grid=el('div',{class:'hm-layout'}),left=el('section',{class:'hm-panel'}),right=el('section',{class:'hm-panel'});left.append(el('h3',{text:'Saved campaigns'}));
  if(!state.campaigns.length)left.append(el('p',{class:'small muted',text:'No campaigns yet. Create your first one.'}));
  state.campaigns.forEach(c=>{const b=el('button',{type:'button',class:'hm-campaign'+(active?.id===c.id?' selected':'')});b.append(el('strong',{text:c.name}),el('small',{text:(c.status==='published'?'Published':'Draft')+' · '+c.items.length+' media · '+(c.views||0)+' views'}));b.onclick=()=>{active=structuredClone(c);selected=0;dirty=false;render();};left.append(b);});
  if(!active)active=blank();
  const name=el('input',{id:'hm-name',maxlength:'80',value:active.name||''});
  const start=el('input',{id:'hm-start',type:'datetime-local',value:localInput(active.startsAt)});
  const end=el('input',{id:'hm-end',type:'datetime-local',value:localInput(active.endsAt)});
  const sound=el('input',{id:'hm-sound',type:'checkbox'});sound.checked=!!active.settings?.sound;
  const loop=el('input',{id:'hm-loop',type:'checkbox'});loop.checked=active.settings?.loop!==false;
  const transition=el('select',{id:'hm-transition'});[['fade','Fade'],['slide','Slide'],['zoom','Zoom'],['dissolve','Cross dissolve']].forEach(([v,t])=>transition.add(new Option(t,v)));transition.value=active.settings?.transition||'fade';
  const interval=el('input',{id:'hm-interval',type:'number',min:'2',max:'60',value:active.settings?.interval||8});
  const field=(label,input)=>{const l=el('label',{class:'hm-field'});l.append(el('span',{text:label}),input);return l;};
  right.append(el('h3',{text:'Campaign settings'}),field('Campaign name',name));
  const dates=el('div',{class:'hm-two'});dates.append(field('Publish from (Nigeria local time)',start),field('Unpublish at (optional)',end));right.append(dates);
  const toggles=el('div',{class:'hm-toggle-row'});const soundLabel=el('label');soundLabel.append(sound,el('span',{text:'Global sound'}));const loopLabel=el('label');loopLabel.append(loop,el('span',{text:'Loop campaign'}));toggles.append(soundLabel,loopLabel);right.append(toggles);
  const settings=el('div',{class:'hm-two'});settings.append(field('Default transition',transition),field('Image / item duration (seconds)',interval));right.append(settings);
  right.append(el('div',{class:'hm-section-head'},'<h3>Media sequence</h3><span class="small muted">Drag items to reorder</span>'));
  const upload=el('input',{type:'file',accept:'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm',multiple:'',class:'hm-upload'});const uploadLabel=el('label',{class:'button subtle hm-upload-label',text:'＋ Upload images / videos'});uploadLabel.append(upload);right.append(uploadLabel);
  const list=el('div',{class:'hm-media-list'});active.items.forEach((item,i)=>{const media=state.library.find(m=>m.id===item.mediaId);const row=el('div',{class:'hm-media-row'+(i===selected?' selected':'') ,draggable:'true'});row.dataset.index=i;row.append(el('span',{class:'hm-grip',text:'⠿'}));if(media){const thumb=el(media.type==='video'?'video':'img',{class:'hm-thumb',src:media.url,muted:'',playsinline:'',preload:'metadata'});row.append(thumb);}const info=el('span',{class:'hm-media-info'});info.append(el('strong',{text:media?.name||'Missing media'}),el('small',{text:(media?.type||'media')+' · '+fmt(media?.size||0)}));row.append(info);const remove=el('button',{type:'button',class:'hm-remove',text:'×','aria-label':'Remove from campaign'});remove.onclick=e=>{e.stopPropagation();active.items.splice(i,1);selected=Math.max(0,Math.min(selected,active.items.length-1));render();};row.append(remove);row.onclick=()=>{saveModel();selected=i;render();};row.addEventListener('dragstart',()=>{dragIndex=i;row.classList.add('dragging');});row.addEventListener('dragover',e=>e.preventDefault());row.addEventListener('drop',e=>{e.preventDefault();if(dragIndex===null||dragIndex===i)return;const [m]=active.items.splice(dragIndex,1);active.items.splice(i,0,m);selected=i;dragIndex=null;render();});row.addEventListener('dragend',()=>{dragIndex=null;row.classList.remove('dragging');});list.append(row);});
  right.append(list);
  upload.onchange=async()=>{if(!upload.files.length)return;uploadLabel.textContent='Uploading…';try{for(const file of upload.files){const data=await call(api+'/upload',{method:'POST',headers:{'Content-Type':file.type,'X-File-Name':encodeURIComponent(file.name)},body:file});state.library.unshift(data.item);active.items.push({mediaId:data.item.id,duration:active.settings.interval||8,transition:active.settings.transition||'fade',overlays:[]});}selected=active.items.length-1;dirty=true;render();}catch(e){alert(e.message);}finally{uploadLabel.textContent='＋ Upload images / videos';}};
  const selectedItem=active.items[selected],media=selectedItem&&state.library.find(m=>m.id===selectedItem.mediaId);
  if(selectedItem&&media){
   right.append(el('div',{class:'hm-section-head'},'<h3>Selected media</h3><span class="small muted">'+esc(media.name)+'</span>'));
   const preview=el('div',{class:'hm-preview'});const visual=el(media.type==='video'?'video':'img',{src:media.url,controls:media.type==='video'?'':'',muted:'',playsinline:'',preload:'metadata'});if(media.type==='video')visual.controls=true;preview.append(visual);
   selectedItem.overlays=selectedItem.overlays||[];
   selectedItem.overlays.forEach((layer,idx)=>{const chip=el('div',{class:'hm-layer-chip'});chip.append(el('span',{text:layer.text}),el('button',{type:'button',text:'×'}));chip.lastChild.onclick=()=>{selectedItem.overlays.splice(idx,1);render();};preview.append(chip);});right.append(preview);
   const timing=el('input',{type:'number',min:'2',max:'300',value:selectedItem.duration||12});timing.onchange=()=>{selectedItem.duration=Number(timing.value)||12;};right.append(field('How long this item appears (seconds)',timing));
   right.append(el('h3',{text:'CapCut-style text layers'}));
   const layerForm=el('div',{class:'hm-layer-form'}),textInput=el('textarea',{rows:'2',maxlength:'180',placeholder:'Type your text…'}),font=el('select'),anim=el('select'),color=el('input',{type:'color',value:'#ffffff'}),position=el('select'),from=el('input',{type:'number',min:'0',value:'0'}),to=el('input',{type:'number',min:'0',value:String(selectedItem.duration||12)});
   [['system','Modern'],['serif','Serif'],['mono','Monospace'],['display','Display'],['rounded','Rounded']].forEach(([v,t])=>font.add(new Option(t,v)));
   [['fade-up','Fade up'],['slide-left','Slide in'],['zoom-in','Zoom in'],['typewriter','Typewriter'],['blur-in','Blur in'],['bounce','Bounce'],['none','None']].forEach(([v,t])=>anim.add(new Option(t,v)));
   [['bottom','Bottom'],['center','Center'],['top','Top']].forEach(([v,t])=>position.add(new Option(t,v)));
   layerForm.append(field('Text',textInput),field('Font',font),field('Animation',anim),field('Colour',color),field('Position',position));
   const timingFields=el('div',{class:'hm-two'});timingFields.append(field('Show from (seconds)',from),field('Show until (seconds)',to));layerForm.append(timingFields);
   const add=el('button',{type:'button',class:'button subtle',text:'＋ Add text layer'});add.onclick=()=>{if(!textInput.value.trim())return alert('Enter some text first.');selectedItem.overlays.push({id:id(),text:textInput.value.trim(),font:font.value,animation:anim.value,color:color.value,position:position.value,start:Number(from.value)||0,end:Number(to.value)||Number(selectedItem.duration)||12});render();};layerForm.append(add);right.append(layerForm);
  }
  const actions=el('div',{class:'hm-actions'}),save=el('button',{type:'button',class:'button subtle',text:'Save draft'}),publish=el('button',{type:'button',class:'button primary',text:'Publish campaign'}),del=el('button',{type:'button',class:'button quiet',text:'Delete campaign'});
  const persist=async(action)=>{saveModel();if(!active.items.length)throw Error('Upload at least one image or video.');const payload={action,campaign:active};await call(api,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});await load();active=structuredClone(state.campaigns.find(c=>c.id===active.id)||active);alert(action==='publish'?'Campaign saved. It will appear at its scheduled time.':'Draft saved.');};
  save.onclick=()=>persist('save').catch(e=>alert(e.message));publish.onclick=()=>persist('publish').catch(e=>alert(e.message));del.onclick=async()=>{if(!confirm('Delete this campaign? Uploaded files stay in your media library.'))return;await call(api,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'delete',campaignId:active.id})});active=null;await load();};
  actions.append(save,publish,del);right.append(actions);
  if(state.library.length){const library=el('details',{class:'hm-library'});library.append(el('summary',{text:'Media library · '+state.library.length+' files'}));state.library.forEach(item=>{const row=el('div',{class:'hm-library-row'});row.append(el('span',{text:item.name+' · '+fmt(item.size)}));const add=el('button',{type:'button',class:'button quiet',text:'Add'});add.onclick=()=>{active.items.push({mediaId:item.id,duration:active.settings.interval||8,transition:active.settings.transition||'fade',overlays:[]});selected=active.items.length-1;render();};row.append(add);library.append(row);});right.append(library);}
  grid.append(left,right);host.append(grid);
 }
 function start(){const panel=$('founder-homepage-media-panel');if(!panel)return;panel.addEventListener('toggle',()=>{if(panel.open)load().catch(e=>{const h=$('homepage-media-studio');if(h)h.textContent=e.message;});});}
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
 async function publicMedia(){
  const section=$('public-homepage-media'),stage=$('raymon-featured-stage'),overlay=$('raymon-featured-overlays'),soundButton=$('raymon-media-enable-sound');if(!section||!stage)return;
  try{const {campaign}=await call('/api/homepage-media');if(!campaign||!campaign.items?.length)return;section.hidden=false;call('/api/homepage-media/view',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({campaignId:campaign.id})}).catch(()=>{});
   let index=0,timer=null,activeVideo=null,activeLayers=[];
   const show=async()=>{const item=campaign.items[index];if(!item)return;stage.replaceChildren();overlay.replaceChildren();if(activeVideo){activeVideo.pause();activeVideo=null;}
    const media=el(item.type==='video'?'video':'img',{class:'raymon-media-layer','data-transition':item.transition||campaign.settings.transition||'fade',src:item.url});
    if(item.type==='video'){media.autoplay=true;media.loop=true;media.muted=!campaign.settings.sound;media.playsInline=true;media.preload='auto';activeVideo=media;}else{media.alt=item.name||'RAYMON featured media';}
    stage.append(media);requestAnimationFrame(()=>media.classList.add('is-active'));
    activeLayers=(item.overlays||[]).filter(layer=>layer.text);const paint=()=>{overlay.replaceChildren();const seconds=item.type==='video'?(media.currentTime||0):((Date.now()-startedAt)/1000);activeLayers.filter(layer=>seconds>=layer.start&&seconds<=layer.end).forEach(layer=>{const node=el('div',{class:'raymon-media-text','data-font':layer.font,'data-animation':layer.animation,'data-position':layer.position});node.textContent=layer.text;node.style.color=layer.color;node.style.fontSize='clamp(1.3rem,4vw,3.4rem)';overlay.append(node);});};
    let startedAt=Date.now();paint();const tick=setInterval(paint,250);setTimeout(()=>clearInterval(tick),Math.max(3000,(item.duration||8)*1000));
    if(item.type==='video'){try{await media.play();soundButton.hidden=true;}catch{media.muted=true;await media.play().catch(()=>{});if(campaign.settings.sound){soundButton.hidden=false;soundButton.onclick=()=>{media.muted=false;soundButton.hidden=true;media.play().catch(()=>{});};}}}
    clearTimeout(timer);timer=setTimeout(()=>{index=(index+1)%campaign.items.length;if(index===0&&!campaign.settings.loop){stage.replaceChildren();overlay.replaceChildren();return;}show();},Math.max(2,Number(item.duration)||Number(campaign.settings.interval)||8)*1000);
   };show();
  }catch{}
 }
 publicMedia();
})();