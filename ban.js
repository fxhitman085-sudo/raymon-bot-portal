'use strict';
const $=id=>document.getElementById(id);
let notice=null,timer=null;
async function api(path,data){
 const response=await fetch(path,{method:data?'POST':'GET',headers:data?{'Content-Type':'application/json'}:{},credentials:'same-origin',cache:'no-store',body:data?JSON.stringify(data):undefined});
 const result=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(result.error||'Request failed. Try again.');
 return result;
}
function date(value){return value?new Date(value).toLocaleString():'—';}
function render(value){
 notice=value;
 $('ban-type').textContent=value.type==='temporary'?'Temporary restriction':'Permanent restriction';
 $('ban-reason').textContent=value.reason||'—';
 $('case-id').textContent=value.caseId||'—';
 $('issued').textContent=date(value.issuedAt);
 $('expiry-row').style.display=value.expiresAt?'grid':'none';
 const appeal=value.appeal;
 $('appeal-status').innerHTML=appeal?'<span class="status"></span>':'<span class="status">No appeal submitted</span>';
 if(appeal){$('appeal-status').querySelector('.status').textContent=String(appeal.status||'submitted').replaceAll('_',' ');$('appeal-message').value=appeal.message||'';}
 $('review-response-row').style.display=appeal?.response?'grid':'none';
 $('review-response').textContent=appeal?.response||'';
 $('appeal').style.display=appeal&&['submitted','under_review'].includes(appeal.status)?'none':'block';
 $('submit-appeal').textContent=appeal?.status==='more_info'?'Send requested information':'Request a Review';
 $('appeal-message').placeholder=appeal?.status==='more_info'?'Add the information requested by the review team.':'Explain why you believe this restriction should be reviewed.';
 if(value.expiresAt){
  const update=()=>{const ms=Math.max(0,value.expiresAt-Date.now()),hours=Math.floor(ms/3600000),minutes=Math.floor(ms%3600000/60000);$('remaining').textContent=ms?'~ '+hours+'h '+minutes+'m':'Expired — refresh to check access';};
  update();clearInterval(timer);timer=setInterval(update,30000);
 }
 $('message').textContent='Ban notice loaded.';
}
$('submit-appeal').addEventListener('click',async()=>{
 const button=$('submit-appeal');button.disabled=true;$('message').textContent='Submitting appeal…';
 try{
  const followUp=notice?.appeal?.status==='more_info';
  const result=await api(followUp?'/api/appeals/respond':'/api/appeals',{message:$('appeal-message').value});
  $('message').textContent=(followUp?'Additional information sent.':'Appeal submitted.')+' Case '+result.caseId+'.';
  render({...notice,appeal:{status:'submitted',message:$('appeal-message').value}});
 }catch(error){$('message').textContent=error.message;}
 finally{button.disabled=false;}
});
(async()=>{
 try{const result=await api('/api/ban/notice');render(result.notice);}
 catch(error){$('message').textContent=error.message+' Return to the portal and sign in to the banned account again.';}
})();
