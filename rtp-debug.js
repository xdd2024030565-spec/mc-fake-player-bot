// Debug rempolon /rtp menu: dump item lore, click Overworld, watch position.
const fs = require('fs')
const mineflayer = require('mineflayer')
const PW = fs.readFileSync('.test-account-rempolon.txt', 'utf8').trim()
const sleep = ms => new Promise(r => setTimeout(r, ms))
const bot = mineflayer.createBot({ host: 'gl.rempolon.eu', port: 25565, username: 'PorterFakeTest', auth: 'offline', version: false })
let loginSent = false
bot.on('message', m => {
  const t = m.toString()
  console.log('[msg]', t.slice(0, 200))
  if (/\/login/.test(t) && !loginSent) { loginSent = true; setTimeout(() => bot.chat('/login ' + PW), 500) }
})
bot.on('kicked', r => console.log('KICKED', JSON.stringify(r).slice(0, 300)))
bot.on('error', e => console.log('ERROR', e.message))
bot.on('windowOpen', async w => {
  console.log('WINDOW title=', JSON.stringify(w.title))
  for (const item of w.slots.filter(Boolean)) {
    if (item.name === 'gray_stained_glass_pane') continue
    console.log('slot', item.slot, item.name, 'customName=', JSON.stringify(item.customName || '').slice(0, 300), 'lore=', JSON.stringify(item.customLore || item.lore || '').slice(0, 500))
  }
  const target = w.slots.find(i => i && i.name === 'player_head')
  if (target) {
    await sleep(1000)
    console.log('clicking slot', target.slot)
    try { await bot.clickWindow(target.slot, 0, 0) } catch (e) { console.log('click err', e.message) }
  }
})
async function main () {
  await new Promise(r => bot.once('spawn', r))
  await sleep(3000)
  console.log('spawn pos', bot.entity.position.toString())
  bot.chat('/rtp')
  for (let i = 0; i < 12; i++) {
    await sleep(2000)
    console.log('t+' + (i + 1) * 2 + 's pos', bot.entity.position.toString(), 'window=', bot.currentWindow ? JSON.stringify(bot.currentWindow.title) : 'none')
  }
  bot.quit()
  setTimeout(() => process.exit(0), 1500)
}
main().catch(e => { console.log('FATAL', e.message); process.exit(1) })
setTimeout(() => { console.log('TIMEOUT'); process.exit(2) }, 90000)
