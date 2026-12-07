'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
class Storage{
 constructor(dir){this.dir=dir;this.file=path.join(dir,'state.json');this.state={groups:{}};}
 async open(){await fs.mkdir(this.dir,{recursive:true,mode:0o700});try{this.state=JSON.parse(await fs.readFile(this.file,'utf8'));}catch{}return this;}
 async save(){const tmp=this.file+'.tmp';await fs.writeFile(tmp,JSON.stringify(this.state),'utf8');await fs.rename(tmp,this.file);}
 async warn(group,user){const list=this.state.groups[group]||{};const count=(Number(list[user])||0)+1;list[user]=count;this.state.groups[group]=list;await this.save();return count;}
 async clear(group,user){if(this.state.groups[group]){delete this.state.groups[group][user];await this.save();}}
 async count(group,user){return Number(this.state.groups[group]?.[user])||0;}
}
module.exports={Storage};
