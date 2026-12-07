'use strict';
const {execFileSync}=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const {gzipSync,gunzipSync}=require('node:zlib');
const portal=path.resolve(__dirname,'..');
const source=process.argv[2];
if(!source)throw Error('Pass the RAYMON V2 checkout path.');
const git=(...args)=>execFileSync('git',['-C',source,...args],{maxBuffer:32*1024*1024});
const commit=git('rev-parse','HEAD').toString().trim();
const label=path.join(portal,'bot-runtime-v2-version.json');
if(fs.existsSync(label)&&JSON.parse(fs.readFileSync(label,'utf8')).commit===commit){console.log('Portal already includes RAYMON V2 '+commit);process.exit(0);}
const files=[];
for(const row of git('ls-tree','-r','-z',commit,'--','config.js','index.js','lib').toString().split('\0').filter(Boolean)){
 const tab=row.indexOf('\t');const [mode,type]=row.slice(0,tab).split(' ');const file=row.slice(tab+1);
 if(!['100644','100755'].includes(mode)||type!=='blob'||!/^[-a-zA-Z0-9_./]+$/.test(file))throw Error('Unexpected V2 runtime file: '+file);
 if(file==='config.js'||file==='index.js'||/^lib\/.*\.(?:js|json)$/.test(file))files.push(file);
}
for(const file of ['config.js','index.js','lib/bot.js','lib/ai.js','lib/storage.js'])if(!files.includes(file))throw Error('V2 source is missing '+file);
const archive=gzipSync(git('archive','--format=tar',commit,'--',...files),{level:9});
if(!gunzipSync(archive).length)throw Error('V2 runtime archive is empty.');
fs.writeFileSync(path.join(portal,'bot-runtime-v2.tar.gz'),archive);
fs.writeFileSync(label,JSON.stringify({repository:'variefx-alt/raymon-v2-bot',commit},null,2)+'\n');
console.log('Packaged RAYMON V2 source at '+commit);
