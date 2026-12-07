'use strict';
const path=require('node:path');
require('dotenv').config();
const digits=value=>String(value||'').replace(/\D/g,'');
module.exports=Object.freeze({
 name:process.env.BOT_DISPLAY_NAME||'RAYMON V2',prefix:process.env.BOT_PREFIX||',',
 aiName:process.env.AI_NAME||'Zimmy',ownerNumber:digits(process.env.OWNER_NUMBER),pairingNumber:digits(process.env.PAIRING_NUMBER),
 groqApiKey:process.env.GROQ_API_KEY||'',groqModel:process.env.GROQ_MODEL||'llama-3.3-70b-versatile',
 dataDir:path.resolve(process.env.DATA_DIR||'./data'),authDir:path.resolve(process.env.AUTH_DIR||'./data/auth-v2'),
 tempDir:path.resolve(process.env.TEMP_DIR||'./tmp'),logLevel:process.env.LOG_LEVEL||'info',maxMediaBytes:50*1024*1024
});
