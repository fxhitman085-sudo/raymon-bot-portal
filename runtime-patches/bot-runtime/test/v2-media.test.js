'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const commands=require('../commands/v2-media');
test('V2 downloader accepts only public HTTPS TikTok and Instagram links',()=>{
 assert.equal(commands.detectLink('https://www.tiktok.com/@creator/video/123').platform,'TikTok');
 assert.equal(commands.detectLink('https://www.instagram.com/reel/ABC/').platform,'Instagram');
 assert.equal(commands.detectLink('https://instagr.am/p/ABC/').platform,'Instagram');
 assert.equal(commands.detectLink('http://instagram.com/reel/ABC/'),null);
 assert.equal(commands.detectLink('https://instagram.com.evil.example/reel/ABC/'),null);
 assert.equal(commands.detectLink('https://example.com/video'),null);
});
test('V2 downloader command advertises the dot-prefix format',()=>{
 const download=commands.find(command=>command.name==='download');
 assert.ok(download.usage.startsWith('.download'));
});
