const fs=require('fs');const mineflayer=require('mineflayer');const {pathfinder,goals}=require('mineflayer-pathfinder')
const PW=(fs.existsSync('.test-account-notty.txt')?fs.readFileSync('.test-account-notty.txt','utf8').trim():(fs.writeFileSync('.test-account-notty.txt',require('crypto').randomBytes(12).toString('hex')),fs.readFileSync('.test-account-notty.txt','utf8').trim()))
const bot=mineflayer.createBot({host:'play.nottysmp.fun',port:25565,username:'PorterFakeTest3',auth:'offline',version:false})
bot.loadPlugin(pathfinder)
let sent=false;const sleep=ms=>new Promise(r=>setTimeout(r,ms))
bot.on('message',m=>{const t=m.toString();if(/register|login/.test(t)&&!sent){sent=true;setTimeout(()=>bot.chat(t.includes('register')?'/register '+PW+' '+PW:'/login '+PW),500)}else if(/rtp|wild|teleport|unknown|survival|claim/i.test(t))console.log('MSG',t.slice(0,180))})
bot.on('kicked',r=>console.log('KICKED',String(r).slice(0,200)))
const logCount=()=>bot.inventory.items().filter(i=>/_log$/.test(i.name)).reduce((s,i)=>s+i.count,0)
bot.once('spawn',async()=>{await sleep(6000);console.log('spawn',bot.entity.position,bot.game.gameMode)
 for(const cmd of ['/rtp']){console.log('try',cmd);bot.chat(cmd);await sleep(9000);console.log('pos',bot.entity.position,bot.game.gameMode,'window',bot.currentWindow?.title)
  if(bot.currentWindow)console.log('slots',bot.currentWindow.slots.filter(Boolean).map(i=>i.slot+':'+i.name).join(' '))
  if(bot.currentWindow){const it=bot.currentWindow.slots.find(i=>i&&i.name==='grass_block');if(it){await bot.clickWindow(it.slot,0,0);await sleep(10000);console.log('after click',bot.entity.position,bot.game.gameMode)}}}
 const logs=bot.findBlocks({matching:b=>/_log$/.test(b.name),maxDistance:48,count:20});console.log('logs48',logs.length,'mode',bot.game.gameMode)
 const before=logCount()
 for(const spot of logs.slice(0,8)){
  try{await Promise.race([bot.pathfinder.goto(new goals.GoalNear(spot.x,spot.y,spot.z,3)),sleep(25000)])}catch(e){}
  const block=bot.blockAt(spot);if(!block||!bot.canDigBlock(block))continue
  await bot.unequip('hand').catch(()=>{})
  try{await bot.dig(block)}catch(e){console.log('dig fail',e.message);continue}
  await sleep(400);if(bot.blockAt(spot)?.name===block.name){console.log('protected',spot);continue}
  console.log('dug real',block.name,spot,'inv',logCount())
  const drop=Object.values(bot.entities).find(e=>e&&e.name==='item'&&e.position&&e.position.distanceTo(spot)<=6)
  console.log('drop',drop?drop.position:'none')
  const target=drop?drop.position:spot.offset(0.5,0.5,0.5)
  try{await Promise.race([bot.pathfinder.goto(new goals.GoalNear(target.x,target.y,target.z,1)),sleep(20000)])}catch(e){}
  await bot.lookAt(target,true).catch(()=>{});bot.setControlState('forward',true);bot.setControlState('jump',true);await sleep(1200);bot.clearControlStates();await sleep(800)
  console.log('after pickup inv',logCount())
  if(logCount()>before){console.log('PICKUP_OK');break}
 }
 console.log('RESULT',logCount(),'before',before);bot.quit();setTimeout(()=>process.exit(0),1000)})
setTimeout(()=>process.exit(0),300000)
