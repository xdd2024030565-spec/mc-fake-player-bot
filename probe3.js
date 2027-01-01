const mineflayer=require('mineflayer')
const servers=['mc.yunqigu.de','mc.myth.lv','bakapotato.com']
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function probe(host){return new Promise(res=>{const bot=mineflayer.createBot({host,port:25565,username:'PorterFakeTest4',auth:'offline',version:false})
 let done=false;const fin=r=>{if(done)return;done=true;try{bot.quit()}catch{};res(host+' '+r)}
 bot.on('spawn',async()=>{await sleep(3000);fin('SPAWN '+bot.entity.position+' '+bot.game.gameMode)})
 bot.on('kicked',r=>fin('KICKED '+JSON.stringify(r).slice(0,200)))
 bot.on('error',e=>fin('ERROR '+e.message))
 bot.on('message',m=>{const t=m.toString();if(/register|login|注册|登录|\/reg/i.test(t))console.log(host,'MSG',t.slice(0,150))})
 setTimeout(()=>fin('TIMEOUT'),35000)})}
;(async()=>{for(const h of servers){console.log(await probe(h));await sleep(3000)}process.exit(0)})()
