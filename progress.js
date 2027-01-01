const fs=require('fs');const mineflayer=require('mineflayer');const {pathfinder,Movements,goals}=require('mineflayer-pathfinder')
const PW=fs.readFileSync('.test-account-notty.txt','utf8').trim()
const bot=mineflayer.createBot({host:'play.nottysmp.fun',port:25565,username:'PorterFakeTest3',auth:'offline',version:false})
bot.loadPlugin(pathfinder)
let sent=false;const sleep=ms=>new Promise(r=>setTimeout(r,ms))
bot.on('message',m=>{const t=m.toString();if(!sent&&/register|login/.test(t)){sent=true;setTimeout(()=>bot.chat(t.includes('register')?'/register '+PW+' '+PW:'/login '+PW),500)}else if(/home|teleport|claim|cooldown|wait/i.test(t))console.log('MSG',t.slice(0,160))})
bot.on('kicked',r=>console.log('KICKED',String(r).slice(0,200)))
bot.on('death',()=>console.log('DIED',bot.entity.position))
const count=n=>bot.inventory.items().filter(i=>n.test(i.name)).reduce((s,i)=>s+i.count,0)
const inv=()=>bot.inventory.items().map(i=>i.name+'x'+i.count).join(',')
function stage(name,ok,extra=''){console.log('STAGE',name,ok?'PASS':'FAIL',extra)}
async function gotoNear(pos,range=2,ms=30000){try{await Promise.race([bot.pathfinder.goto(new goals.GoalNear(pos.x,pos.y,pos.z,range)),sleep(ms)])}catch(e){}}
async function pickupNear(spot){await sleep(400);const drop=Object.values(bot.entities).find(e=>e&&e.name==='item'&&e.position&&e.position.distanceTo(spot)<=6);const t=drop?drop.position:spot.offset(0.5,0.5,0.5);await gotoNear(t,1,15000);await bot.lookAt(t,true).catch(()=>{});bot.setControlState('forward',true);bot.setControlState('jump',true);await sleep(1000);bot.clearControlStates();await sleep(500)}
async function mineBlocks(re,n,maxDist=48){let got=0;const before=count(re)
 for(let tries=0;tries<30&&count(re)-before<n;tries++){const spots=bot.findBlocks({matching:b=>re.test(b.name),maxDistance:maxDist,count:20});if(!spots.length){console.log('none found',re);break}
  let progressed=false
  for(const spot of spots.slice(0,10)){await gotoNear(spot,3);const block=bot.blockAt(spot);if(!block||!bot.canDigBlock(block))continue
   const tool=bot.pathfinder.bestHarvestTool(block);if(tool)await bot.equip(tool,'hand').catch(()=>{})
   try{await bot.dig(block)}catch(e){continue}
   await sleep(350);if(bot.blockAt(spot)?.name===block.name)continue
   await pickupNear(spot);progressed=true;break}
  if(!progressed){console.log('no progress',re);break}}
 return count(re)-before}
async function craftItem(name,n=1){const id=bot.registry.itemsByName[name]?.id;if(!id){console.log('no item',name);return false}
 const table=bot.findBlock({matching:bot.registry.blocksByName.crafting_table.id,maxDistance:6})
 const recipes=bot.recipesFor(id,null,1,table||null);if(!recipes.length){console.log('no recipe',name,'table',!!table);return false}
 try{await bot.craft(recipes[0],n,table||null);console.log('crafted',name,'x',n,'inv',count(new RegExp('^'+name+'$')));return true}catch(e){console.log('craft fail',name,e.message);return false}}
async function place(name){const item=bot.inventory.items().find(i=>i.name===name);if(!item)return false
 const p=bot.entity.position.floored();for(const off of [[1,0,0],[-1,0,0],[0,0,1],[0,0,-1],[2,0,0]]){const ref=bot.blockAt(p.offset(off[0],-1,off[2]));const above=bot.blockAt(p.offset(off[0],0,off[2]))
  if(ref&&above&&above.name==='air'){await bot.equip(item,'hand').catch(()=>{});try{await bot.placeBlock(ref,{x:0,y:1,z:0});await sleep(500);console.log('placed',name);return true}catch(e){console.log('place fail',e.message)}}}
 return false}
bot.once('spawn',async()=>{await sleep(6000);console.log('spawn',bot.entity.position,bot.game.gameMode)
 const mv=new Movements(bot);mv.canDig=false;bot.pathfinder.setMovements(mv)
 if(bot.game.gameMode!=='survival'||Math.hypot(bot.entity.position.x,bot.entity.position.z)<100){bot.chat('/rtp');await sleep(4000)
  if(bot.currentWindow){const it=bot.currentWindow.slots.find(i=>i&&i.name==='grass_block');if(it){await bot.clickWindow(it.slot,0,0);await sleep(10000)}}}
 console.log('wild',bot.entity.position,bot.game.gameMode,'inv',inv())
 stage('rtp_wild',bot.game.gameMode==='survival')
 // sethome
 const homePos=bot.entity.position.clone();bot.chat('/sethome');await sleep(3000)
 await gotoNear(homePos.offset(20,0,0),2,30000);console.log('walked away',bot.entity.position)
 bot.chat('/home');await sleep(8000);const dh=bot.entity.position.distanceTo(homePos);console.log('back home dist',dh.toFixed(1),bot.entity.position)
 stage('sethome_home',dh<10,'dist='+dh.toFixed(1))
 // chop logs
 const logsGot=await mineBlocks(/_log$/,8);stage('chop_logs',logsGot>=4,'got='+logsGot+' inv='+inv())
 // planks/sticks/table
 const logName=bot.inventory.items().find(i=>/_log$/.test(i.name))?.name;const plankName=logName?logName.replace('_log','_planks'):'oak_planks'
 await craftItem(plankName,4);await craftItem('stick',2);await craftItem('crafting_table',1)
 stage('planks_sticks_table',count(/_planks$/)>0&&count(/^stick$/)>0&&count(/^crafting_table$/)>0,inv())
 await place('crafting_table');await sleep(1000)
 await craftItem('wooden_pickaxe',1);stage('wooden_pickaxe',count(/wooden_pickaxe/)>0,inv())
 // stone
 const stoneGot=await mineBlocks(/^(stone|cobblestone)$/,12,32);console.log('stone inv cobble',count(/cobblestone/))
 stage('mine_stone',count(/cobblestone/)>=8,'cobble='+count(/cobblestone/))
 await craftItem('stone_pickaxe',1);await craftItem('stone_sword',1);await craftItem('stone_axe',1);await craftItem('furnace',1)
 stage('stone_tools_furnace',count(/stone_pickaxe/)>0&&count(/furnace/)>0,inv())
 // dig down staircase
 console.log('dig down from',bot.entity.position)
 const mv2=new Movements(bot);mv2.canDig=true;bot.pathfinder.setMovements(mv2)
 const targetY=Math.max(20,Math.floor(bot.entity.position.y)-40)
 try{await Promise.race([bot.pathfinder.goto(new goals.GoalNear(bot.entity.position.x,targetY,bot.entity.position.z,2)),sleep(180000)])}catch(e){console.log('digdown err',e.message)}
 console.log('after digdown',bot.entity.position,'health',bot.health)
 stage('dig_down',bot.entity.position.y<homePos.y-15,'y='+Math.floor(bot.entity.position.y))
 const coalGot=await mineBlocks(/coal_ore/,4,32);stage('mine_coal',count(/coal/)>0,'coal='+count(/coal/))
 const ironGot=await mineBlocks(/iron_ore/,8,48);stage('mine_iron',count(/raw_iron|iron_ore/)>0,'raw_iron='+count(/raw_iron/))
 console.log('FINAL inv',inv(),'pos',bot.entity.position,'health',bot.health)
 bot.quit();setTimeout(()=>process.exit(0),1000)})
setTimeout(()=>{console.log('TIMEOUT FINAL');process.exit(0)},1500000)
