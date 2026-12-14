'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Store}=require('./store');
const {createServer}=require('./server');

test('RAYMON passkey routes initialize safely, expose no credential secrets, and keep password fallback',async t=>{
  const store=new Store(':memory:');
  const origin='http://localhost:3000';
  const member=store.register({email:'passkey.member@example.com',name:'Passkey Member',digest:'test-only-digest'});
  const session='passkey-test-session';
  store.putSession(member.id,session);
  const server=createServer({store,origin,workerToken:'passkey-test-worker-token-1234567890'});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    store.db.close();
  });
  const root='http://127.0.0.1:'+server.address().port;
  const get=route=>fetch(root+route,{headers:{cookie:'raymon='+session}});
  const post=(route,data,cookie=true)=>fetch(root+route,{
    method:'POST',headers:{origin,'Content-Type':'application/json',...(cookie?{cookie:'raymon='+session}:{})},
    body:JSON.stringify(data)
  });
  const listing=await get('/api/auth/passkeys');
  assert.equal(listing.status,200);
  assert.deepEqual((await listing.json()).passkeys,[]);
  const availability=await post('/api/auth/passkey/availability',{email:member.email},false);
  assert.equal(availability.status,200);
  assert.equal((await availability.json()).available,false);
  const options=await post('/api/auth/passkey/login/options',{email:member.email},false);
  assert.equal(options.status,404);
  const noPassword=await post('/api/auth/passkey/register/options',{password:'incorrect'});
  assert.equal(noPassword.status,401);
  const noSession=await post('/api/auth/passkey/register/options',{password:'anything'},false);
  assert.equal(noSession.status,401);
  assert.ok(store.get("SELECT name FROM sqlite_master WHERE type='table' AND name='raymon_passkeys'"));
});
