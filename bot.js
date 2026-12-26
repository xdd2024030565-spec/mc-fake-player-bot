// Minecraft Java 假人：挂机 + 自动重连 + 可选 AI 聊天回复
// 用法：cp .env.example .env 填好后 npm install && npm start
const fs = require('fs')
const path = require('path')

// 极简 .env 读取，避免多装依赖
const envPath = path.join(__dirname, '.env')
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/)
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2]
  }
}

const cfg = {
  host: process.env.MC_HOST,
  port: parseInt(process.env.MC_PORT || '25565', 10),
  username: process.env.MC_USERNAME || 'FakePlayer01',
  auth: process.env.MC_AUTH || 'offline', // offline | microsoft
  version: process.env.MC_VERSION || false,
  loginPassword: process.env.MC_LOGIN_PASSWORD || '',
  aiBase: (process.env.AI_BASE_URL || '').replace(/\/$/, ''),
  aiKey: process.env.AI_API_KEY || '',
  aiModel: process.env.AI_MODEL || 'deepseek-chat'
}
if (!cfg.host) { console.error('缺 MC_HOST，先 cp .env.example .env 并填写'); process.exit(1) }
const mineflayer = require('mineflayer') // 先 npm install

let reconnectDelay = 5000
let lastAiAt = 0

async function aiReply(bot, from, text) {
  if (!cfg.aiKey || !cfg.aiBase) return
  const now = Date.now()
  if (now - lastAiAt < 8000) return // 限频，防刷 API 费
  lastAiAt = now
  try {
    const pos = bot.entity ? bot.entity.position : null
    const res = await fetch(cfg.aiBase + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.aiKey },
      body: JSON.stringify({
        model: cfg.aiModel,
        messages: [
          { role: 'system', content: `你是 Minecraft 服务器里的玩家 ${cfg.username}，用中文简短回复（不超过60字），不要提自己是AI或程序。当前位置 ${pos ? pos.toString() : '未知'}，血量 ${bot.health ?? '未知'}。` },
          { role: 'user', content: `${from} 说：${text}` }
        ],
        max_tokens: 120
      })
    })
    const data = await res.json()
    const reply = data?.choices?.[0]?.message?.content?.trim()
    if (reply) bot.chat(reply.slice(0, 200))
  } catch (e) { console.error('AI 调用失败:', e.message) }
}

// ---- Dialog 登录对话框处理（1.21.6+ 官方对话框，AuthMeUI 类插件）----
// 服务器发 show_dialog，客户端点按钮回 custom_click_action，payload 带输入框的值
function unwrap(n) { // prismarine-nbt 的 {type,value} 结构转普通 JS 值
  if (n === null || typeof n !== 'object') return n
  if (Array.isArray(n)) return n.map(unwrap)
  if ('type' in n && 'value' in n) {
    if (n.type === 'compound') { const o = {}; for (const k in n.value) o[k] = unwrap(n.value[k]); return o }
    if (n.type === 'list') return n.value.value.map(unwrap)
    return n.value
  }
  const o = {}; for (const k in n) o[k] = unwrap(n[k]); return o
}
function textOf(t) {
  if (!t) return ''
  if (typeof t === 'string') return t
  return (t.text || '') + (Array.isArray(t.extra) ? t.extra.map(textOf).join('') : '')
}
let pendingCommand = ''
function handleDialog(bot, raw) {
  try {
    const d = unwrap(raw?.data ?? raw)
    const inputs = Array.isArray(d.inputs) ? d.inputs : []
    const values = {}
    for (const inp of inputs) {
      if (!inp.key) continue
      const label = textOf(inp.label)
      if (inp.type === 'minecraft:boolean' || inp.type === 'boolean') values[inp.key] = true // 同意条款勾选
      else if (/密码|password/i.test(label + inp.key)) values[inp.key] = cfg.loginPassword
      else values[inp.key] = inp.initial ?? ''
    }
    let actions = []
    if (Array.isArray(d.actions)) actions = d.actions
    else if (d.yes) actions = [d.yes, d.no].filter(Boolean)
    else if (d.action) actions = [d.action]
    const pick = actions.find(a => /登录|注册|确认|同意|login|register|submit/i.test(textOf(a.label)))
      || actions.find(a => !/取消|关闭|cancel|close/i.test(textOf(a.label)))
    console.log('收到对话框:', textOf(d.title), '| 输入框:', inputs.map(i => i.key).join(','),
      '| 按钮:', actions.map(a => textOf(a.label)).join(','))
    if (!pick?.action) { console.log('对话框无可点按钮，等待服务器处理'); return }
    const act = pick.action
    if (/run_command/.test(act.type || '')) {
      let cmd = act.template || act.command || ''
      for (const k in values) cmd = cmd.split('$(' + k + ')').join(String(values[k]))
      pendingCommand = cmd.replace(/^\//, '')
      console.log('对话框将执行命令（进服后发送）:', pendingCommand.replace(cfg.loginPassword, '***'))
      if (bot.entity) { bot.chat('/' + pendingCommand); pendingCommand = '' }
    } else { // dynamic/custom 或 custom：回 custom_click_action
      const payload = { type: 'compound', name: '', value: {} }
      for (const k in values) {
        payload.value[k] = typeof values[k] === 'boolean'
          ? { type: 'byte', value: values[k] ? 1 : 0 }
          : { type: 'string', value: String(values[k]) }
      }
      bot._client.write('custom_click_action', { id: act.id, nbt: payload })
      console.log('已回对话框按钮:', textOf(pick.label), act.id)
    }
  } catch (e) { console.error('对话框处理失败:', e.message) }
}

function start() {
  console.log(`连接 ${cfg.host}:${cfg.port} 用户名=${cfg.username} auth=${cfg.auth}`)
  const bot = mineflayer.createBot({
    host: cfg.host, port: cfg.port, username: cfg.username,
    auth: cfg.auth, version: cfg.version
  })

  bot._client.on('show_dialog', (p) => handleDialog(bot, p.dialog))
  bot._client.on('code_of_conduct', () => { // 26.1+ 行为准则确认
    console.log('收到行为准则，自动接受')
    try { bot._client.write('accept_code_of_conduct', {}) } catch (e) { console.error(e.message) }
  })

  bot.once('spawn', () => {
    reconnectDelay = 5000
    console.log('已进服，位置', bot.entity.position.toString())
    if (pendingCommand) { const c = pendingCommand; pendingCommand = ''; setTimeout(() => bot.chat('/' + c), 1000) }
    else if (cfg.loginPassword) setTimeout(() => bot.chat('/login ' + cfg.loginPassword), 1500)
    // 防踢挂机：每 50 秒轻微转头+小跳（多数服够用；规则不允许挂机就删掉这段）
    bot._afk = setInterval(() => {
      if (!bot.entity) return
      bot.look(bot.entity.yaw + 0.3, 0, false)
      bot.setControlState('jump', true)
      setTimeout(() => bot.setControlState('jump', false), 300)
    }, 50000)
  })

  bot.on('chat', (from, text) => {
    if (from === bot.username) return
    console.log(`<${from}> ${text}`)
    // 只在被 @ 或叫到名字时才问 AI，控制费用
    if (text.includes(cfg.username)) aiReply(bot, from, text)
  })
  bot.on('whisper', (from, text) => { console.log(`私聊 <${from}> ${text}`); aiReply(bot, from, text) })
  bot.on('death', () => { console.log('死亡，自动复活'); setTimeout(() => bot.respawn(), 2000) })
  bot.on('kicked', (r) => console.log('被踢:', r))
  bot.on('error', (e) => console.error('错误:', e.message))
  bot.on('end', (reason) => {
    clearInterval(bot._afk)
    console.log(`断开(${reason})，${reconnectDelay / 1000}s 后重连`)
    setTimeout(start, reconnectDelay)
    reconnectDelay = Math.min(reconnectDelay * 2, 120000) // 退避上限2分钟
  })
}
start()
