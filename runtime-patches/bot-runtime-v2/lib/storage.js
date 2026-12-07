'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');

class Storage{
 constructor(dir){
  this.dir=dir;
  this.file=path.join(dir,'state.json');
  this.state={groups:{}};
  this.writeQueue=Promise.resolve();
 }
 async open(){
  await fs.mkdir(this.dir,{recursive:true,mode:0o700});
  try{
   const saved=JSON.parse(await fs.readFile(this.file,'utf8'));
   if(saved&&typeof saved==='object'&&saved.groups&&typeof saved.groups==='object')this.state=saved;
  }catch(error){
   if(error.code!=='ENOENT')throw new Error('V2 state file is invalid; refusing to overwrite it.');
  }
  return this;
 }
 async save(){
  const tmp=this.file+'.'+process.pid+'.tmp';
  await fs.writeFile(tmp,JSON.stringify(this.state),{encoding:'utf8',mode:0o600});
  await fs.rename(tmp,this.file);
 }
 mutate(fn){
  const run=this.writeQueue.then(async()=>{const result=await fn();await this.save();return result;});
  this.writeQueue=run.catch(()=>{});
  return run;
 }
 async warn(group,user){
  return this.mutate(()=>{
   const list=this.state.groups[group]||(this.state.groups[group]={});
   const count=(Number(list[user])||0)+1;
   list[user]=count;
   return count;
  });
 }
 async clear(group,user){
  return this.mutate(()=>{
   if(this.state.groups[group])delete this.state.groups[group][user];
  });
 }
 async count(group,user){
  await this.writeQueue;
  return Number(this.state.groups[group]?.[user])||0;
 }
}
module.exports={Storage};
