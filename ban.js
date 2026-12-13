'use strict';
const $=id=>document.getElementById(id);
let credentials=null,notice=null,timer=null;
async function api(path,data){
 const response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify(data)});
 const result=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(result.error||'Request failed. Try again.');
 return result;
}
function date(value){return value?new Date(value).toLocaleString():'—';}
function render(value){
 notice=value;
 $('login').style.display='none';$('notice').style.display='block';
 $('ban-type').textContent=value.type==='temporary'?'Temporary restriction':'Permanent restriction';
 $('ban-reason').textContent=value.reason;
 $('case-id').textContent=value.caseId;
 $('issued').textContent=date(value.issuedAt);
 $('expiry-row').style.display=value.expiresAt?'flex':'none';
 const appeal=value.appeal;
 $('appeal-status').innerHTML=appeal?'<span class="status"></span>':'<span class="status">No appeal submitted</span>';
 if(appeal){$('appeal-status').querySelector('.status').textContent=appeal.status.replaceAll('_',' ');$('appeal-message').value=appeal.message||'';}
 $('review-response-row').style.display=appeal?.response?'flex':'none';
 $('review-response').textContent=appeal?.response||'';
 $('appeal').style.display=appeal&&['submitted','under_review'].includes(appeal.status)?'none':'block';
 $('submit-appeal').textContent=appeal?.status==='more_info'?'Send requested information':'Request a Review';
 $('appeal-message').placeholder=appeal?.status==='more_info'?'Add the information requested by the review team.':'Explain why you believe this restriction should be reviewed.';
 if(value.expiresAt){
  const update=()=>{const ms=Math.max(0,value.expiresAt-Date.now());const hours=Math.floor(ms/3600000),minutes=Math.floor(ms%3600000/60000);$('remaining').textContent=ms?'~ '+hours+'h '+minutes+'m':'Expired — refresh to check access';};
  update();clearInterval(timer);timer=setInterval(update,30000);
 }
}
$('login-form').addEventListener('submit',async event=>{
 event.preventDefault();const button=event.submitter;button.disabled=true;$('message').textContent='Verifying account…';
 credentials={email:$('email').value.trim(),password:$('password').value};
 try{const result=await api('/api/appeals/login',credentials);render(result.notice);$('message').textContent='Case details loaded.';}
 catch(error){$('message').textContent=error.message;credentials=null;}
 finally{button.disabled=false;}
});
$('submit-appeal').addEventListener('click',async()=>{
 if(!credentials)return;$('submit-appeal').disabled=true;$('message').textContent='Submitting appeal…';
 try{const followUp=notice.appeal?.status==='more_info';const result=await api(followUp?'/api/appeals/respond':'/api/appeals',{...credentials,message:$('appeal-message').value});$('message').textContent=(followUp?'Additional information sent.':'Appeal submitted.')+' Case '+result.caseId+'.';render({...notice,appeal:{status:'submitted',message:$('appeal-message').value}});}
 catch(error){$('message').textContent=error.message;}
 finally{$('submit-appeal').disabled=false;}
});
