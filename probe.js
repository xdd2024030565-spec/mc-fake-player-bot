// 探针：记录服务器在登录/配置阶段发来的所有数据包类型和断开原因
// 用法：MC_HOST=4u4n.top node probe.js
const mineflayer = require('mineflayer')
const bot = mineflayer.createBot({
  host: process.env.MC_HOST || '4u4n.top',
  port: parseInt(process.env.MC_PORT || '25565', 10),
  username: process.env.MC_USERNAME || 'PorterFake01',
  auth: 'offline',
  version: process.env.MC_VERSION === 'auto' ? false : (process.env.MC_VERSION || '1.21.11')
})
const seen = {}
bot._client.on('packet', (data, meta) => {
  const key = meta.state + ':' + meta.name
  seen[key] = (seen[key] || 0) + 1
  if (/dialog|custom|disconnect|kick|login|brand|resource|transfer|cookie|store|clear/.test(meta.name)) {
    console.log('PKT', key, JSON.stringify(data).slice(0, 600))
  }
})
bot.on('login', () => console.log('LOGIN_OK'))
bot.once('spawn', () => console.log('SPAWN_OK', bot.entity.position.toString()))
bot.on('message', m => console.log('MSG:', m.toString().slice(0, 300)))
bot.on('kicked', r => console.log('KICKED:', JSON.stringify(r).slice(0, 800)))
bot.on('error', e => console.log('ERROR:', e.message))
bot.on('end', r => { console.log('END:', r); console.log('PACKETS:', JSON.stringify(seen)) })
setTimeout(() => { console.log('TIMEOUT PACKETS:', JSON.stringify(seen)); process.exit(0) }, 30000)
