'use strict';
const config=require('./config');
const {RaymonV2Bot}=require('./lib/bot');
async function main(){const bot=new RaymonV2Bot(config);await bot.start();const stop=async()=>{await bot.stop();process.exit(0);};process.once('SIGINT',stop);process.once('SIGTERM',stop);}
if(require.main===module)main().catch(e=>{console.error('RAYMON V2 startup failed:',e.message);process.exitCode=1;});
module.exports={main};
