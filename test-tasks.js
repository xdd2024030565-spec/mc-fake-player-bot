// Foreign offline-server task series test (rempolon). No secrets in code:
// password is read from .test-account-rempolon.txt in the codespace only.
const fs = require('fs')
const mineflayer = require('mineflayer')
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder')

const HOST = process.env.TEST_HOST || 'gl.rempolon.eu'
const USER = process.env.TEST_USER || 'PorterFakeTest'
const PW = fs.readFileSync('.test-account-rempolon.txt', 'utf8').trim()

const sleep = ms => new Promise(r => setTimeout(r, ms))
const results = []
function report (name, pass, evidence) {
  results.push({ name, pass })
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name} | ${evidence}`)
}
function withTimeout (p, ms, label) {
  return Promise.race([p, sleep(ms).then(() => { throw new Error(label + ' timeout ' + ms + 'ms') })])
}

const bot = mineflayer.createBot({ host: HOST, port: 25565, username: USER, auth: 'offline', version: false })
bot.loadPlugin(pathfinder)
let loginSent = false
let kicked = null
bot.on('message', m => {
  const t = m.toString()
  if (/\/login/.test(t) && !loginSent) {
    loginSent = true
    console.log('login prompt seen, sending /login')
    setTimeout(() => bot.chat('/login ' + PW), 500)
  }
})
bot.on('kicked', r => { kicked = JSON.stringify(r).slice(0, 300); console.log('KICKED', kicked) })
bot.on('error', e => console.log('ERROR', e.message))
bot.on('windowOpen', w => {
  console.log('WINDOW', JSON.stringify(w.title).slice(0, 120))
  const items = w.slots.filter(Boolean)
  console.log('window items:', items.map(i => i.name).join(','))
  const target = items.find(i => i.name === 'player_head') || items.find(i => /rtp|random|teleport|wild|survival/i.test(i.name + JSON.stringify(i.customName || '')))
  if (target) { console.log('clicking', target.name, 'slot', target.slot); bot.clickWindow(target.slot, 0, 0).catch(e => console.log('click err', e.message)) }
})

function count (re) {
  return bot.inventory.items().filter(i => re.test(i.name)).reduce((s, i) => s + i.count, 0)
}
function state (label) {
  const p = bot.entity.position
  console.log(`${label} pos=(${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)}) health=${bot.health} food=${bot.food} mode=${bot.game.gameMode}`)
}
async function gotoNear (pos, range, timeoutMs) {
  const movements = new Movements(bot)
  movements.canDig = false
  bot.pathfinder.setMovements(movements)
  bot.pathfinder.setGoal(new goals.GoalNear(pos.x, pos.y, pos.z, range))
  try {
    await withTimeout(new Promise((resolve, reject) => {
      const onReach = () => { cleanup(); resolve() }
      const onPath = r => { if (r.status === 'noPath') { cleanup(); reject(new Error('noPath')) } }
      const cleanup = () => { bot.removeListener('goal_reached', onReach); bot.removeListener('path_update', onPath) }
      bot.on('goal_reached', onReach)
      bot.on('path_update', onPath)
    }), timeoutMs, 'goto')
  } finally {
    bot.pathfinder.setGoal(null)
    bot.clearControlStates()
  }
}
async function equipByName (name) {
  const item = bot.inventory.items().find(i => i.name === name)
  if (item) await bot.equip(item, 'hand')
  return !!item
}
async function digBlock (block, timeoutMs = 20000) {
  await bot.lookAt(block.position.offset(0.5, 0.5, 0.5), true)
  await withTimeout(bot.dig(block), timeoutMs, 'dig ' + block.name)
  await sleep(600)
}

async function main () {
  await withTimeout(new Promise(r => bot.once('spawn', r)), 60000, 'spawn')
  await sleep(3000)
  state('SPAWN')
  console.log('version', bot.version, 'loginSent', loginSent)

  // RTP to wilderness (skip if already far from spawn lobby)
  const beforeRtp = bot.entity.position.clone()
  const distSpawn = Math.hypot(beforeRtp.x - 90, beforeRtp.z + 69)
  if (distSpawn > 200) console.log('already in wilderness, skip rtp, distSpawn=' + distSpawn.toFixed(0))
  else bot.chat('/rtp')
  for (let i = 0; i < 15 && bot.entity.position.distanceTo(beforeRtp) < 10; i++) await sleep(1000)
  await sleep(3000)
  const moved = bot.entity.position.distanceTo(beforeRtp)
  state('AFTER_RTP moved=' + moved.toFixed(1))
  const nearPlayers = Object.values(bot.entities).filter(e => e.type === 'player' && e.username !== USER && e.position && e.position.distanceTo(bot.entity.position) < 16).length
  console.log('playersWithin16', nearPlayers)

  const start = bot.entity.position.clone()

  // Task 1: pathfind +X 30
  try {
    const from = bot.entity.position.clone()
    await gotoNear(from.offset(30, 0, 0), 2, 60000)
    const dist = bot.entity.position.distanceTo(from)
    report('task1_pathfind30', dist >= 20, `moved=${dist.toFixed(1)} pos=${bot.entity.position}`)
  } catch (e) { report('task1_pathfind30', false, e.message + ' pos=' + bot.entity.position) }
  state('T1')

  // Task 2: chop 3 logs
  try {
    const before = count(/_log$/)
    let dug = 0
    for (let i = 0; i < 3; i++) {
      const block = bot.findBlock({ matching: b => /_log$/.test(b.name), maxDistance: 64 })
      if (!block) throw new Error('no log within 64')
      console.log('log target', block.name, block.position)
      await gotoNear(block.position, 3, 60000)
      const fresh = bot.blockAt(block.position)
      if (!fresh || !/_log$/.test(fresh.name)) continue
      await equipByName('iron_axe')
      await digBlock(fresh)
      dug++
    }
    await sleep(1000)
    const after = count(/_log$/)
    report('task2_chop3logs', after > before, `dug=${dug} logs ${before}->${after}`)
  } catch (e) { report('task2_chop3logs', false, e.message) }
  state('T2')

  // Task 3: craft planks + sticks
  try {
    const planksBefore = count(/_planks$/)
    const logItem = bot.inventory.items().find(i => /_log$/.test(i.name))
    if (!logItem) throw new Error('no log in inventory')
    const plankName = logItem.name.replace('_log', '_planks')
    const plankId = bot.registry.itemsByName[plankName].id
    const recipes = bot.recipesFor(plankId, null, 1, null)
    if (!recipes.length) throw new Error('no plank recipe')
    await bot.craft(recipes[0], 1, null)
    await sleep(500)
    const stickBefore = count(/^stick$/)
    const stickId = bot.registry.itemsByName.stick.id
    const stickRecipes = bot.recipesFor(stickId, null, 1, null)
    if (stickRecipes.length) await bot.craft(stickRecipes[0], 1, null)
    await sleep(500)
    report('task3_craft', count(/_planks$/) > planksBefore, `planks ${planksBefore}->${count(/_planks$/)} sticks ${stickBefore}->${count(/^stick$/)}`)
  } catch (e) { report('task3_craft', false, e.message) }
  state('T3')

  // Task 4: mine 3 stone
  try {
    const before = count(/^cobblestone$/)
    let dug = 0
    for (let i = 0; i < 3; i++) {
      const block = bot.findBlock({ matching: b => b.name === 'stone', maxDistance: 32 })
      if (!block) throw new Error('no stone within 32')
      console.log('stone target', block.position)
      await gotoNear(block.position, 3, 60000)
      const fresh = bot.blockAt(block.position)
      if (!fresh || fresh.name !== 'stone') continue
      await equipByName('iron_pickaxe')
      await digBlock(fresh)
      dug++
    }
    await sleep(1000)
    report('task4_mine3stone', count(/^cobblestone$/) > before, `dug=${dug} cobble ${before}->${count(/^cobblestone$/)}`)
  } catch (e) { report('task4_mine3stone', false, e.message) }
  state('T4')

  // Task 5: place + recover
  try {
    const item = bot.inventory.items().find(i => i.name === 'cobblestone' || i.name === 'dirt')
    if (!item) throw new Error('no cobble/dirt to place')
    await bot.equip(item, 'hand')
    const below = bot.blockAt(bot.entity.position.offset(1, -1, 0))
    const targetPos = bot.entity.position.offset(1, 0, 0).floored()
    if (bot.blockAt(targetPos).name !== 'air') throw new Error('place spot occupied: ' + bot.blockAt(targetPos).name)
    await bot.lookAt(targetPos.offset(0.5, 0.5, 0.5), true)
    await withTimeout(bot.placeBlock(below, { x: 0, y: 1, z: 0 }), 10000, 'place')
    await sleep(1000)
    const placed = bot.blockAt(targetPos)
    const ok = placed && placed.name === item.name
    console.log('placed readback', placed && placed.name, 'at', targetPos)
    if (ok) await digBlock(placed)
    report('task5_place_recover', ok, `placed=${placed && placed.name}`)
  } catch (e) { report('task5_place_recover', false, e.message) }
  state('T5')

  // Task 6: return to start
  try {
    await gotoNear(start, 3, 90000)
    const dist = bot.entity.position.distanceTo(start)
    report('task6_return', dist <= 5, `distToStart=${dist.toFixed(1)}`)
  } catch (e) { report('task6_return', false, e.message + ' dist=' + bot.entity.position.distanceTo(start).toFixed(1)) }
  state('T6')

  console.log('SUMMARY', results.map(r => `${r.name}=${r.pass ? 'PASS' : 'FAIL'}`).join(' '))
  bot.quit()
  setTimeout(() => process.exit(0), 2000)
}

main().catch(e => { console.log('FATAL', e.message, kicked || ''); try { bot.quit() } catch (_) {} ; setTimeout(() => process.exit(1), 1000) })
setTimeout(() => { console.log('GLOBAL TIMEOUT 8min'); process.exit(2) }, 8 * 60 * 1000)
