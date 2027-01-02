// Minecraft Java 假人 Agent：感知-思考-工具-观察循环 + 记忆压缩 + 自主模式
// 用法：cp .env.example .env 填好后 npm install && npm start
const fs = require('fs')
const path = require('path')

// 极简 .env 读取，避免多装依赖
// 配置自愈：更新只覆盖 bot.js，但 .env 曾被覆盖/丢失过——
// 每次启动若 .env 完整就自动备份到 .env.bak；若 .env 缺项或是示例占位值，
// 自动用 .env.bak 补齐缺项（已有真实值优先），不用再手动恢复密码/API。
const envPath = path.join(__dirname, '.env')
const envBakPath = path.join(__dirname, '.env.bak')
function parseEnvFile(p) {
  const out = {}
  if (!fs.existsSync(p)) return out
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/)
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
  return out
}
const isPlaceholder = v => !v || /你的|xxx|^<.*>$|^your[_-]/i.test(v)
const REQUIRED_ENV = ['MC_HOST', 'MC_LOGIN_PASSWORD', 'AI_API_KEY']
{
  const cur = parseEnvFile(envPath)
  const bak = parseEnvFile(envBakPath)
  const missing = REQUIRED_ENV.filter(k => isPlaceholder(cur[k]) && !isPlaceholder(bak[k]))
  if (missing.length) {
    const merged = { ...bak }
    for (const [k, v] of Object.entries(cur)) if (!isPlaceholder(v)) merged[k] = v
    fs.writeFileSync(envPath, Object.entries(merged).map(([k, v]) => k + '=' + v).join('\n') + '\n')
    console.log('[配置] .env 缺项已从 .env.bak 自动恢复：' + missing.join(', '))
  } else if (REQUIRED_ENV.every(k => !isPlaceholder(cur[k]))) {
    try {
      const now = fs.readFileSync(envPath, 'utf8')
      if (!fs.existsSync(envBakPath) || fs.readFileSync(envBakPath, 'utf8') !== now) fs.writeFileSync(envBakPath, now)
    } catch {}
  }
  for (const [k, v] of Object.entries(parseEnvFile(envPath))) {
    if (!(k in process.env)) process.env[k] = v
  }
}


// ---- 终端状态栏转圈 + log 包装：输出先清状态行再重绘，不与输入打架 ----
const C = { reset: '\x1b[0m', cyan: '\x1b[36m', magenta: '\x1b[35m', yellow: '\x1b[33m', green: '\x1b[32m', blue: '\x1b[94m', gray: '\x1b[90m', white: '\x1b[97m' }
const util = require('util')
let rl = null // readline 实例，文件底部创建
let statusText = '' // 空 = 空闲，显示提示符；非空 = 忙，显示转圈+状态
let toolStartedAt = 0 // 当前工具开始时间，超5秒状态栏显示已用秒数
let spinIdx = 0
const SPIN = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']
function statusLine() {
  const input = rl ? rl.line : ''
  if (!statusText) return '指挥> ' + input
  let elapsed = ''
  if (toolStartedAt && Date.now() - toolStartedAt > 5000) elapsed = '（已用 ' + Math.floor((Date.now() - toolStartedAt) / 1000) + 's）'
  return C.yellow + SPIN[spinIdx % SPIN.length] + ' ' + statusText + elapsed + C.reset + ' | 指挥> ' + input
}
function drawStatus() {
  if (!process.stdout.isTTY) return
  let line = statusLine()
  const cols = process.stdout.columns || 80
  // 按显示宽度截断（中文占2格），超宽会换行导致无限刷新
  let w = 0, out = ''
  for (const ch of line.replace(/\x1b\[[0-9;]*m/g, '')) { const cw = /[\u1100-\u9fff\uff00-\uff60]/.test(ch) ? 2 : 1; if (w + cw > cols - 2) break; w += cw; out += ch }
  process.stdout.write('\r\x1b[2K' + out)
}
function log(...args) {
  const text = util.format(...args)
  if (process.stdout.isTTY) process.stdout.write('\r\x1b[2K' + text + '\n')
  else process.stdout.write(text + '\n')
  drawStatus()
}
function setStatus(text) { statusText = text || ''; drawStatus() }
setInterval(() => { if (statusText) { spinIdx++; drawStatus() } }, 120).unref?.()

// ---- 工具错误中文化：英文报错翻译成人话并附建议，喂回 AI 换方法 ----
function translateError(e) {
  const msg = String(e?.message || e || '未知错误')
  const rules = [
    [/not sleeping|bed.*(occupied|taken)|monsters? nearby/i, '没能睡着，可能附近有怪物、床被占用或还不是夜晚；建议先右键床设重生点，或等夜晚再睡'],
    [/no path|path.*not found|unreachable|no route/i, '找不到路，可能被方块挡住或目标太远/不在加载范围；建议换个位置、走近一点或用 tpa'],
    [/target not found|entity not found|no target|invalid target/i, '找不到目标，可能已离开或不在加载范围；建议走近后重试或换个目标'],
    [/goal.*changed|path.*stopped|interrupted/i, '移动被中断；建议重新下达移动指令'],
    [/timed? ?out|timeout/i, '操作超时，服务器或网络可能卡了；建议稍等后重试'],
    [/cannot dig|dig.*fail|too far.*dig/i, '挖不动，可能距离太远或工具不对；建议走近并换合适的工具'],
    [/cannot place|place.*fail|block.*occupied/i, '放不下，目标位置可能被占用或没有依托方块；建议换个位置'],
    [/inventory full|no space/i, '背包满了；建议先存箱子或丢掉没用的东西'],
    [/missing ingredient|not enough|insufficient/i, '材料不够；建议先采集或从箱子取材料'],
    [/econnreset|socket|connection.*(closed|lost|reset)|disconnected/i, '连接中断，等待自动重连后再试'],
    [/invalid block|block not found/i, '找不到这个方块，可能名字不对或附近没有；建议确认英文 id 并走近'],
    [/already (sleeping|eating|digging)/i, '正在进行同样的动作，等它完成再试'],
  ]
  for (const [re, zh] of rules) if (re.test(msg)) return zh + '（原错误: ' + msg + '）'
  return msg
}

const cfg = {
  host: process.env.MC_HOST,
  port: parseInt(process.env.MC_PORT || '25565', 10),
  target: process.env.MC_TARGET || '', // SRV 实际目标，如 mc3.mc6.cn；握手域名仍用 MC_HOST
  targetPort: parseInt(process.env.MC_TARGET_PORT || '0', 10),
  owner: process.env.MC_OWNER || '', // 主人游戏名，只有他能指挥干活
  username: process.env.MC_USERNAME || 'FakePlayer01',
  auth: process.env.MC_AUTH || 'offline', // offline | microsoft
  version: process.env.MC_VERSION || false,
  loginPassword: process.env.MC_LOGIN_PASSWORD || '',
  aiBase: (process.env.AI_BASE_URL || '').replace(/\/$/, ''),
  aiKey: process.env.AI_API_KEY || '',
  aiModel: process.env.AI_MODEL || 'auto', // auto/留空 = 启动时从接口 /models 自动拉取
  flashModel: '' // 压缩摘要用，优先 deepseek-flash
}
// 启动配置自检（只报有无，不打印密码/key 本身）
{
  const lack = []
  if (!cfg.host) lack.push('MC_HOST')
  if (!cfg.loginPassword) lack.push('MC_LOGIN_PASSWORD')
  if (!cfg.aiKey) lack.push('AI_API_KEY')
  if (!cfg.owner || isPlaceholder(cfg.owner)) lack.push('MC_OWNER')
  log('[配置] 服务器=' + (cfg.host || '未设置') + ' 假人=' + cfg.username + ' 主人=' + (cfg.owner || '未设置') +
    ' 登录密码=' + (cfg.loginPassword ? '已设置' : '未设置') + ' AI key=' + (cfg.aiKey ? '已设置' : '未设置'))
  if (lack.length) log('[配置] ⚠️ 缺少 ' + lack.join(', ') + '，请检查同目录 .env（.env.bak 有备份时会自动恢复）')
}
// 自动拉取模型列表：任务优先 deepseek-chat，压缩优先 deepseek-flash
const modelReady = (async () => {
  if (!cfg.aiKey || !cfg.aiBase) return
  try {
    const res = await fetch(cfg.aiBase + '/models', { headers: { Authorization: 'Bearer ' + cfg.aiKey } })
    const data = await res.json()
    const ids = (data?.data || []).map(m => m.id).filter(Boolean)
    if (!ids.length) throw new Error('模型列表为空')
    if (!cfg.aiModel || cfg.aiModel === 'auto') cfg.aiModel = ids.includes('deepseek-flash') ? 'deepseek-flash' : ids[0]
    cfg.flashModel = ids.includes('deepseek-flash') ? 'deepseek-flash' : cfg.aiModel
    log('AI 模型已自动拉取: 任务=' + cfg.aiModel + ' 压缩=' + cfg.flashModel + '（共 ' + ids.length + ' 个可选）')
  } catch (e) {
    if (!cfg.aiModel || cfg.aiModel === 'auto') cfg.aiModel = 'deepseek-flash'
    cfg.flashModel = cfg.aiModel
    log('自动拉取模型失败，回退 ' + cfg.aiModel + ':', e.message)
  }
})()
if (!cfg.host) { log('缺 MC_HOST，先 cp .env.example .env 并填写'); process.exit(1) }
const mineflayer = require('mineflayer') // 先 npm install
const net = require('net')
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder')
const { Vec3 } = require('vec3')

process.on('uncaughtException', (e) => { try { console.log('[系统] 捕获异常不退出:', e.message) } catch {} })
process.on('unhandledRejection', (e) => { try { console.log('[系统] 捕获拒绝不退出:', e?.message || e) } catch {} })
let reconnectDelay = 5000
let lastAiAt = 0
let currentBot = null
let firstTry = true
let agentRunning = false
let currentTask = '' // self-prompter: 当前长任务，意外结束时自动续跑
let selfResumeCount = 0
let aiResumeCount = 0 // AI 接口可重试故障（断网/超时/429/5xx）后自动续跑次数，工具成功即清零
let taskToken = 0 // stop 时递增，中断当前任务循环

// ---- 聊天队列：长消息按90字分段，每条间隔3秒，防服务器发言限速 ----
// 吸收 QingCheng3962/AI-Helper-In-Minecraft 的发出记账+同句熔断：旧队列无界，
// 模型连发重复句/工具结果刷屏会排队几分钟，过期话迟到、还可能触发发言限速被踢
// 打断长任务；/tpaccept、/tpa 等命令也排在聊天后面等，传送请求早过期了。
// 现在：命令直发不排队；普通聊天队列上限6段（最多迟到约18秒，满了丢新段并记
// 日志）；同一段20秒内重复直接熔断；发送时 bot 已不是当前连接（断线重连）就
// 作废旧段，不拿死连接发、也不把旧任务的话带进新会话。
let chatPending = []
let chatSending = false
const lastChatSentAt = new Map()
function chatSuppressReason(chunk, isCmd, now, lastAt, pendingCount) { // 纯函数
  if (isCmd) return ''
  if (lastAt && now - lastAt < 20000) return 'duplicate'
  if (pendingCount >= 6) return 'queue_full'
  return ''
}
async function drainChatQueue() {
  if (chatSending) return
  chatSending = true
  try {
    while (chatPending.length) {
      const { bot, c } = chatPending.shift()
      if (bot === currentBot) { try { bot.chat(c) } catch {} }
      await new Promise(r => setTimeout(r, 3000))
    }
  } finally { chatSending = false }
}
function sayChat(bot, text) {
  // 清洗非法字符：换行/控制符/§颜色码/零宽字符会触发服务器踢出
  let s = String(text || '')
    .replace(/§[0-9a-fk-or]/gi, '')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/g, ' ')
    .replace(/\s+/g, ' ').trim()
  if (!s) return
  const isCmd = s.startsWith('/')
  if (isCmd) { try { bot.chat(s.slice(0, 256)) } catch {}; return }
  if (s.length > 180) s = s.slice(0, 177) + '...'
  const chunks = []
  for (let i = 0; i < s.length; i += 90) chunks.push(s.slice(i, i + 90))
  const now = Date.now()
  for (const c of chunks.slice(0, 2)) {
    const reason = chatSuppressReason(c, false, now, lastChatSentAt.get(c), chatPending.length)
    if (reason) { log('[聊天熔断] ' + reason + '，丢弃: ' + c.slice(0, 40)); continue }
    lastChatSentAt.set(c, now)
    chatPending.push({ bot, c })
  }
  if (lastChatSentAt.size > 100) for (const [k, v] of lastChatSentAt) if (now - v >= 20000) lastChatSentAt.delete(k)
  drainChatQueue()
}

// ---- 长期记忆 memory.json ----
// 原子落盘（吸收 rugbedbugg/Person person_persistence/snapshot.py 的
// 临时文件+fsync+os.replace）：旧逻辑直接 writeFileSync 覆盖 memory.json，
// 手机杀 Termux/断电正好写到一半，文件就损坏，启动时 JSON.parse 失败被
// catch 吞掉，长期记忆+长任务检查点全丢、任务无声消失。现在先写同目录
// 临时文件并 fsync，再 rename 原子替换，旧文件另存 .bak；启动时主文件
// 损坏自动回退 .bak 恢复，不再整份记忆陪葬。
const memPath = path.join(__dirname, 'memory.json')
function atomicWriteJson(p, obj) {
  const tmp = p + '.tmp-' + process.pid
  const fd = fs.openSync(tmp, 'w')
  try { fs.writeSync(fd, JSON.stringify(obj, null, 2)); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
  try { if (fs.existsSync(p)) fs.copyFileSync(p, p + '.bak') } catch {}
  fs.renameSync(tmp, p)
}
function loadMemoryFile(p) { // 主文件坏了回退 .bak；都坏返回 null
  for (const f of [p, p + '.bak']) {
    try { const m = JSON.parse(fs.readFileSync(f, 'utf8')); if (m && typeof m === 'object') return { m, fromBak: f !== p } } catch {}
  }
  return null
}
const CHEST_LEDGER_CAP = 20 // 必须在读 memory.json 前定义，sanitizeChestLedger 读盘时就用（2027-01-01 InstaBox 实测 TDZ 崩启动）
// 工具可靠性账本（吸收 qworp11/minecraft-ai-player src/memory/Memory.js 的
// actionStats + retiredActions：每工具成功/失败计数落盘，失败>=8 且成功率
// <10% 的动作被退役、强制换战术）。适配：本 bot 的连败守卫都是单任务内存
// 态，重启/重发任务就清零，某个工具在当前环境注定失败（如缺前置、被领地
// 挡）时每轮长任务都要先撞满连败才停。现计数跨重启落盘 memory.json，
// 近期极不可靠的工具写进 systemPrompt 预警，先补前置/换方法再用；不硬禁
// （有时是唯一途径），且计数带衰减：闲置>3天或总量>=40 时先减半再记，
// 代码修好/环境变了不会被旧账永久判死刑（qworp 原版无衰减）。
function sanitizeToolStats(raw) { // 纯函数：读盘清洗
  const out = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [k, v] of Object.entries(raw).slice(0, 40)) {
    if (!/^[a-z_]+$/.test(k) || !v || typeof v !== 'object') continue
    const clamp = n => Math.max(0, Math.min(60, Math.floor(Number(n) || 0)))
    out[k] = { ok: clamp(v.ok), fail: clamp(v.fail), at: Number(v.at) || 0, why: String(v.why || '').slice(0, 80) }
  }
  return out
}
function recordToolStat(stats, name, ok, why, now = Date.now()) { // 纯函数：返回新账本
  const next = { ...(stats || {}) }
  const prev = next[name] || { ok: 0, fail: 0, at: 0, why: '' }
  let { ok: okN, fail: failN } = prev
  if ((prev.at && now - prev.at > 3 * 86400000) || okN + failN >= 40) { okN = Math.floor(okN / 2); failN = Math.floor(failN / 2) }
  if (ok) okN++; else failN++
  next[name] = { ok: okN, fail: failN, at: now, why: ok ? prev.why : String(why || '').replace(/^失败:\s*/, '').slice(0, 80) }
  return next
}
function unreliableToolsText(stats, now = Date.now()) { // 纯函数：近期极不可靠工具预警行，''=无
  const rows = Object.entries(stats || {})
    .filter(([, v]) => v.fail >= 8 && v.ok / Math.max(1, v.ok + v.fail) < 0.15 && now - (v.at || 0) < 7 * 86400000)
    .sort((a, b) => b[1].fail - a[1].fail).slice(0, 3)
  if (!rows.length) return ''
  return '\n工具可靠性预警（跨重启历史：这些工具近期几乎总是失败，先补前置条件/换区域/换方法再考虑用它，严禁原样参数反复试）：\n- ' +
    rows.map(([k, v]) => k + ' 成功' + v.ok + '/失败' + v.fail + (v.why ? '，最近失败：' + v.why : '')).join('\n- ')
}
let longFacts = [], savedSummary = '', savedHistory = [], taskCheckpoint = null, taskJournal = [], dangerCells = [], chestLedger = [], toolStats = {}
{
  const loaded = loadMemoryFile(memPath)
  if (loaded) {
    if (loaded.fromBak) log('[记忆] memory.json 已损坏，已从 memory.json.bak 恢复记忆与任务检查点')
    longFacts = loaded.m.facts || []; savedSummary = loaded.m.summary || ''; savedHistory = loaded.m.history || []; taskCheckpoint = loaded.m.checkpoint || null; taskJournal = Array.isArray(loaded.m.journal) ? loaded.m.journal.slice(-30) : []; dangerCells = Array.isArray(loaded.m.dangerCells) ? loaded.m.dangerCells.slice(-40) : []; chestLedger = sanitizeChestLedger(loaded.m.chestLedger); toolStats = sanitizeToolStats(loaded.m.toolStats)
  }
}
function saveFacts() { try { atomicWriteJson(memPath, { facts: longFacts, summary: typeof summary !== 'undefined' ? summary : savedSummary, history: (typeof history !== 'undefined' ? history : savedHistory).slice(-30), checkpoint: taskCheckpoint, journal: taskJournal.slice(-30), dangerCells, chestLedger, toolStats }) } catch (e) { log('记忆保存失败:', e.message) } }
// 任务检查点（吸收 CaYa TaskQueue 被打断后重新入队 + ADAM checkpoint）：长任务每步落盘，
// 断线/重启后凭检查点自动续跑，不再一断线就把任务丢了。完成/喊停/卡死停下时清除。
let taskGoal = null // 当前任务的可验收目标（见 parseGoal），随检查点落盘，续跑不丢基准
function saveCheckpoint(last) {
  if (!currentTask) return
  const resumes = (taskCheckpoint && taskCheckpoint.task === currentTask) ? (taskCheckpoint.resumes || 0) : 0
  taskCheckpoint = { task: currentTask, last: String(last || '').slice(0, 200), at: Date.now(), resumes, goal: taskGoal }
  saveFacts()
}
function clearCheckpoint() { taskGoal = null; if (taskCheckpoint) { taskCheckpoint = null; saveFacts() } }
// 任务日志（吸收 torstenalbrecht/minecraft-llm-agent src/agent.js+store.js 的
// journal：每个任务结束记一条「任务 -> ok/不ok: 摘要」永久落盘，下个任务
// 开头喂回最近几条）。适配：本 bot 的 history 只留最近 30 条且会被压缩成
// 摘要，长任务卡死停下后检查点即清、失败原因随历史滚出上下文，主人重发
// 同一任务时模型对上次怎么死的毫无印象、原样重蹈同一死路。现每个任务
// 终点（完成/卡住/格式与参数停下/出错/主人喊停）记一条进 memory.json，
// systemPrompt 带最近 5 条，失败过的先换方法。自动续跑的中间回复不记。
function makeJournalEntry(task, outcome, summary) { // 纯函数
  const t = String(task || '').replace(/^\[续跑\]\s*/, '').split('\n')[0].slice(0, 60)
  if (!t) return ''
  return t + ' -> ' + outcome + '：' + String(summary || '').replace(/\s+/g, ' ').slice(0, 120)
}
function pushJournal(list, entry, cap = 30) { // 纯函数：连续相同条目不重复记
  if (!entry) return list
  if (list.length && list[list.length - 1] === entry) return list
  const next = list.concat(entry)
  return next.length > cap ? next.slice(-cap) : next
}
function recentJournalText(list, n = 5) { return list.slice(-n).join('\n- ') } // 纯函数
// 经验汇总（吸收 snowman6-git/Miya 的 QED：同 goal 历史压成 n/成功率/最近连败
// 喂回决策，主人喊停不算成败）：旧 journal 只喂最近 5 条原文，同一任务连败
// 3 次散在记录里模型看不出规律、重发时原样再撞。现按任务名分组汇总，
// 连败>=2 的明确标出，逼模型先换方法/补前置而不是原样重试。
function journalExperienceText(list) { // 纯函数
  const groups = new Map()
  ;(Array.isArray(list) ? list : []).forEach((e, i) => {
    const m = String(e || '').match(/^(.+?) -> ([^：]+)：/)
    if (!m || m[2] === '主人喊停') return
    const g = groups.get(m[1]) || { task: m[1], n: 0, ok: 0, outcomes: [], last: i }
    g.n++; if (m[2] === '完成') g.ok++; g.outcomes.push(m[2]); g.last = i; groups.set(m[1], g)
  })
  const rows = [...groups.values()].map(g => {
    let recentFail = 0
    for (let i = g.outcomes.length - 1; i >= 0 && g.outcomes[i] !== '完成'; i--) recentFail++
    return { ...g, recentFail }
  }).filter(g => g.n >= 2 || g.recentFail >= 2)
    .sort((a, b) => b.recentFail - a.recentFail || b.last - a.last).slice(0, 3)
  if (!rows.length) return ''
  return '\n任务经验汇总（同类任务历史：连败>=2 禁止原样重试，先换方法/换区域/补前置）：\n- ' +
    rows.map(g => '「' + g.task + '」共' + g.n + '次成功' + g.ok + '次（' + Math.round(g.ok / g.n * 100) + '%），最近连败' + g.recentFail + '次').join('\n- ')
}
function recordJournal(outcome, summary) {
  const entry = makeJournalEntry(currentTask, outcome, summary)
  if (!entry) return
  taskJournal = pushJournal(taskJournal, entry)
  saveFacts()
}

// 仓储账本（吸收 LudensAgent/curio-legacy src/memory/chest-memory.ts +
// container-ledger.ts 的精确账本：只记真实开箱看到的全量快照、按维度+
// 坐标索引、未观察期间只标 possiblyStale 不假装准、recall 按距离排序）。
// 适配：旧逻辑 view_chest/存取只认附近最近的箱子，存完东西转身就忘，
// 长任务/重启后找材料只能逐个箱子乱翻或重新采集。现在每次开箱/存取
// 复验都把全量内容落盘 memory.json（上限20箱），感知带最近3箱摘要，
// 取物在近箱扑空时报错直接指路账本里记着该物品的箱子坐标。
function aggregateChestItems(items) { // 纯函数：同名合并、去零、按数量降序
  const map = new Map()
  for (const i of (Array.isArray(items) ? items : [])) if (i && i.name && i.count > 0) map.set(i.name, (map.get(i.name) || 0) + i.count)
  return [...map].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 54)
}
function sanitizeChestLedger(list) { // 纯函数：读盘清洗；重启后内容可能被别人动过，一律标 stale 待重开确认
  const out = []
  for (const c of (Array.isArray(list) ? list : [])) {
    if (!c || !isFinite(c.x) || !isFinite(c.y) || !isFinite(c.z)) continue
    out.push({ dim: String(c.dim || ''), x: Math.round(c.x), y: Math.round(c.y), z: Math.round(c.z), block: String(c.block || 'chest'), items: aggregateChestItems(c.items), at: c.at || 0, stale: true })
  }
  return out.slice(-CHEST_LEDGER_CAP)
}
function noteChestSnapshot(list, pos, dim, block, items, now = Date.now()) { // 纯函数：全量快照覆盖同坐标旧账
  if (!pos || !isFinite(pos.x)) return list || []
  const entry = { dim: dim || '', x: Math.round(pos.x), y: Math.round(pos.y), z: Math.round(pos.z), block: block || 'chest', items: aggregateChestItems(items), at: now, stale: false }
  const next = (list || []).filter(c => !(c.dim === entry.dim && c.x === entry.x && c.y === entry.y && c.z === entry.z)).concat(entry)
  return next.length > CHEST_LEDGER_CAP ? next.slice(-CHEST_LEDGER_CAP) : next
}
function chestLedgerText(list, pos, dim) { // 纯函数：感知行，最近3箱、每箱最多4样
  if (!pos || !Array.isArray(list) || !list.length) return ''
  const near = list.filter(c => (c.dim || '') === (dim || ''))
    .map(c => ({ c, d: Math.round(Math.hypot(pos.x - c.x, pos.z - c.z)) })).sort((a, b) => a.d - b.d).slice(0, 3)
  if (!near.length) return ''
  return '\n仓储账本（开箱实测，stale=重启后未复验可能已变）: ' + near.map(({ c, d }) =>
    c.block + '(' + c.x + ',' + c.y + ',' + c.z + '，约' + d + '格' + (c.stale ? '，stale' : '') + '): ' +
    (c.items.slice(0, 4).map(i => i.name + 'x' + i.count).join(',') || '空') + (c.items.length > 4 ? '等' + c.items.length + '种' : '')).join('；')
}
function chestRecallText(list, item, pos, dim) { // 纯函数：哪箱记着这东西，近的在前
  if (!item || !Array.isArray(list)) return ''
  const hits = []
  for (const c of list) {
    if ((c.dim || '') !== (dim || '')) continue
    const m = c.items.find(i => i.name === item) || c.items.find(i => i.name.includes(item))
    if (m) hits.push({ c, m, d: pos ? Math.round(Math.hypot(pos.x - c.x, pos.z - c.z)) : 0 })
  }
  if (!hits.length) return ''
  hits.sort((a, b) => a.d - b.d)
  return '；账本里记着 ' + hits.map(h => h.m.name + 'x' + h.m.count + ' 在 ' + h.c.block + '(' + h.c.x + ',' + h.c.y + ',' + h.c.z + '，约' + h.d + '格' + (h.c.stale ? '，stale未复验' : '') + ')').join('、') + '，先 goto 到那箱子旁再取，别在近箱死磕'
}
function recordChest(bot, pos, block, items) {
  try { chestLedger = noteChestSnapshot(chestLedger, pos, String((bot.game && bot.game.dimension) || ''), block, items); saveFacts() } catch {}
}
// 危险区域记忆（吸收 DWLS0396/flybrain-139k-mineflayer-minecraft
// bot/flymemory.js 的 danger cells：16 格网格记危险度、读取时按半衰期
// 懒衰减、同格累加封顶 1.0）。适配：旧逻辑死亡只报一次事件，复活/重启后
// 模型对「这片刚死过」毫无印象，长任务常原路回去再死一遍、掉落越堆越多。
// 现死亡(0.9)/重创(0.4)记进 memory.json 的 dangerCells（带维度、死因、
// 死亡次数，上限 40 格），半衰期 30 分钟自动淡忘；感知里站在/靠近
// 48 格内危险度>=0.3 的区域时带警告，模型先绕开或补装备再决定捡掉落。
const DANGER_CELL_SIZE = 16, DANGER_HALF_LIFE_MS = 30 * 60 * 1000, DANGER_CAP = 40
function dangerCellKey(x, z, dim) { return (dim || '') + ':' + Math.floor(x / DANGER_CELL_SIZE) + ':' + Math.floor(z / DANGER_CELL_SIZE) } // 纯函数
function decayedDanger(cell, now = Date.now()) { // 纯函数：懒衰减，不扫描全表
  if (!cell || !(cell.danger > 0)) return 0
  const v = cell.danger * Math.pow(0.5, Math.max(0, now - (cell.at || 0)) / DANGER_HALF_LIFE_MS)
  return v < 0.05 ? 0 : v
}
function noteDangerCell(list, pos, dim, level, cause, now = Date.now()) { // 纯函数
  if (!pos || !isFinite(pos.x) || !isFinite(pos.z)) return list || []
  const key = dangerCellKey(pos.x, pos.z, dim)
  let next = (list || []).filter(c => c && decayedDanger(c, now) > 0) // 顺手清掉已淡忘的
  const old = next.find(c => c.key === key)
  const cell = { key, dim: dim || '', x: Math.round(pos.x), y: Math.round(pos.y || 0), z: Math.round(pos.z), danger: Math.min(1, decayedDanger(old, now) + level), cause: String(cause || '').slice(0, 40), deaths: ((old && old.deaths) || 0) + (level >= 0.8 ? 1 : 0), at: now }
  next = next.filter(c => c.key !== key); next.push(cell)
  return next.length > DANGER_CAP ? next.slice(-DANGER_CAP) : next
}
function dangerWarningText(list, pos, dim, now = Date.now()) { // 纯函数：感知警告行，''=无
  if (!pos || !Array.isArray(list)) return ''
  let best = null, bestD = Infinity, bestDanger = 0
  for (const c of list) {
    if (!c || (c.dim || '') !== (dim || '')) continue
    const d = decayedDanger(c, now)
    if (d < 0.3) continue
    const dist = Math.hypot(pos.x - c.x, pos.z - c.z)
    if (dist < bestD) { best = c; bestD = dist; bestDanger = d }
  }
  if (!best || bestD > 48) return ''
  return '\n⚠ 危险记忆：' + (bestD <= 16 ? '你正站在' : '附近约' + Math.round(bestD) + '格处有') +
    '近期' + (best.deaths > 1 ? '死了' + best.deaths + '次的' : '出过事的') + '区域（约' +
    best.x + ',' + best.y + ',' + best.z + (best.cause ? '，' + best.cause : '') +
    '，危险度' + bestDanger.toFixed(2) + '，随时间衰减）；没准备好别原路硬闯，先绕开/补装备/确认危险源已消失，捡掉落也要先想好退路'
}
function recordDanger(bot, level, cause) {
  try {
    const pos = bot && bot.entity && bot.entity.position
    if (!pos) return
    dangerCells = noteDangerCell(dangerCells, pos, String((bot.game && bot.game.dimension) || ''), level, cause)
    saveFacts()
  } catch {}
}
// 长期记忆有界化（吸收 Parth308/minecraft-ai-civilization
// agent/decision/dynamicRules.js 的 cap eviction + reinforce：学到的规则
// 有上限、超限淘汰最旧/最低置信、再次命中即强化续命）。适配：旧逻辑
// longFacts 无上限、每条不限长，systemPrompt 每步全量注入——长任务里
// 模型反复 remember，提示词越胀越贵、旧事实与新事实互相矛盾也无人清。
// 现上限 30 条、单条 160 字；重复记同一事实（忽略空白/大小写差异）不
// 新增而是移到最新（强化，防常用坐标被淘汰）；超限淘汰最旧并回报。
const FACT_CAP = 30, FACT_MAX_LEN = 160
function normalizeFact(f) { return String(f || '').replace(/\s+/g, ' ').trim().slice(0, FACT_MAX_LEN) } // 纯函数
function sanitizeFacts(list) { // 纯函数：读盘时清洗（非字符串/空/重复去掉，留最新 cap 条）
  const seen = new Set(), out = []
  for (const raw of (Array.isArray(list) ? list : [])) {
    if (typeof raw !== 'string') continue
    const f = normalizeFact(raw); if (!f) continue
    const k = f.toLowerCase(); if (seen.has(k)) continue
    seen.add(k); out.push(f)
  }
  return out.slice(-FACT_CAP)
}
function addFact(list, fact) { // 纯函数：返回 {list, evicted}，重复事实强化到最新
  const f = normalizeFact(fact)
  if (!f) return { list, evicted: [] }
  const k = f.toLowerCase()
  const next = list.filter(x => x.toLowerCase() !== k).concat(f)
  const evicted = next.length > FACT_CAP ? next.slice(0, next.length - FACT_CAP) : []
  return { list: evicted.length ? next.slice(-FACT_CAP) : next, evicted }
}
longFacts = sanitizeFacts(longFacts)
// 完成验收（吸收 mc_aiplayer 的 typed postcondition）：任务结束≠任务成功。
// 能量化的收集/合成任务（砍20个原木、挖10个铁矿…）在开始时记背包基准，
// 模型宣称完成时按背包实际增量验收，不够就回喂真实进度续做，最多重规划 3 次。
const GOAL_ITEMS = [
  [/原木|木头/, '_log$'], [/木板/, '_planks$'], [/圆石/, '^cobblestone$'], [/石头/, '^stone$'],
  [/铁锭/, '^iron_ingot$'], [/粗铁|铁矿石|铁矿/, '^(raw_iron|iron_ore|deepslate_iron_ore)$'],
  [/钻石/, '^diamond$'], [/煤炭|煤块/, '^(coal|coal_block)$'], [/火把/, '^torch$'],
  [/沙子/, '^sand$'], [/泥土/, '^dirt$'], [/小麦/, '^wheat$'], [/面包/, '^bread$'],
  [/木棍/, '^stick$'], [/金锭/, '^gold_ingot$'], [/红石/, '^redstone$'], [/玻璃/, '^glass$'],
  [/羊毛/, '_wool$'], [/皮革/, '^leather$'], [/骨头/, '^bone$'], [/线/, '^string$']
]
function parseGoal(text) {
  if (!/砍|挖|收集|采|合成|烧|弄|搞|打|做|刷/.test(text || '')) return null
  const hit = GOAL_ITEMS.find(([re]) => re.test(text))
  if (!hit) return null
  let target = 0
  const dm = text.match(/(\d+)\s*(组|个|块|根|份)?/)
  if (dm) target = +dm[1] * (dm[2] === '组' ? 64 : 1)
  else {
    const cn = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
    const cm = text.match(/([一二两三四五六七八九])?十([一二两三四五六七八九])?|([一二两三四五六七八九])\s*(组|个|块|根|份)/)
    if (cm) target = cm[3] ? cn[cm[3]] * (cm[4] === '组' ? 64 : 1) : (cm[1] ? cn[cm[1]] : 1) * 10 + (cm[2] ? cn[cm[2]] : 0)
  }
  if (!target || target > 4096) return null
  return { label: text.match(hit[0])[0], pat: hit[1], target, baseline: null }
}
function countGoal(bot, goal) {
  try { const re = new RegExp(goal.pat); return bot.inventory.items().filter(i => re.test(i.name)).reduce((s, i) => s + i.count, 0) } catch { return 0 }
}
// 背包新鲜度门（吸收 TheMasonX/MemorySmith.Agent AgentBackgroundService.cs 的
// IsInventoryStale：死亡/新目标后背包可能还是旧快照，IsComplete 必须推迟到
// 新鲜状态到达，防 /clear 或掉落未同步时误判完成）：旧逻辑死亡/重生后立刻
// 按 bot.inventory 验收，服务器还没把掉落清空同步过来时，旧库存会让收集
// 任务假达标收工。现在死亡与每次 spawn（重生/重连）都标记背包过期并记
// 指纹；指纹变了（同步已到）或 15 秒窗口过完（同步已定型）才算新鲜，
// 过期期间的达标验收一律推迟复验，不放行也不误报未达标。
let inventoryStale = null // { since, fp, why }
function invFingerprint(bot) {
  try { return bot.inventory.items().map(i => i.name + ':' + i.count).sort().join(',') } catch { return '' }
}
function markInventoryStale(bot, why) { inventoryStale = { since: Date.now(), fp: invFingerprint(bot), why } }
function inventoryStaleVerdict(stale, now, fp) { // 纯函数：返回过期原因，''=新鲜
  if (!stale) return ''
  if (now - stale.since > 15000) return '' // 窗口过完，同步已定型
  if (fp !== stale.fp) return '' // 背包已变化，新状态已同步到
  return stale.why || '背包状态待同步'
}

// ---- 对话历史 + 上下文压缩 ----
let history = savedHistory.filter(h => !/调用工具|<tool_call>|DSML|invoke name=/.test(h.content || '')) // 重启恢复，过滤工具残片防模仿
let summary = savedSummary
// 有界执行（吸收 Cairn/Clotho 的 watchdog 思路）：AI 请求和工具调用都不许无限挂起，
// 超时就报错回喂模型换方法，长任务不会卡死在一步上。
// 动态采样温度（吸收 Gw3nhael51/ollaCraft src/agent/recovery.js getSuggestedTemperature）：
// 正常低温度保 !命令 格式稳定；连败/停滞/往返时逐步升温，逼模型跳出重复同一动作的
// 采样惯性换思路（光靠提示词警告它常无视）；格式刚出错时反而压到最低先把格式出对。
function suggestedTemperature(pressure, formatRetries) {
  if (formatRetries > 0) return 0.2
  const p = Math.max(0, Math.min(4, pressure || 0))
  return Math.round((0.3 + p * 0.15) * 100) / 100 // 0.3 -> 0.9
}
// AI 限流熔断冷却（吸收 Parth308/minecraft-ai-civilization broker/rateLimiter.js
// 的 circuit breaker：限流后进入冷却期而不是每次调用都硬撞）：旧逻辑完全
// 不看 Retry-After，429 后 3s/6s 就重试、续跑也只等 20/40/80s，服务端要求
// 等 2 分钟时三次续跑额度全烧在限流窗口里，长任务误判接口故障死掉；并行
// 闲聊/压缩请求还会同时硬撞把限流拖长。现在解析 Retry-After（秒数或
// HTTP 日期），重试与续跑退避都至少等够它（封顶防服务端给离谱值），且
// 冷却期全进程共享：冷却未过的新请求先等（封顶 90s）再发，不硬撞。
function parseRetryAfterMs(v, now = Date.now()) { // 纯函数
  if (v === undefined || v === null || v === '') return 0
  const t = String(v).trim()
  if (/^\d+$/.test(t)) return +t * 1000
  const at = Date.parse(t)
  return Number.isFinite(at) ? Math.max(0, at - now) : 0
}
function aiBackoffMs(attempt, retryAfterMs) { return Math.max(attempt * 3000, Math.min(retryAfterMs || 0, 60000)) } // 纯函数
function aiResumeDelayMs(count, retryAfterMs) { return Math.max(20000 * 2 ** (count - 1), Math.min(retryAfterMs || 0, 180000)) } // 纯函数
let aiCooldownUntil = 0
// 输出截断守卫（吸收 benjaminstagnaro/minecraft-agent src/agent/loop.ts：
// stop_reason=max_tokens 时半截工具调用不执行，参数可能被截断）。旧 aiChat
// 不看 finish_reason，400 token 截断的 !命令(坐标,数量 可能被解析器当完整
// 命令执行错参数，或烧格式重试把长任务停掉。现在 finish_reason=length
// 先放大 3 倍 token 重出一次；仍截断则剥掉尾部未闭合的 !命令，只留想法/
// 回复，绝不执行半截命令。
function isTruncatedFinish(reason) { return reason === 'length' || reason === 'max_tokens' } // 纯函数
function stripIncompleteCommand(text) { // 纯函数：去掉尾部未闭合的 !命令(...
  return String(text || '').replace(/![A-Za-z_]+\([^)]*$/s, '').trimEnd()
}
async function aiChat(model, messages, maxTokens, temperature, _boosted) {
  const cooldownWait = Math.min(aiCooldownUntil - Date.now(), 90000)
  if (cooldownWait > 1000) { log('[AI] 限流冷却中，等 ' + Math.round(cooldownWait / 1000) + 's 再请求'); await new Promise(r => setTimeout(r, cooldownWait)) }
  let lastErr, lastRetryAfterMs = 0
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise(r => setTimeout(r, aiBackoffMs(attempt, lastRetryAfterMs))) // 退避 3s/6s，限流时等够 Retry-After
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 45000)
    try {
      const res = await fetch(cfg.aiBase + '/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.aiKey },
        body: JSON.stringify({ model, messages, max_tokens: maxTokens || 400, ...(Number.isFinite(temperature) ? { temperature } : {}) }),
        signal: ctrl.signal
      })
      const data = await res.json().catch(() => null)
      if (res.ok && !data?.error) {
        const choice = data?.choices?.[0]
        const content = choice?.message?.content || ''
        if (isTruncatedFinish(choice?.finish_reason)) {
          if (!_boosted) { log('[AI] 输出被截断(finish_reason=' + choice.finish_reason + ')，放大 token 重出'); return aiChat(model, messages, Math.min((maxTokens || 400) * 3, 2000), temperature, true) }
          log('[AI] 放大后仍截断，剥掉未闭合命令不执行半截调用')
          return stripIncompleteCommand(content)
        }
        return content
      }
      const msg = data?.error?.message || ('HTTP ' + res.status)
      lastErr = new Error(msg)
      // 错误分类（吸收 aiplayer-mc-bot 的 retryable 标记）：429/5xx 可重试，
      // 401/403/400 等 4xx 是配置问题，重试无用，标记后上层直接停不空转
      lastErr.status = res.status
      lastErr.retryable = res.status === 429 || res.status >= 500
      lastRetryAfterMs = (res.status === 429 || res.status === 503) ? parseRetryAfterMs(res.headers && res.headers.get && res.headers.get('retry-after')) : 0
      lastErr.retryAfterMs = lastRetryAfterMs
      if (lastRetryAfterMs > 0) aiCooldownUntil = Math.max(aiCooldownUntil, Date.now() + lastRetryAfterMs)
      if (!lastErr.retryable) throw lastErr
      log('[AI] 请求失败(' + msg + ')，重试中 ' + (attempt + 1) + '/3')
    } catch (e) {
      if (e === lastErr) throw e
      lastErr = e.name === 'AbortError' ? new Error('AI 请求超时(45s)') : e
      lastErr.retryable = true // 断网/DNS/超时都是暂时故障，值得稍后自动续跑
      log('[AI] 请求异常(' + lastErr.message + ')，重试中 ' + (attempt + 1) + '/3')
    } finally { clearTimeout(timer) }
  }
  throw lastErr
}
function toolTimeoutMs(name, a) {
  a = a || {}
  if (name === 'wait') return (Math.min(+a.seconds || 5, 120) + 15) * 1000
  if (name === 'smelt') return 180000
  if (name === 'mine') return Math.min(60000 + (Math.min(parseInt(a.count || '1', 10) || 1, 64)) * 40000, 900000)
  if (name === 'dig_down') return 60000 + Math.min(+a.depth || 5, 30) * 20000
  if (name === 'explore') return 300000
  if (['goto', 'come', 'move_away', 'go_surface', 'flee', 'collect_items'].includes(name)) return 180000
  return 90000
}
// 工具协作取消（吸收 bigph00t/hermescraft 的 task-id 守卫：只有 id 仍是
// 当前的任务其结果才算数）：旧 watchdog 超时只是 race 先 reject，底层
// mine/collect/attack 循环没人取消，变僵尸继续寻路挖矿，和下一步工具
// 抢 pathfinder；主人喊停同理（taskToken 只拦 agent 循环，拦不住工具循环）。
// 现在每次工具调用发一个世代号，超时/喊停/断线就作废世代，循环工具每轮
// 自查、gotoNear 每秒自查，僵尸在下一轮自己退出。
let toolGen = 0
function toolCancelled(bot, gen) { return gen !== undefined && bot._toolGen !== gen }
// 残留窗口清理（吸收 G0Osey99/awesome-mineflayer-mcp src/bot/windows.ts
// closeIfCurrent/assertNoWindow + action-locks.ts superseded 的 onCancel）：
// 熔炉/箱子工具中途失败、watchdog 超时、喊停或 interact 开出服务器菜单后，
// 窗口会一直开着；下一步 equip/craft/toss 的背包槽位点击会被服务器算到
// 这个窗口上，点错菜单/挪错物品，长任务莫名 derail。本 bot 没有跨工具保留
// 窗口的用法（箱子/熔炉都自开自关），所以取消/超时/新工具开始前先关残留
// 窗口；只关仍是 currentWindow 的那个，服务器已换窗时不误关新窗。
function closeWindowIfCurrent(bot, w) {
  if (!bot || !w || bot.currentWindow !== w) return false
  try { if (bot.closeWindow) bot.closeWindow(w); else if (w.close) w.close(); return true } catch { return false }
}
function closeCurrentWindow(bot) { return closeWindowIfCurrent(bot, bot && bot.currentWindow) }
// 开窗有界等待（读 PrismarineJS/mineflayer lib/plugins/inventory.js openBlock：
// `await once(bot,'windowOpen')` 无超时；其 PR #4003 指出 26.1 trailing-sync
// 可吞掉复用 window id 的早期 window_items，windowOpen 永不触发、服务端窗口
// 却还开着，后续背包同步全被它重映射毒化）。旧逻辑 openContainer/openFurnace
// 裸 await，箱子被保护/距离被服务器拒/同步丢失时要挂满工具 watchdog 90 秒
// 才报错，长任务白等且迟到的窗口没人关。现在 8 秒未开就快速失败回喂模型
// 换方法，并关当前残留窗、再盯 5 秒迟到 windowOpen 自动关掉（新工具已接管
// 时不误关它的窗口）。
const WINDOW_OPEN_TIMEOUT_MS = 8000
// window-open-begin
async function openWindowBounded(bot, opener, label, ms = WINDOW_OPEN_TIMEOUT_MS) {
  const gen = bot && bot._toolGen
  let timer
  try {
    return await Promise.race([
      Promise.resolve().then(opener),
      new Promise((_, reject) => { timer = setTimeout(() => { const e = new Error('window-open-timeout'); e._windowTimeout = true; reject(e) }, ms) })
    ])
  } catch (e) {
    if (!e || !e._windowTimeout) throw e
    closeCurrentWindow(bot)
    if (bot && bot.once && bot.removeListener) {
      const onLate = (w) => { if (bot._toolGen === gen || !bot._currentTool) closeWindowIfCurrent(bot, w) }
      bot.once('windowOpen', onLate)
      const t = setTimeout(() => { try { bot.removeListener('windowOpen', onLate) } catch {} }, 5000)
      if (t.unref) t.unref()
    }
    throw new Error((label || '窗口') + '打开超时(' + Math.round(ms / 1000) + 's)：可能被保护、距离太远被服务器拒绝，或窗口同步丢失；已清理残留窗口。先感知确认位置/靠近一点再重试，别原地连点开箱')
  } finally { clearTimeout(timer) }
}
// window-open-end
// 停步刹车（吸收 JesseRWeigel/minecraft-agent-swarm src/bot/brake.ts）：
// clearControlStates 只松手，不消动量——疾跑寻路被喊停/超时/卡住中止时，
// 残余速度还能滑出一整格，站在崖边/岩浆边就这么滑下去（他们的坠落记录
// 证实无按键、无寻路时仍以疾跑速度滑过一格）。潜行在地面时物理会把
// 「脚下无方块」的步子钳为零，所以停步后按住潜行等速度衰减到阈值下
// 再松开；潜行本身不会移动 bot。已静止/空中/水中不刹（水中潜行会下沉）；
// 上限 12 tick 防冰面/被推时无限按住；新寻路目标出现立刻让路松开，
// 世代号防旧刹车松掉新刹车的潜行；每 tick 带 100ms 超时防断线时挂死。
const BRAKE_STOPPED_SPEED = 0.03, BRAKE_MAX_TICKS = 12
function horizontalSpeed(bot) { const v = bot && bot.entity && bot.entity.velocity; return v ? Math.hypot(v.x || 0, v.z || 0) : 0 }
async function brakeToStop(bot, maxTicks = BRAKE_MAX_TICKS) {
  if (!bot || !bot.entity || !bot.entity.onGround || horizontalSpeed(bot) <= BRAKE_STOPPED_SPEED) return 0
  try { if (bot.blockAt(bot.entity.position)?.name === 'water') return 0 } catch {}
  const gen = (bot._brakeGen = (bot._brakeGen || 0) + 1)
  try { bot.clearControlStates(); bot.setControlState('sneak', true) } catch { return 0 }
  let ticks = 0
  try {
    while (ticks < maxTicks && horizontalSpeed(bot) > BRAKE_STOPPED_SPEED) {
      if (bot._brakeGen !== gen || (bot.pathfinder && bot.pathfinder.goal)) break // 新刹车/新寻路接管，让路
      await Promise.race([Promise.resolve(bot.waitForTicks(1)).catch(() => {}), new Promise(r => setTimeout(r, 100))])
      ticks++
    }
  } finally { if (bot._brakeGen === gen) { try { bot.setControlState('sneak', false) } catch {} } }
  return ticks
}
function startBrake(bot) { brakeToStop(bot).catch(() => {}) } // 同步收尾路径用：不阻塞，潜行钳制即时生效
function cancelToolSideEffects(bot) { // 取消的统一收尾：停寻路/控制/挖掘 + 关残留窗口 + 刹车消动量
  try { bot.pathfinder.setGoal(null); bot.clearControlStates(); bot.stopDigging() } catch {}
  closeCurrentWindow(bot)
  startBrake(bot)
}
// 僵尸工具隔离（吸收 Tomorins/MinecraftBot src/skills/runtime.ts 的资源锁：
// 锁在技能真正结束的 finally 才释放、高优先级才可抢占）：旧 watchdog 超时
// 后 finally 立刻清 _currentTool，下一步以为没人占手就开跑，可底层循环
// 还没自退，两个工具抢 pathfinder/换手持物/点窗口，长任务莫名 derail。
// 现在超时/打断/喊停把未结束的工具登记为僵尸，下一个普通工具先等它
// 真正收尾（上限 3 秒防死等）；吃/逃是紧急优先级不等，直接抢占。
// 后继不竞速未收尾工具（吸收 piggy4/steveX src/agent/action_executor.js：
// 「Do not race an uncooperative handler: its successor must wait for actual
// settlement」）：旧逻辑等僵尸 3 秒没退就照样开新工具，两边抢 pathfinder/
// 手持物/窗口正是长任务 derail 的来源。现在等满 3 秒仍未真正收尾就拒绝
// 启动新工具并回喂模型先 wait/status，等它退了再继续；吃/逃紧急豁免，
// wait/status/say 不占手也豁免（否则没法等）。僵尸超 30 秒还没退说明底层
// 调用真挂死，强制放行防整任务死锁（世代已作废、副作用已清理）。
const ZOMBIE_WAIT_MS = 3000, ZOMBIE_FORCE_MS = 30000
const ZOMBIE_EXEMPT_TOOLS = new Set(['eat', 'flee', 'wait', 'status', 'say'])
function zombieGate(z, name, now = Date.now()) { // 纯函数：'clear'|'exempt'|'wait'|'force'
  if (!z || z.settled) return 'clear'
  if (ZOMBIE_EXEMPT_TOOLS.has(name)) return 'exempt'
  return now - (z.zombieSince || now) >= ZOMBIE_FORCE_MS ? 'force' : 'wait'
}
function markZombieTool(bot) {
  if (bot && bot._toolWork && !bot._toolWork.settled) {
    if (!bot._toolWork.zombieSince) bot._toolWork.zombieSince = Date.now()
    bot._zombieWork = bot._toolWork
  }
}
async function waitZombieTool(bot, name) {
  const z = bot && bot._zombieWork
  const gate = zombieGate(z, name)
  if (gate === 'clear') { if (z && z.settled) bot._zombieWork = null; return }
  if (gate === 'exempt') return
  if (gate === 'force') { log('[系统] 上一工具（' + z.name + '）超 30 秒未收尾，判定挂死，强制放行 ' + name); bot._zombieWork = null; return }
  log('[系统] 等上一工具（' + z.name + '）收尾再执行 ' + name)
  await Promise.race([z.promise.catch(() => {}), new Promise(r => setTimeout(r, ZOMBIE_WAIT_MS))])
  if (z.settled) { if (bot._zombieWork === z) bot._zombieWork = null; return }
  if (zombieGate(z, name) === 'force') { log('[系统] 上一工具（' + z.name + '）超 30 秒未收尾，判定挂死，强制放行 ' + name); if (bot._zombieWork === z) bot._zombieWork = null; return }
  throw new Error('上一工具 ' + z.name + ' 尚未真正收尾（超时/打断后底层还没退），' + name + ' 未启动以免两边抢寻路/手持物；先 wait(3) 或 status 确认，再重试原计划，不要换别的动作硬顶')
}
// 工具内停滞检测（吸收 Cymew/DeepClef DeepSeekAgent 的 stallRef：每 30s
// 查任务描述、连续 6 次不变就提前回喂模型重规划，不等满工具超时）：
// 本 bot 的长工具只有总超时（mine 最长 15 分钟），bot.dig/equip 等底层
// 调用一旦挂住（服务器卡顿/方块受保护/窗口无响应），位置、背包
// 全不变也要干等到超时，长任务白烧十几分钟。mineflayer 没有任务描述，
// 改用世界签名（方块坐标+背包总数+手持物+维度）代替：长工具每 15s 采样，
// 连续 90s 签名不变判疑似卡住，作废世代提前报错换方法。wait/smelt/sleep
// 本就原地等（等时间/等熔炉/睡觉）豁免；只对超时 ≥150s 的长工具启用，
// 短工具原超时已够快。挖黑曜石等慢挖单块也远不到 90s，不误杀。
// 签名不含血量/饥饿（吸收 qWaitCrypto/MineBot minebot/brain/progress.py
// material_progress_evidence：只认实际效果，伤害和时钟不算进展）：旧签名
// 带血量，卡在岩浆/被怪围殴/自然回血时血量一直变，90s 停滞检测被反复
// 重置、进展租约被反复续租，挂住的长工具要拖到硬上限（最长 15 分钟）
// 才中断，期间还在掉血。维度入签名：传送换维度是真进展，不误判停滞。
const STALL_EXEMPT_TOOLS = new Set(['wait', 'smelt', 'sleep'])
// progress-sig-begin
function toolStallSignature(bot) { // 纯函数
  const p = bot && bot.entity && bot.entity.position
  if (!p || !Number.isFinite(p.x)) return ''
  let inv = 0
  try { inv = bot.inventory.items().reduce((s, i) => s + i.count, 0) } catch {}
  return [Math.floor(p.x), Math.floor(p.y), Math.floor(p.z), inv, (bot.heldItem && bot.heldItem.name) || '', String((bot.game && bot.game.dimension) || '')].join('|')
}
// progress-sig-end
function stallWatchEnabled(name, ms) { return ms >= 150000 && !STALL_EXEMPT_TOOLS.has(name) } // 纯函数
function stallDue(sig, lastSig, stableSince, now, thresholdMs = 90000) { // 纯函数
  return !!sig && sig === lastSig && stableSince > 0 && now - stableSince >= thresholdMs
}
// 进展租约（吸收 bingdongni/MineAgent engine/task/TaskLease.java 的三层
// 租约：有进展就续租、无进展租约自然到期、另设硬上限防无限走）：旧
// watchdog 是固定总时长，goto/collect_items 180s、explore 300s 到点就
// 硬杀——绕湖绕山健康赶路 3 分钟还没到也被当超时打断，长任务反复从头
// 走。现在移动类长工具改租约制：初始租约=原超时，世界签名（位置/背包/
// 手持/维度，不含血量，见 toolStallSignature）每 10s 采样有变化就续租 60s，硬上限为原超时 4 倍封顶
// 15 分钟；无进展不续租，到期照常中断（90s 停滞检测仍先行）。mine 已按
// 数量缩放超时、smelt/wait 是原地等待，都不套租约。
// lease-begin
const LEASE_TOOLS = new Set(['goto', 'come', 'move_away', 'go_surface', 'collect_items', 'explore'])
function leaseHardCapMs(name, ms) { return LEASE_TOOLS.has(name) ? Math.min(ms * 4, 900000) : ms } // 纯函数
function leaseRenew(prevDeadline, start, hardCapMs, now) { // 纯函数：续租60s，不超硬上限
  return Math.min(Math.max(prevDeadline, now + 60000), start + hardCapMs)
}
function leaseExpired(deadline, now) { return now >= deadline } // 纯函数
// lease-end
async function runToolWithWatchdog(bot, name, fn, args, msOverride) {
  const ms = msOverride || toolTimeoutMs(name, args)
  await waitZombieTool(bot, name)
  if (bot._currentTool) cancelToolSideEffects(bot) // 上一工具僵尸未退（超时/打断后）：新工具先收尾再开始，防抢 pathfinder/窗口
  else closeCurrentWindow(bot) // 无工具在跑却有窗口开着 = 上一步残留/服务器菜单，先关再点背包
  const gen = ++toolGen
  bot._toolGen = gen
  bot._currentTool = name // 供残血紧急守卫判断当前工具是否豁免（吃/逃）
  bot._currentToolGen = gen
  let timer, stallTimer
  const work = Promise.resolve().then(fn)
  const rec = { gen, name, settled: false, promise: work }
  bot._toolWork = rec
  work.then(() => { rec.settled = true }, () => { rec.settled = true }) // 超时后僵尸的迟到拒绝不算未处理异常（防 Termux 进程被打崩）
  try {
    return await Promise.race([
      work,
      new Promise((_, reject) => {
        const fireTimeout = (detail) => {
          if (bot._toolGen === gen) bot._toolGen = ++toolGen // 作废世代，僵尸循环自退
          markZombieTool(bot)
          cancelToolSideEffects(bot)
          reject(new Error(name + ' 执行超时(' + detail + ')已强制中断，换个方法或先确认位置再重试'))
        }
        if (LEASE_TOOLS.has(name)) { // 进展租约：有进展续租，健康长途不被固定超时硬杀
          const start = Date.now(), hardCap = leaseHardCapMs(name, ms)
          let deadline = start + ms, lastLeaseSig = toolStallSignature(bot)
          timer = setInterval(() => {
            if (rec.settled || bot._toolGen !== gen) return
            const now = Date.now(), sig = toolStallSignature(bot)
            if (sig && sig !== lastLeaseSig) { lastLeaseSig = sig; deadline = leaseRenew(deadline, start, hardCap, now) }
            if (leaseExpired(deadline, now))
              fireTimeout(now - start >= hardCap ? '已达硬上限' + Math.round(hardCap / 1000) + 's' : Math.round(ms / 1000) + 's内无进展续租')
          }, 10000)
          if (timer.unref) timer.unref()
        } else {
          timer = setTimeout(() => fireTimeout(Math.round(ms / 1000) + 's'), ms)
        }
        if (stallWatchEnabled(name, ms)) { // 工具内停滞检测（见 toolStallSignature 注释）
          let lastSig = toolStallSignature(bot), stableSince = Date.now()
          stallTimer = setInterval(() => {
            if (rec.settled || bot._toolGen !== gen) return // 已结束/已被打断：不抢新工具的收尾
            const sig = toolStallSignature(bot), now = Date.now()
            if (sig !== lastSig) { lastSig = sig; stableSince = now; return }
            if (stallDue(sig, lastSig, stableSince, now)) {
              bot._toolGen = ++toolGen
              markZombieTool(bot)
              cancelToolSideEffects(bot)
              reject(new Error(name + ' 疑似卡住：90 秒位置/背包毫无变化（底层调用可能挂住），已提前中断不等满超时；先感知周围确认状态，换个目标或方法再试，不要原样重试'))
            }
          }, 15000)
          if (stallTimer.unref) stallTimer.unref()
        }
      })
    ])
  } finally { clearTimeout(timer); clearInterval(timer); clearInterval(stallTimer); if (bot._currentToolGen === gen) { bot._currentTool = ''; bot._currentToolGen = 0 } }
}
// 反射单飞互斥（吸收 mentifaber29/voxelborne src/body/context.ts 的 hand Mutex：
// 吃/挖/放共用一只手，等待要有上限、嵌套等待不能死等）：旧自主定时器每 5 秒
// 一 tick 且不防重入，长 flee/collect 没跑完下一 tick 又叠一个 eat/attack，
// 互相换手持物、抢 pathfinder；生存反射也绕过 watchdog 无超时。现在反射/
// 自主动作走同一把单飞锁：主工具在跑或已有反射在跑就直接跳过本 tick（不排队
// 积压），且统一走 watchdog 限时 30 秒，僵尸反射不会无限占手。
function reflexBusy(bot) { return !!(bot && (bot._reflexBusy || bot._currentTool)) } // 纯函数
async function runReflexTool(bot, name, fn) {
  if (reflexBusy(bot)) return ''
  bot._reflexBusy = name
  try { return await runToolWithWatchdog(bot, name, fn, {}, 30000) }
  finally { if (bot._reflexBusy === name) bot._reflexBusy = '' }
}
// 残血紧急守卫（吸收 celestislab/Clotho src/reflex/safety-guard.ts +
// body/minecraft-body.ts：health 事件独立于规划器监听，残血立刻
// emergency-stop 清控制/寻路，不等当前目标跑完）：旧逻辑只有单次大掉血
// （≥8 或残血掉≥4）才打断长工具，岩浆/溺水/中毒/小怪连啃这种每下
// <4 的持续掉血能把血慢慢磨到见底，mine 还在继续挖、生存反射要等
// 工具结束才轮到。现在血量边沿跌破 6、或 ≤4 还在继续掉时，立刻作废
// 当前工具（任务/检查点保留），下一步先吃/逃；正在吃/逃本身豁免，
// 15 秒冷却防与大掉血打断重复触发。
function emergencyHealthReason(prev, hp, currentTool, toolRunning, now = Date.now(), lastAt = 0) { // 纯函数
  if (!toolRunning || hp <= 0 || prev == null) return ''
  if (currentTool === 'eat' || currentTool === 'flee') return ''
  if (now - lastAt <= 15000) return ''
  if (prev > 6 && hp <= 6) return '血量跌破危险线（' + Math.round(prev) + '→' + Math.round(hp) + '，持续小额掉血），先吃/逃/脱离伤害源再继续原任务'
  if (hp <= 4 && hp < prev) return '残血还在掉（' + Math.round(prev) + '→' + Math.round(hp) + '），先吃/逃/脱离伤害源再继续原任务'
  return ''
}
// 受击战斗反射（吸收 clowdertech/llm-mc-player 的 Reflexes Combat：掉血先
// 分清环境伤害还是被怪打，再按血量/敌数确定性决定反击还是逃，不等模型）：
// 旧逻辑长工具中被僵尸/骷髅小额连打（单下<8、血>6）没人管，mine 照挖、
// 生存反射要等步间且只躲苦力怕，血被磨到紧急线才打断。现在被生物/投射物
// 打中就判定：血<12 或 16 格内敌>=3 或最近是苦力怕→逃；血>=12 且单挑近身
// →反击；健康时单个远处弓手不放弃任务（大掉血/紧急守卫仍兜底）。环境
// 伤害（岩浆/溺水/摔落等）不触发，伤害类型未知时只认贴身敌对生物，
// 防把摔落误判成被打。正在吃/逃/反击本身豁免，20 秒冷却防连环打断。
// combat-begin
const HOSTILE_DAMAGE = new Set(['mob_attack', 'player_attack', 'arrow', 'trident', 'thrown', 'sonic_boom', 'sting'])
function combatReflexVerdict(s) { // 纯函数：返回 ''|'counter'|'flee'
  if (!s || !(s.drop >= 1) || !(s.hp > 0) || !(s.hostiles > 0)) return ''
  if (s.currentTool === 'eat' || s.currentTool === 'flee' || s.currentTool === 'attack_nearest') return ''
  if (s.now - (s.lastAt || 0) <= 20000) return ''
  if (s.type ? !HOSTILE_DAMAGE.has(s.type) : !(s.nearestDist <= 5)) return ''
  if (s.nearestName === 'creeper') return 'flee'
  if (s.hp < 12 || s.hostiles >= 3) return 'flee'
  if (s.nearestDist <= 6) return 'counter'
  return ''
}
// combat-end
let lastCombatReflexAt = 0
// 世界事件收件箱（吸收 wenwen3568/dsh-minecraft-bot src/watchdog.mjs+wait.mjs：
// 运行中不硬打断模型、事件在下一步边界注入；但等待/长工具不能堵住它等的事）：
// 旧逻辑死亡/被传送/大掉血发生在长工具（mine 可达15分钟）期间时，agent 循环
// 要等工具自己失败/超时才知道，期间 bot 已复活在出生点还按旧目标寻路挖矿，
// 模型也不知道掉落物在哪。现在事件先入箱合并（同类10秒内只留最新，防刷屏），
// 死亡/瞬移/大掉血立刻作废当前工具世代让它自退（不取消任务、不清检查点），
// 下一步边界把事件喂给模型重新决策；被事件打断的工具不计连败/停滞。
let pendingWorldEvents = [], lastEventInterruptAt = 0, lastHealthInterruptAt = 0
function pushWorldEvent(kind, text, now = Date.now()) {
  const dup = pendingWorldEvents.find(e => e.kind === kind && now - e.at < 10000)
  if (dup) { dup.text = text; dup.at = now; return }
  pendingWorldEvents.push({ kind, text, at: now })
  if (pendingWorldEvents.length > 8) pendingWorldEvents.splice(0, pendingWorldEvents.length - 8)
}
function drainWorldEvents(now = Date.now()) {
  const fresh = pendingWorldEvents.filter(e => now - e.at < 5 * 60000)
  pendingWorldEvents = []
  return fresh.map(e => e.text).join('；')
}
function teleportJump(trail, pos, now = Date.now()) { // 纯函数：与0.5~2秒前位置比水平瞬移距离
  if (!pos || !Array.isArray(trail)) return 0
  const old = [...trail].reverse().find(t => now - t.at >= 500 && now - t.at <= 2000)
  return old ? Math.hypot(pos.x - old.x, pos.z - old.z) : 0
}
function interruptForWorldEvent(bot, kind, text) {
  pushWorldEvent(kind, text)
  lastEventInterruptAt = Date.now()
  markZombieTool(bot)
  bot._toolGen = ++toolGen // 只作废当前工具，任务与检查点保留，下一步重决策
  cancelToolSideEffects(bot)
  log('[自主] 世界事件打断当前工具：' + text)
}
// 打断判定不看结果文本（吸收 Lh1314-China/dsh-shiori-mc lib/body.mjs
// auto() 的教训：看门狗在最后一步期间触发也不能被「跑完」吞掉）：旧逻辑
// 只认结果含「已取消/CANCELLED」，不查世代的工具（craft/equip/smelt/
// sleep 等）执行中死亡/被传送/重创后照样返回成功字符串，被当真成功计
// 进度、清连败、存检查点，模型按假成功继续；返回普通失败文本时又被计
// 连败误杀长任务。改按打断时间戳判定：工具开始后发生过世界事件打断，
// 无论结果怎么写都算被打断——不计连败/停滞/往返，结果标注可能未完成，
// 模型先核实最新状态再决定。事件在工具开始前的不算（已在上一步注入）。
function toolInterruptedByEvent(interruptAt, toolStartAt) { // 纯函数
  return interruptAt > 0 && toolStartAt > 0 && interruptAt >= toolStartAt
}

// 身边方块净变化摘要（吸收 Ken-2511/minecraft-agent maomao/inside/changes.js
// trackChanges）：旧逻辑工具只报自己以为的结果，服务器领地回滚（放了又被
// 还原）、门没关上、水/岩浆蔓延、别人挖掉脚下支撑这类「静默失败」模型
// 完全看不见，只能靠下次感知猜，长任务容易按假状态继续。现在监听身边
// 8 格 blockUpdate，按坐标只记净变化（中间来回抵消的不报），每步工具
// 结果后附一行摘要喂模型；水/岩浆同名液位变化是噪音不记，5 分钟前的
// 旧变化（闲聊期间攒的）不报，免得误导当前任务。
function blockSnap(b) { // 纯函数：方块快照 {name, props}，getProperties 异常不崩
  let props = {}
  try { for (const [k, v] of Object.entries(b.getProperties ? b.getProperties() : {})) if (k !== 'waterlogged') props[k] = String(v) } catch {}
  return { name: b.name || '?', props }
}
function blockChangeText(before, after) { // 纯函数：净变化描述，无净变化返回 ''
  if (!before || !after) return ''
  if (before.name !== after.name) return before.name + '→' + after.name
  if (before.name === 'water' || before.name === 'lava' || before.name === 'redstone_wire') return '' // 液位/红石功率抖动是噪音
  const diff = Object.keys(after.props).filter(k => before.props[k] !== after.props[k]).map(k => k + '=' + (before.props[k] ?? '?') + '→' + after.props[k])
  return diff.length ? after.name + ' ' + diff.join(',') : ''
}
function summarizeBlockChanges(entries, now = Date.now()) { // 纯函数：entries=[{before,after,pos,at}]→一行摘要
  const kinds = new Map()
  for (const e of entries) {
    if (now - e.at > 5 * 60000) continue
    const what = blockChangeText(e.before, e.after)
    if (what) kinds.set(what, [...(kinds.get(what) || []), e.pos])
  }
  const lines = [...kinds].slice(0, 8).map(([what, at]) =>
    what + (at.length > 1 ? ' ×' + at.length : '') + ' @' + at.slice(0, 3).map(q => q.x + ',' + q.y + ',' + q.z).join(' ') + (at.length > 3 ? ' …' : ''))
  if (kinds.size > 8) lines.push('…还有 ' + (kinds.size - 8) + ' 种变化')
  return lines.join('；')
}
function trackBlockChanges(bot) {
  bot._blockChanges = new Map()
  bot.on('blockUpdate', (before, after) => {
    try {
      if (!before || !after || !bot.entity || after.position.distanceTo(bot.entity.position) > 8) return
      const key = after.position.x + ',' + after.position.y + ',' + after.position.z
      if (bot._blockChanges.size >= 2000 && !bot._blockChanges.has(key)) return
      const prev = bot._blockChanges.get(key)
      bot._blockChanges.set(key, { before: prev ? prev.before : blockSnap(before), after: blockSnap(after), pos: { x: after.position.x, y: after.position.y, z: after.position.z }, at: Date.now() })
    } catch {}
  })
}
function drainBlockChanges(bot) {
  if (!bot || !bot._blockChanges || !bot._blockChanges.size) return ''
  const text = summarizeBlockChanges([...bot._blockChanges.values()])
  bot._blockChanges.clear()
  return text
}

// 复活看门狗（吸收 yc-software/minecraft-agent-harness src/body/respawn.js
// 的 generation 守卫 + recoveryTimeout：死亡后不是发一次 respawn 就算完，
// 要等 spawn 确认才算恢复，超时要有动作）：旧逻辑死亡后 2 秒只发一次
// respawn，包被吞/服务器延迟/Dialog 挡住时假人一直躺尸，agent 循环还
// 继续发工具，每步都失败计连败把长任务误杀。现在世代号守卫下退避重试
// 复活（最多 20 次约 2 分钟），spawn 确认或断线即作废旧计时器，防旧
// 连接的计时器对新连接乱发；agent 循环顶等复活确认再决策，不烧连败。
function respawnRetryDelay(tries) { return tries < 3 ? 3000 : 8000 } // 纯函数
// 连接看门狗（吸收 DRheEheAMGary/dsh-mc-client lib/headless/bot.js connect 的
// 30s spawn 超时+serialize 串行）：旧逻辑除首连 4s 热身外，重连若卡在 spawn 前
// 且不发 end/error 就永远挂着，长任务检查点永不续跑；旧连接迟到的 end 还会
// 再排一次 start()，两个假人抢同一账号。现在每次连接 60s 没 spawn 就主动
// 断开走退避重连（60s 给 Dialog 登录排队留足时间），end 只认当前连接且只处理一次。
function spawnTimeoutDue(startedAt, now, spawned, isCurrent) { return isCurrent && !spawned && now - startedAt >= 60000 } // 纯函数
function endEventStale(bot, cur) { return bot !== cur || !!bot._ended } // 纯函数
// 被踢分类冷却（吸收 kaladinhonor/mcmate packages/mcp/src/kick-policy.ts 的
// classifyKick + CATEGORY_RETRY：踢出原因先分类，限流/挂机/顶号/封禁各有
// 最短重连间隔与滚动小时预算）：旧逻辑 kicked 只打日志、end 一律 5 秒重连
// （spawn 还把退避重置回 5 秒），被限流踢了立刻再撞、和主人同号顶号互相
// 踢成死循环、封禁/白名单/版本不符/密码错误也每 2 分钟硬敲一次可能加重
// 处罚。现在按原因分类设冷却（限流2分/挂机5分/顶号·密码错·反作弊10分/
// 封禁·白名单·版本30分），同类一小时内重复翻倍封顶30分；普通断线/服务器
// 重启不分类，照常快速重连续跑长任务。不做永久停机：主人修好配置/下线后
// 冷却到点自动恢复。
let lastKickCooldown = null
function kickReasonText(reason, depth = 0) { // 纯函数：聊天组件/JSON/NBT 形原因压成纯文本
  if (reason == null || depth > 6) return ''
  if (typeof reason === 'string') {
    const t = reason.trim()
    if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
      try { return kickReasonText(JSON.parse(t), depth + 1) } catch { /* 纯文本 */ }
    }
    return reason
  }
  if (Array.isArray(reason)) return reason.map(r => kickReasonText(r, depth + 1)).join('')
  if (typeof reason === 'object') {
    if ('type' in reason && 'value' in reason && Object.keys(reason).length <= 3) return kickReasonText(reason.value, depth + 1)
    return [reason.translate, reason.text, reason[''], reason.with, reason.extra]
      .map(r => kickReasonText(r, depth + 1)).join('')
  }
  return String(reason)
}
const KICK_COOLDOWN_RULES = [ // 顺序即优先级：顶号/封禁先于泛化词
  ['duplicate', '顶号（同账号在别处登录）', 10, /another location|already[- ]?(connected|logged in|online|playing)|duplicate_login|已在其他|另一(个)?(地点|设备|客户端)|重复登录|账号已在线/i],
  ['banned', '封禁', 30, /\bbanned\b|ip ?ban|blacklist|封禁|已被封|禁止进入|黑名单/i],
  ['whitelist', '白名单', 30, /whitelist|white-listed|白名单/i],
  ['version', '版本不符', 30, /outdated (client|server)|incompatible|unsupported (client|protocol|version)|版本(不符|过低|过高|不支持)|请使用.*版本/i],
  ['auth', '登录验证失败', 10, /wrong password|incorrect password|invalid session|not authenticated|密码错误|密码不正确|登录失败|会话(已)?过期|未注册/i],
  ['throttle', '连接限流', 2, /too (fast|quickly|soon)|throttl|too many (connections|logins|attempts)|连接太(快|频繁)|重连太快|登录太频繁|稍后再(试|连接)/i],
  ['idle', '挂机踢出', 5, /multiplayer\.disconnect\.idling|\bidling\b|\bafk\b|挂机|长时间未活动|闲置/i],
  ['anticheat', '反作弊/刷屏踢出', 10, /anti-?cheat|anti-?bot|flying is not enabled|disconnect\.(spam|flying)|spamming|反作弊|作弊|刷屏|飞行未开启/i],
]
function classifyKickCooldown(text) { // 纯函数：返回 {category,label,minDelayMs}，普通断线 null
  const t = String(text || '').replace(/§[0-9a-fk-orx]/gi, '')
  for (const [category, label, mins, re] of KICK_COOLDOWN_RULES) {
    if (re.test(t)) return { category, label, minDelayMs: mins * 60000 }
  }
  return null
}
function escalateKickCooldown(prev, cls, now = Date.now()) { // 纯函数：同类一小时内重复冷却翻倍，封顶30分钟
  if (!cls) return null
  const repeat = prev && prev.category === cls.category && now - prev.at < 3600000
  const delayMs = repeat ? Math.min(Math.max(prev.delayMs * 2, cls.minDelayMs), 30 * 60000) : cls.minDelayMs
  return { category: cls.category, label: cls.label, at: now, delayMs }
}
// 工具派发前连接预检（吸收 yuniko-software/minecraft-mcp-server
// src/tool-factory.ts + bot-connection.ts checkConnectionAndReconnect：
// 每个工具执行前先查连接状态，断了就不派发）：旧逻辑只在 end 事件里
// 作废旧循环，end 还没到/被踢后 entity 已空的窗口里 perception 直接
// 抛错，长任务被记成「出错停下」丢掉，或工具在死连接上连败计入失败
// 记忆。现在每轮思考前和工具派发前都预检：连接不是当前/已结束/还没
// 进世界就存检查点停下等重连续跑，不烧 API、不计连败、不清检查点。
function connectionVerdict(bot, cur) { // 纯函数：''=可执行，否则原因
  if (!bot || bot !== cur) return 'stale'
  if (bot._ended) return 'ended'
  // 底层 socket 已死但 end 事件还没到（手机切网/信号断的窗口，吸收
  // gigio1023/minecraft-llm-agent-community probe/src/runtime/actions/
  // sessionPreflight.ts clientLooksEnded）：只看 _ended 会把工具派发进
  // 死连接，挂到看门狗超时还计连败/污染失败记忆。client.ended 与
  // socket.destroyed 任一为真即视为断线，存检查点等重连续跑。
  const client = bot._client
  if (client && (client.ended === true || (client.socket && client.socket.destroyed === true))) return 'socket-ended'
  if (!bot.entity || !bot.entity.position) return 'not-spawned'
  return ''
}
// 自有氧气追踪（吸收 thereisnotime/golemkit src/adapters/minecraft-java/air.ts
// trackOwnAir）：mineflayer 会把任何实体 metadata 里的 air_supply 写进
// bot.oxygenLevel，附近生物下水/上岸就会覆盖假人自己的氧气——防溺水反射
// 可能在真溺水时读到高氧气不触发、或读到低氧气乱跳，长任务水下直接淹死。
// 现在只认自己 entityId 的包（air_supply 是 tick 数，/15 换算 0~20），每个
// entity_metadata 包后把 bot.oxygenLevel 修正回自己的值；服务器满氧气时不发
// 这个字段，所以没收到过/复活/死亡后按满格 20 算，不拿旧值误判。
function ownAirFrom(packet, myId, airKey) { // 纯函数
  if (myId == null || !packet || packet.entityId !== myId || !Array.isArray(packet.metadata)) return null
  const m = packet.metadata.find(x => x && x.key === airKey)
  return m && typeof m.value === 'number' ? Math.round(m.value / 15) : null
}
function trackOwnAir(bot) {
  bot._ownAir = null
  bot._client.on('entity_metadata', (packet) => {
    const keys = bot.registry?.entitiesByName?.player?.metadataKeys
    const i = keys ? keys.indexOf('air_supply') : -1
    const mine = ownAirFrom(packet, bot.entity?.id, i >= 0 ? i : 1)
    if (mine !== null) bot._ownAir = mine
    bot.oxygenLevel = bot._ownAir ?? 20 // 覆盖 mineflayer 刚写入的别人氧气
  })
  const resetAir = () => { bot._ownAir = null; bot.oxygenLevel = 20 }
  bot.on('respawn', resetAir)
  bot.on('death', resetAir)
}
// 呼吸反射（吸收 Mrjoulin/minecraft-agents src/body/breath.ts）：旧防溺水
// 只在 5 秒自主 tick 里氧气<10 时跳 800ms 就松手——跳一下浮半格又沉回去，
// 下一 tick 前氧气可能已见底开始掉血，且定时松手会误关 pathfinder 自己
// 按的跳跃（爬出水面/上台阶全靠它）。现在 physicsTick 持续判定：头部格
// （脚上 1 格与眼高 1.62 格）在含水方块里（water/气泡柱/海草/含水方块，
// 名字不是 water 也算）或氧气≤15 就算头在水下，持续按住跳跃托头出水，
// 只松自己按的那次。适配：工具执行中可能是有意下潜（捡水下掉落/挖水下
// 矿），氧气>8 不抢方向盘，≤8（约剩 6 秒）才强制上浮保命；无工具时
// 头一入水就上浮，不存在有意下潜。
// breath-begin
const WATER_FILLED = /^(water|flowing_water|bubble_column|kelp|kelp_plant|seagrass|tall_seagrass)$/
function headUnderwater(cells, air) { // 纯函数
  if (typeof air === 'number' && air <= 15) return true
  return (cells || []).some(c => c && (WATER_FILLED.test(c.name || '') || c.isWaterlogged === true))
}
function breathHold(submerged, air, toolRunning) { // 纯函数：是否按住跳跃上浮
  if (!submerged) return false
  if (!toolRunning) return true
  return typeof air === 'number' && air <= 8
}
// breath-end
function installBreathReflex(bot) {
  let holding = false
  bot.on('physicsTick', () => {
    try {
      const e = bot.entity
      if (!e || !e.position || !(bot.health > 0)) { if (holding) { holding = false; bot.setControlState('jump', false) } return }
      const at = e.position
      const cells = [1, 1.62].map(h => bot.blockAt(at.offset(0, h, 0)))
      const hold = breathHold(headUnderwater(cells, bot.oxygenLevel), bot.oxygenLevel, !!bot._currentTool)
      if (hold) bot.setControlState('jump', true)
      else if (holding) bot.setControlState('jump', false) // 只松自己按的，不碰 pathfinder 的跳跃
      holding = hold
    } catch {}
  })
}
// 坠落水桶反射（吸收 TravnikovDev/Minecraft-GPT src/actions/fallReflex.ts
// 的 landingCell 物理投影 + physicsTick 瞄准、move 后倒水）：旧逻辑只有
// 悬崖刹停防主动走下去，被怪击退/挖塌脚下/寻路滑落时空中什么都不做，
// 背包里有水桶也眼睁睁摔死，长任务直接断在死亡重生。现在 physicsTick
// 按重力+阻力投影落点（逐层扫穿过的格子，高速坠落不漏层），落差>=5 且
// 有水桶就提前换桶、低头瞄落点，进射程倒水缓冲，落地后把水收回桶里
// 下次还能用。适配：下界水放不出来不触发，未知/危险落点（岩浆/仙人掌/
// 树叶/冰等）不倒水免得白费，鞘翅/水中/创造模式不抢方向盘；不清除
// pathfinder 目标，落地后原工具自己判定到达/重规划。
// fall-begin
function landingCell(pos, vel, cellKind) { // 纯函数：投影落点上方空气格，找不到返回 null
  let x = pos.x, y = pos.y, z = pos.z, vx = vel.x, vy = vel.y, vz = vel.z
  for (let tick = 0; tick < 40 && vy < 0; tick++) {
    x += vx; z += vz
    for (let h = Math.floor(y); h >= Math.floor(y + vy); h--) {
      const p = { x: Math.floor(x), y: h, z: Math.floor(z) }
      const kind = cellKind(p)
      if (kind === 'air') continue
      return kind === 'floor' && cellKind({ x: p.x, y: p.y + 1, z: p.z }) === 'air' ? { x: p.x, y: p.y + 1, z: p.z } : null
    }
    y += vy; vy = (vy - 0.08) * 0.98; vx *= 0.91; vz *= 0.91
  }
  return null
}
function fallReflexVerdict(s) { // 纯函数：是否该换水桶准备倒水
  if (!s || s.onGround || s.inWater || s.inLava || s.elytra || s.creative) return false
  if (/nether/.test(String(s.dim || ''))) return false // 下界放不出水
  if (!(s.vy <= -0.45) || s.fallen < 1 || !s.hasWaterBucket) return false
  return s.drop >= 4.75
}
// fall-end
const FALL_UNSAFE = /lava|fire|magma|campfire|cactus|powder_snow|slime_block|_leaves|_ice$|pointed_dripstone|berry/
function installFallReflex(bot) {
  let startY = null, pouredAt = null, settled = 0, equipping = false
  const cellKind = (p) => {
    const b = bot.blockAt(new Vec3(p.x, p.y, p.z), false)
    if (!b) return 'other' // 未加载区块不赌
    if (b.name === 'air' || b.name === 'cave_air' || b.name === 'void_air') return 'air'
    if (FALL_UNSAFE.test(b.name)) return 'other'
    return b.boundingBox === 'block' ? 'floor' : 'other'
  }
  const aimAt = (cell) => { // 同步转头，不等 lookAt 的 promise（坠落中没时间）
    const e = bot.entity, dx = cell.x + 0.5 - e.position.x, dy = cell.y - (e.position.y + 1.62), dz = cell.z + 0.5 - e.position.z
    try { bot.look(Math.atan2(-dx, -dz), Math.atan2(dy, Math.hypot(dx, dz)), true) } catch {}
  }
  bot.on('physicsTick', () => {
    try {
      const e = bot.entity
      if (!e || !e.position || !(bot.health > 0) || bot.vehicle) return
      if (pouredAt) { // 已倒水：落地站稳后把水收回桶里
        if (!e.onGround) { settled = 0; return }
        if (++settled < 8) return
        const cell = pouredAt; pouredAt = null; settled = 0; startY = e.position.y
        const src = bot.blockAt(new Vec3(cell.x, cell.y, cell.z), false)
        if (bot.heldItem?.name === 'bucket' && src?.name === 'water' && Math.floor(e.position.x) === cell.x && Math.floor(e.position.z) === cell.z) {
          aimAt({ x: cell.x, y: cell.y - 1, z: cell.z }); bot.activateItem(); log('[自主] 坠落倒水缓冲成功，水已收回桶里')
        }
        return
      }
      if (e.onGround || e.velocity.y >= -0.1) { startY = e.position.y; return }
      if (startY === null) startY = e.position.y
      const bucket = bot.inventory.items().find(i => i.name === 'water_bucket')
      const cell = bucket ? landingCell(e.position, e.velocity, cellKind) : null
      const ok = fallReflexVerdict({ onGround: e.onGround, inWater: e.isInWater, inLava: e.isInLava, elytra: e.elytraFlying, creative: bot.game?.gameMode === 'creative', dim: bot.game?.dimension, vy: e.velocity.y, fallen: startY - e.position.y, hasWaterBucket: !!bucket, drop: cell ? startY - cell.y : 0 })
      if (!ok || !cell) return
      if (bot.heldItem?.name !== 'water_bucket' && !equipping) { equipping = true; bot.equip(bucket, 'hand').catch(() => {}).finally(() => { equipping = false }) }
      aimAt(cell)
      const eyeDist = Math.hypot(cell.x + 0.5 - e.position.x, cell.y - (e.position.y + 1.62), cell.z + 0.5 - e.position.z)
      if (bot.heldItem?.name === 'water_bucket' && eyeDist <= 4.2) { pouredAt = cell; settled = 0; bot.activateItem(); log('[自主] 高处坠落（落差约 ' + Math.round(startY - cell.y) + ' 格），倒水缓冲') }
    } catch {}
  })
  bot.on('death', () => { startY = null; pouredAt = null })
  bot.on('respawn', () => { startY = null; pouredAt = null })
}
// 开门穿行（吸收 mentifaber29/voxelborne src/body/doorWalk.ts 的
// doorsAsWays+openDoorsOnTheWay+plainDoorNodes，pub18 最新版）：旧逻辑
// pathfinder 把关着的木门/栅栏门当整块墙（canOpenDoors 默认关且只管栅栏
// 门），进主人基地/村庄房子/要塞时寻路直接失败或卡在门框，长任务断在
// 一扇门上。现在手能开的门（除铁门）对规划是通路、走到跟前自动点击
// 打开、穿过后关上（原本开着的不碰）；路径节点落在门板上会被抬高一格
// 导致跳不上，path_update 时把门格节点压回门格中心地面。适配 4U4N：
// 点击后 1.5 秒门没开（领地/锁门插件拒绝）就把这扇门拉黑 60 秒当墙，
// 并通知 gotoNear 立刻重规划绕行，不再顶着锁门等卡住计时；水下当气穴
// 用的门不点击，免得把气穴门扇开挡路。
// door-walk-begin
function opensByHand(name) { // 纯函数：手能开的门/栅栏门（铁门除外）
  return typeof name === 'string' && ((name.endsWith('_door') && name !== 'iron_door') || name.endsWith('_fence_gate'))
}
function doorStandsOpen(block) { // 纯函数
  try { const o = block && block.getProperties && block.getProperties().open; return o === true || o === 'true' } catch { return false }
}
function doorCellsAhead(pos, yaw) { // 纯函数：脚下到前方 1.5 格、脚/头两层待查格
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw), out = [], seen = new Set()
  for (const d of [0, 0.5, 1, 1.5]) for (const dy of [0, 1]) {
    const c = { x: Math.floor(pos.x + fx * d), y: Math.floor(pos.y + 0.01) + dy, z: Math.floor(pos.z + fz * d) }
    const k = c.x + ',' + c.y + ',' + c.z
    if (!seen.has(k)) { seen.add(k); out.push(c) }
  }
  return out
}
function doneWithDoor(door, distance, now) { // 纯函数：穿过了/转身远离/在门前停留够久
  return door.entered || distance >= door.nearest + 1 || (door.stillSince !== null && now - door.stillSince >= 2000)
}
function plainDoorNodes(path, blockAt) { // 纯函数：门格节点压回格中心地面，返回改了几个
  let n = 0
  for (const node of path || []) {
    if (!Number.isInteger(node.y)) continue
    const cell = { x: Math.floor(node.x), y: node.y - 1, z: Math.floor(node.z) }
    const b = blockAt(cell)
    if (!b || !opensByHand(b.name) || !b.name.endsWith('_door')) continue
    let half; try { half = b.getProperties && b.getProperties().half } catch {}
    if (half !== 'lower') continue
    node.x = cell.x + 0.5; node.y = cell.y; node.z = cell.z + 0.5; n++
  }
  return n
}
// door-walk-end
function doorsAsWays(bot, mv) { // 规划层：手开门=通路（拉黑的锁门除外，当墙绕行）
  const ids = new Set((bot.registry?.blocksArray || []).filter(b => opensByHand(b.name)).map(b => b.id))
  const own = mv.getBlock.bind(mv)
  mv.getBlock = (pos, dx, dy, dz) => {
    const b = own(pos, dx, dy, dz)
    if (pos && ids.has(b.type)) {
      const x = pos.x + dx, y = pos.y + dy, z = pos.z + dz, now = Date.now(), bl = bot._doorBlacklist
      const locked = bl && [y, y - 1].some(yy => (bl.get(x + ',' + yy + ',' + z) || 0) > now)
      if (!locked) { b.safe = true; b.physical = false; b.openable = false }
    }
    return b
  }
}
function installDoorWalk(bot) {
  bot._doorBlacklist = new Map(); bot._doorStop = null
  const opened = new Map() // 自己打开的门：lower 格 key -> {cell,nearest,entered,stillSince}
  let clickedAt = 0, busy = false, asked = null // asked: 点击后等服务器确认新状态
  const click = (block, lower, open, after) => {
    busy = true; clickedAt = Date.now()
    bot.activateBlock(block).then(() => { asked = { cell: lower, open, at: Date.now() }; after() }).catch(() => {}).finally(() => { busy = false })
  }
  bot.on('path_update', (results) => { try { if (results?.path?.length) plainDoorNodes(results.path, c => bot.blockAt(new Vec3(c.x, c.y, c.z))) } catch {} })
  bot.on('physicsTick', () => {
    try {
      const e = bot.entity
      if (!e || !e.position || !(bot.health > 0) || bot.isSleeping) return
      const p = e.position, now = Date.now()
      const walking = !!(bot.pathfinder?.isMoving?.() || bot.controlState?.forward || bot.controlState?.sprint)
      for (const door of opened.values()) {
        door.nearest = Math.min(door.nearest, Math.hypot(p.x - (door.cell.x + 0.5), p.z - (door.cell.z + 0.5)))
        if (Math.floor(p.x) === door.cell.x && Math.floor(p.z) === door.cell.z && Math.abs(p.y - door.cell.y) < 1.5) door.entered = true
        if (walking) door.stillSince = null; else if (door.stillSince === null) door.stillSince = now
      }
      if (asked) { // 等服务器回状态，期间不重复点同一扇门（上下半格状态同步有延迟）
        const b = bot.blockAt(new Vec3(asked.cell.x, asked.cell.y, asked.cell.z))
        if (!b || !opensByHand(b.name) || doorStandsOpen(b) === asked.open) asked = null
        else if (now - asked.at > 1500) {
          if (asked.open) { // 点了没开=锁门/领地拒绝：拉黑当墙并让寻路立刻重规划绕行
            bot._doorBlacklist.set(asked.cell.x + ',' + asked.cell.y + ',' + asked.cell.z, now + 60000)
            bot._doorStop = { at: now }
            opened.delete(asked.cell.x + ',' + asked.cell.y + ',' + asked.cell.z)
          }
          asked = null
        }
        if (asked) return
      }
      if (busy || now - clickedAt < 300) return
      if (walking) {
        for (const cell of doorCellsAhead(p, e.yaw)) {
          const block = bot.blockAt(new Vec3(cell.x, cell.y, cell.z))
          if (!block || !opensByHand(block.name) || doorStandsOpen(block)) continue
          let half; try { half = block.getProperties?.().half } catch {}
          const lower = half === 'upper' ? { x: cell.x, y: cell.y - 1, z: cell.z } : cell
          if (lower !== cell) { const under = bot.blockAt(new Vec3(lower.x, lower.y, lower.z)); if (under?.name === block.name && doorStandsOpen(under)) continue }
          if ((bot._doorBlacklist.get(lower.x + ',' + lower.y + ',' + lower.z) || 0) > now) continue
          if (block.name.endsWith('_door')) { // 水下气穴门不点
            const over = bot.blockAt(new Vec3(lower.x, lower.y + 2, lower.z))
            let wl; try { wl = over?.getProperties?.().waterlogged } catch {}
            if (over && (WATER_FILLED.test(over.name) || wl === true || wl === 'true')) continue
          }
          click(block, lower, true, () => opened.set(lower.x + ',' + lower.y + ',' + lower.z, { cell: lower, nearest: Infinity, entered: false, stillSince: null }))
          return
        }
      }
      for (const [key, door] of opened) { // 穿过后关上自己开的门
        const block = bot.blockAt(new Vec3(door.cell.x, door.cell.y, door.cell.z))
        if (!block || !opensByHand(block.name) || !doorStandsOpen(block)) { opened.delete(key); continue }
        const d = Math.hypot(p.x - (door.cell.x + 0.5), p.z - (door.cell.z + 0.5))
        if (d > 6) opened.delete(key)
        else if (d >= 1.6 && d <= 4 && Math.abs(p.y - door.cell.y) < 2 && doneWithDoor(door, d, now)) { click(block, door.cell, false, () => opened.delete(key)); return }
      }
    } catch {}
  })
}
// 防踢挂机让路（吸收 nooblk-98/MineBot src/antiAfk.js 的 pauseAntiAfk/
// resumeAntiAfk：导航/睡觉/取食期间暂停随机动作，免得和 pathfinder 抢
// control states）：旧逻辑每 50 秒无条件转头+跳 300ms，长任务执行中也照
// 跳——转头打断挖矿/攻击的 lookAt，定时松跳会误关 pathfinder 上台阶正按
// 的跳跃（和上一轮呼吸反射同类），寻路卡住多半就这么来的。现在只在真
// 空闲（无任务/无工具/无寻路目标/没在挖/没睡觉/活着）时才动；跳起后
// 300ms 内若任务已启动，松跳也让路给新主人，不误关它的跳。
// afk-begin
function afkShouldAct(s) { // 纯函数
  return !!(s && s.hasEntity && s.health > 0 && !s.agentRunning && !s.currentTool && !s.hasGoal && !s.digging && !s.isSleeping)
}
// afk-end
function afkState(bot) {
  return { hasEntity: !!bot.entity, health: bot.health, agentRunning, currentTool: bot._currentTool || '', hasGoal: !!(bot.pathfinder && bot.pathfinder.goal), digging: !!bot.targetDigBlock, isSleeping: !!bot.isSleeping }
}
// 伤害来源追踪（吸收 yc-software/minecraft-agent-harness src/body/hurt-cause.js
// installDamageTypes）：旧逻辑掉血/死亡事件只报血量数字，模型分不清是岩浆、
// 摔落、饥饿还是被怪打，只能猜——猜错就原地吃东西被岩浆烧死、或对着饥饿
// 掉血逃跑。现在监听 registry_data 的 damage_type 注册表 + damage_event 包，
// 把最近一次伤害类型（及攻击者实体名）记下来，掉血打断和死亡事件都带上
// 原因，模型一步就能选对吃/逃/上岸/反击。注册表没到/包缺失时返回空串，
// 退回旧文案，不误报。
const DAMAGE_LABELS = { lava: '岩浆', in_fire: '站在火里', on_fire: '着火燃烧', campfire: '营火', hot_floor: '岩浆块', drown: '溺水', in_wall: '窒息（卡进方块）', fall: '摔落', starve: '饥饿（饱食度空了）', cactus: '仙人掌', sweet_berry_bush: '浆果丛', freeze: '细雪冻伤', lightning_bolt: '雷击', out_of_world: '掉出世界', wither: '凋零效果', magic: '魔法/药水效果', indirect_magic: '魔法/药水效果', explosion: '爆炸', player_explosion: '爆炸', mob_attack: '生物攻击', player_attack: '玩家攻击', arrow: '箭', trident: '三叉戟', thrown: '投掷物', sonic_boom: '监守者音波', cramming: '实体挤压', fly_into_wall: '撞墙', stalagmite: '石笋', falling_block: '坠落方块', dragon_breath: '龙息', outside_border: '世界边界外', generic_kill: '被指令杀死' }
function damageCauseLabel(type) { return type ? (DAMAGE_LABELS[type] || String(type).replace(/_/g, ' ')) : '' } // 纯函数
function recentDamageText(rec, now = Date.now()) { // 纯函数：只认 3 秒内的伤害，旧的不误报
  if (!rec || now - rec.at > 3000) return ''
  const label = damageCauseLabel(rec.type)
  if (!label && !rec.by) return ''
  return '，伤害来源：' + (rec.by ? rec.by + '（' + label + '）' : label)
}
function trackDamageCause(bot) {
  bot._damageTypes = []
  bot._lastDamage = null
  bot._client.on('registry_data', (p) => {
    if (!p || String(p.id || '').replace('minecraft:', '') !== 'damage_type' || !Array.isArray(p.entries)) return
    bot._damageTypes = p.entries.map(e => String((e && e.key) || '').replace('minecraft:', ''))
  })
  bot._client.on('damage_event', (p) => {
    if (!p || !bot.entity || p.entityId !== bot.entity.id) return
    const srcId = p.sourceCauseId > 0 ? p.sourceCauseId - 1 : (p.sourceDirectId > 0 ? p.sourceDirectId - 1 : null)
    const src = srcId != null ? bot.entities[srcId] : null
    bot._lastDamage = { type: bot._damageTypes[p.sourceTypeId] || null, by: src ? (src.username || src.name || '') : '', at: Date.now() }
  })
}
// 坐标 NaN 守卫（吸收 Syrthax/Embark-Ai mc-server/bot/positionGuard.js +
// entityLiveness.js）：击退/速度包异常会把 bot.entity.position 积分成 NaN，
// 服务器端位置正常但客户端坐标全坏——寻路、距离判断、状态指纹全变 NaN，
// 长任务原地冻结到工具超时还计连败。现在每 physicsTick 缓存最后有效坐标，
// 发现非有限分量就地用缓存修复、坏速度清零，下一服务器位置包自然纠偏；
// 连续 100 tick（约 5 秒）都在修复说明深层 desync，主动断开走既有退避
// 重连+检查点续跑，不躺着烧连败。没缓存（刚进服）不乱修，交给重连看门狗。
function repairNaNPosition(pos, vel, cache) { // 纯函数：就地修复，返回是否动过
  if (!pos) return false
  let touched = false
  for (const k of ['x', 'y', 'z']) {
    if (!Number.isFinite(pos[k]) && cache && Number.isFinite(cache[k])) { pos[k] = cache[k]; touched = true }
  }
  if (vel) for (const k of ['x', 'y', 'z']) if (!Number.isFinite(vel[k])) { vel[k] = 0; touched = true }
  return touched
}
// 效果生命周期（吸收 Zyzzyva0381/mc-agent-api src/movement-compat.js
// installEffectLifecycle）：mineflayer 把 entity_effect 的 duration 存下
// 就再不递减，bot.entity 重生/切维度也不重置——remove_entity_effect
// 只要漏一个包（切网/重生窗口常见），漂浮/缓降/挖掘疲劳就永久挂在
// 身上：物理按假效果算速度、digTime 按假疲劳算时长，长任务莫名飘
// 起来或挖一块等半天。现在每 physicsTick 递减有限时长效果，到期后
// 留宽限（时长25%钳在2~10秒，防服务器 TPS 卡顿误杀真效果）仍没等到
// 移除包就自己清掉并发 entityEffectEnd；重生直接清空（原版重生是
// 全新玩家，维度切换服务器会重发，真效果不丢）。无限时长(-1)不动。
function effectTickStep(effects, tracked) { // 纯逻辑：就地递减，返回到期清除的效果列表
  const ended = []
  if (!effects) return ended
  for (const key of Object.keys(effects)) {
    const eff = effects[key]
    if (!eff || !Number.isFinite(eff.duration) || eff.duration < 0) continue
    let meta = tracked.get(eff)
    if (!meta) {
      meta = { grace: Math.min(200, Math.max(40, Math.ceil(eff.duration * 0.25))), overdue: 0 }
      tracked.set(eff, meta)
    }
    if (eff.duration > 0) eff.duration--
    else if (++meta.overdue >= meta.grace) { delete effects[key]; ended.push(eff) }
  }
  return ended
}
function installEffectLifecycle(bot) {
  if (!bot || bot._effectLifecycleInstalled) return
  bot._effectLifecycleInstalled = true
  const tracked = new WeakMap()
  bot.on('respawn', () => {
    const effects = bot.entity?.effects
    if (effects) for (const id of Object.keys(effects)) delete effects[id]
  })
  bot.on('physicsTick', () => {
    try {
      for (const eff of effectTickStep(bot.entity?.effects, tracked)) bot.emit('entityEffectEnd', bot.entity, eff)
    } catch {}
  })
}
// 移动包 tick_end 兼容层（吸收 yzi1b/whale-craft src/minecraft/core.mjs
// wrapMovementTickEnd，mineflayer #4189）：新版 Paper 按 tick 限制移动包数，
// 收到 client_tick_end 才复位计数；mineflayer 不发这个包时，长任务寻路
// 高频发 position/look 包会被以 Invalid move player packet received 踢出，
// 表现为长任务莫名断线。每个移动包成功发出后补一个 tick_end 空包；
// 发包时按 client.version 实时查 minecraft-data（自动探测会异步改版本），
// 协议 >=1.21.2 且映射表确有 tick_end 才补——未知包名在 protodef 里可能
// 静默编码成 id=0，不能只靠 try/catch。旧版/未知版不补，无定时器，
// 不动重连/登录逻辑；原包异常照常抛出且不补发，补包异常吞掉。
const MOVE_PACKETS = new Set(['position', 'position_look', 'look', 'flying'])
function tickEndSupported(mcData, version) { // 纯函数：查协议表判定
  try {
    const protocol = mcData.versions.pc.find(v => v.minecraftVersion === version)?.version
    const data = mcData(protocol ?? version)
    const minimum = mcData.versions.pc.find(v => v.minecraftVersion === '1.21.2')?.version
    const mappings = data?.protocol?.play?.toServer?.types?.packet?.[1]?.[0]?.type?.[1]?.mappings
    return Number.isInteger(minimum) && data?.version?.version >= minimum &&
      Object.values(mappings ?? {}).includes('tick_end')
  } catch { return false }
}
function wrapMovementTickEnd(bot) {
  const client = bot._client
  if (!client || typeof client.write !== 'function' || client._tickEndWrapped) return
  client._tickEndWrapped = true
  const origWrite = client.write.bind(client)
  let checkedVersion, supported = false
  client.write = (name, packet) => {
    const result = origWrite(name, packet) // 原包失败照常抛，不补发
    if (MOVE_PACKETS.has(name)) {
      if (client.version !== checkedVersion) {
        checkedVersion = client.version
        supported = false
        try { supported = tickEndSupported(require('minecraft-data'), checkedVersion) } catch {}
      }
      if (supported) { try { origWrite('tick_end', {}) } catch {} }
    }
    return result
  }
}
// 不可解析包守卫（吸收 bitsofchris/augi-craft runtime/bot/packet-guard.js
// installPacketGuard）：26.x 服务器会发协议库解析不了的 play 包（自定义物品
// NBT 等），旧逻辑 deserializer 抛错->error->断线，服务器每次登录都重发同一
// 包时就陷入登录即掉线循环，长任务永远续不上。现在只在 play 阶段跳过解析
// 失败的单个包（换成无害占位包），登录/配置阶段的坏包照常抛出不掩盖真
// 问题；deserializer 随状态切换被替换，所以 state/packet 事件时都要重补
// 丁（packet 事件兜底某些版本替换时机在 state 事件之后）。跳过计数只记
// 前 5 次和每 100 次，防刷屏；不碰登录/公告/纯净逻辑。
function packetIdFromBuffer(buf) { // 纯函数：读首个 varint 包 id，读不出返回 -1
  if (!buf || !buf.length) return -1
  let id = 0, shift = 0
  for (let i = 0; i < 5 && i < buf.length; i++) {
    id |= (buf[i] & 0x7f) << shift
    if (!(buf[i] & 0x80)) return id
    shift += 7
  }
  return -1
}
function shouldSkipPacket(state) { return state === 'play' } // 纯函数：仅 play 阶段可跳
function installPacketGuard(bot) {
  const client = bot._client
  if (!client || client._packetGuardInstalled) return
  client._packetGuardInstalled = true
  let skipped = 0
  const patch = () => {
    const d = client.deserializer
    if (!d || d._packetGuard || typeof d.parsePacketBuffer !== 'function') return
    d._packetGuard = true
    const parse = d.parsePacketBuffer.bind(d)
    d.parsePacketBuffer = (buf) => {
      try { return parse(buf) } catch (err) {
        if (!shouldSkipPacket(client.state)) throw err // 登录/配置坏包不掩盖
        skipped++
        if (skipped <= 5 || skipped % 100 === 0) {
          log('[自主] 跳过不可解析的 play 包 id=0x' + Math.max(0, packetIdFromBuffer(buf)).toString(16) +
            '（' + (buf ? buf.length : 0) + ' 字节，累计第 ' + skipped + ' 个）：' + String(err && err.message).slice(0, 100))
        }
        return { data: { name: 'skipped_unparseable_packet', params: {} }, metadata: { size: buf ? buf.length : 0 }, buffer: buf, fullBuffer: buf }
      }
    }
  }
  patch()
  client.on('state', patch)
  client.on('packet', patch)
}
function installPositionGuard(bot) {
  let cache = null, consecutiveBad = 0, gaveUp = false
  bot.on('physicsTick', () => {
    const e = bot.entity
    if (!e || !e.position || bot.health == null) return // 未进世界不缓存假坐标
    const p = e.position, v = e.velocity
    const bad = !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z) ||
      (v && (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)))
    if (!bad) { cache = { x: p.x, y: p.y, z: p.z }; consecutiveBad = 0; gaveUp = false; return }
    consecutiveBad++
    if (repairNaNPosition(p, v, cache) && (consecutiveBad === 1 || consecutiveBad % 20 === 0)) {
      log('[自主] 坐标被击退/速度包污染成 NaN，已用最后有效坐标修复（连续第 ' + consecutiveBad + ' tick）')
    }
    if (consecutiveBad > 100 && !gaveUp) { // 约 5 秒修不好=深层 desync，重连比冻结强
      gaveUp = true
      log('[自主] 坐标持续 NaN 修不好，主动断开重连（任务检查点保留）')
      try { bot.end() } catch {}
    }
  })
}
function startRespawnWatchdog(bot) {
  const gen = bot._respawnGen = (bot._respawnGen || 0) + 1
  bot._dead = true
  let tries = 0
  const attempt = () => {
    if (bot !== currentBot || bot._respawnGen !== gen) return
    if (bot.health > 0) { bot._dead = false; return }
    if (++tries > 20) { log('[自主] 复活重试 20 次仍未确认，停下等主人处理（任务检查点已保留）'); return }
    try { bot.respawn() } catch {}
    if (tries > 1) log('[自主] 复活未确认，第 ' + tries + ' 次重试')
    bot._respawnTimer = setTimeout(attempt, respawnRetryDelay(tries))
  }
  clearTimeout(bot._respawnTimer)
  bot._respawnTimer = setTimeout(attempt, 2000)
}
function confirmRespawn(bot) {
  bot._respawnGen = (bot._respawnGen || 0) + 1
  clearTimeout(bot._respawnTimer)
  bot._dead = false
}
async function waitForRespawn(bot, token) { // 死着就等复活确认，最多 60 秒
  if (!(bot.health != null && bot.health <= 0)) return true
  log('[自主] 已死亡，等复活确认后再继续任务（不发工具、不计连败）')
  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 1000))
    if (token !== taskToken || bot !== currentBot) return false
    if (bot.health > 0) { log('[自主] 复活确认，继续任务'); return true }
  }
  return bot.health > 0
}
// 上下文压缩守卫（吸收 MagicGrapix/MinecraftLLM src/agent/ContextCompactor.ts
// + BoundedSummary.ts：按目标预算选切点、受保护的最近上下文超预算就不丢
// 历史、压缩没腾够空间不提交、失败保留原文）。旧实现按条数砍一半：最近
// 几条工具结果很大时砍完仍超限，下一步又压缩，长任务每步多烧一次 AI 调用
// 且摘要反复 churn 丢细节；压缩失败/返回空摘要时还无条件丢掉旧历史，
// 任务进展直接没了。现在：按字符选切点使保留部分+摘要<=目标，保底留最近
// 6 条；保底部分本身超目标则本轮不压（提示词本就只取最近 30 条，不会爆）；
// 失败/空摘要保留全部历史，60 秒后再试，不每步重试烧 API。
function compactionCut(lengths, summaryLen, limit = 12000, target = 6000, keepRecent = 6) { // 纯函数：返回要压缩掉的条数，0=不压
  const total = lengths.reduce((n, x) => n + x, 0) + summaryLen
  if (total <= limit || lengths.length <= keepRecent) return 0
  let remaining = total
  for (let cut = 1; cut <= lengths.length - keepRecent; cut++) {
    remaining -= lengths[cut - 1]
    if (remaining <= target) return cut
  }
  return 0 // 最近 keepRecent 条本身就超目标：压了也腾不够，不 churn
}
let compressRetryAt = 0, compressing = false
async function compressIfNeeded() {
  if (compressing || Date.now() < compressRetryAt) return
  if (history.length > 600) history = history.slice(-300) // 极端兜底防手机内存涨；提示词只取最近 30 条，不影响决策
  const cut = compactionCut(history.map(m => (m.content || '').length), summary.length)
  if (!cut) return
  const old = history.slice(0, cut)
  compressing = true
  try {
    await modelReady
    const text = old.map(m => m.role + ': ' + m.content).join('\n')
    const s = await aiChat(cfg.flashModel || cfg.aiModel, [
      { role: 'system', content: '把下面的 Minecraft 假人与主人的对话压缩成简短中文摘要，保留：任务进展、主人交代的事、重要地点坐标、约定。不要编造。' },
      { role: 'user', content: (summary ? '已有摘要：' + summary + '\n新对话：\n' : '') + text }
    ], 500)
    if (!s.trim()) { compressRetryAt = Date.now() + 60000; log('[记忆] 压缩返回空摘要，保留全部历史，60s 后再试'); return }
    summary = s.trim()
    history = history.slice(cut) // 压缩期间新推入的条目在 cut 之后，不会被误删
    log('[记忆] 已压缩上下文，摘要 ' + summary.length + ' 字，保留最近 ' + history.length + ' 条')
  } catch (e) {
    compressRetryAt = Date.now() + 60000 // 失败保留原文（提示词只取最近 30 条），不丢任务进展
    log('[记忆] 压缩失败，保留全部历史，60s 后再试:', e.message)
  } finally { compressing = false }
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
let dialogChain = Promise.resolve()
function handleDialog(bot, raw) { // 多个公告排队逐个点，间隔1秒，防第二个被吞
  dialogChain = dialogChain.then(async () => {
    handleDialogInner(bot, raw)
    await new Promise(r => setTimeout(r, 1000))
  }).catch(() => {})
}
function handleDialogInner(bot, raw) {
  handleDialog.seen = true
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
    if (d.exit_action) actions = [...actions, d.exit_action] // 公告框的「我已阅读」在这
    const pick = actions.find(a => /登录|注册|login|register|submit/i.test(textOf(a.label)))
      || actions.find(a => /我已阅读|已阅读/.test(textOf(a.label)))
      || actions.find(a => /下一页|继续|完成|确定|同意|关闭|next|continue|done|close/i.test(textOf(a.label)))
      || actions.find(a => !/取消|上一页|cancel|prev/i.test(textOf(a.label)))
    // 防同一对话框无限刷：同标题+按钮 800ms 内只点一次，累计超 30 次停手
    const sig = textOf(d.title) + '|' + textOf(pick?.label)
    const now = Date.now()
    handleDialog.count = sig === handleDialog.lastSig ? (handleDialog.count || 0) + 1 : 0
    handleDialog.lastSig = sig; handleDialog.lastAt = now
    if (handleDialog.count > 30) { log('对话框重复太多次，停手:', sig); return }
    if (process.env.DEBUG) log('收到对话框:', textOf(d.title), '| 输入框:', inputs.map(i => i.key).join(','),
      '| 按钮:', actions.map(a => textOf(a.label)).join(','))
    if (!pick?.action) { log('对话框无可点按钮，等待服务器处理'); return }
    const act = pick.action
    if (/run_command/.test(act.type || '')) {
      let cmd = act.template || act.command || ''
      for (const k in values) cmd = cmd.split('$(' + k + ')').join(String(values[k]))
      pendingCommand = cmd.replace(/^\//, '')
      log('对话框将执行命令（进服后发送）:', pendingCommand.replace(cfg.loginPassword, '***'))
      if (bot.entity) { bot.chat('/' + pendingCommand); pendingCommand = '' }
    } else { // dynamic/custom 或 custom：回 custom_click_action
      const payload = { type: 'compound', name: '', value: {} }
      for (const k in values) {
        payload.value[k] = typeof values[k] === 'boolean'
          ? { type: 'byte', value: values[k] ? 1 : 0 }
          : { type: 'string', value: String(values[k]) }
      }
      bot._client.write('custom_click_action', { id: act.id, nbt: payload })
      if (process.env.DEBUG) log('已回对话框按钮:', textOf(pick.label), act.id)
      // 公告关闭后服务器常要求左键加入，延迟挥手几次
      if (/阅读|关闭|完成/.test(textOf(pick.label))) {
        let n = 0
        const t = setInterval(() => { if (!bot.entity || ++n > 5) return clearInterval(t); try { bot.swingArm() } catch {} }, 2000)
      }
    }
  } catch (e) { log('对话框处理失败:', e.message) }
}

// ---- 感知 ----
const HOSTILES = new Set(['zombie', 'skeleton', 'creeper', 'spider', 'cave_spider', 'enderman', 'witch', 'slime', 'magma_cube', 'blaze', 'ghast', 'piglin_brute', 'hoglin', 'zoglin', 'drowned', 'husk', 'stray', 'phantom', 'pillager', 'vindicator', 'evoker', 'ravager', 'warden', 'silverfish', 'endermite', 'guardian', 'elder_guardian', 'shulker', 'vex', 'wither_skeleton'])
function invSummary(bot) {
  const map = {}
  for (const it of bot.inventory.items()) map[it.name] = (map[it.name] || 0) + it.count
  const entries = Object.entries(map)
  const shown = entries.slice(0, 25).map(([n, c]) => n + 'x' + c).join(', ')
  return shown + (entries.length > 25 ? ' 等' + entries.length + '种' : '') || '空'
}
function perception(bot) {
  if (!bot || !bot.entity || !bot.entity.position) return '（还没进入世界/连接已断，感知不可用）'
  const p = bot.entity.position
  const tod = bot.time ? bot.time.timeOfDay : 0
  const when = tod < 12000 ? '白天' : tod < 13800 ? '黄昏' : tod < 22200 ? '夜晚' : '黎明'
  const players = Object.values(bot.players)
    .filter(pl => pl.entity && pl.username !== bot.username)
    .map(pl => pl.username + '(' + Math.round(pl.entity.position.distanceTo(p)) + '格)')
    .join(', ') || '无'
  const mobs = {}
  for (const e of Object.values(bot.entities)) {
    if (!e || e === bot.entity || e.type === 'player' || !e.position) continue
    const d = e.position.distanceTo(p)
    if (d > 24) continue
    const name = e.name || e.displayName || e.type
    if (!mobs[name] || d < mobs[name]) mobs[name] = Math.round(d)
  }
  const mobStr = Object.entries(mobs).slice(0, 10).map(([n, d]) => n + '(' + d + '格)').join(', ') || '无'
  const blocks = {}
  const base = p.floored()
  for (let dx = -8; dx <= 8; dx++) for (let dy = -4; dy <= 4; dy++) for (let dz = -8; dz <= 8; dz++) {
    const b = bot.blockAt(base.offset(dx, dy, dz))
    if (b && b.name !== 'air' && b.name !== 'cave_air') blocks[b.name] = (blocks[b.name] || 0) + 1
  }
  const blockStr = Object.entries(blocks).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n, c]) => n + 'x' + c).join(', ')
  return '位置 ' + Math.round(p.x) + ',' + Math.round(p.y) + ',' + Math.round(p.z) +
    ' 血量 ' + Math.round(bot.health ?? 0) + '/20 饥饿 ' + (bot.food ?? '?') + '/20 时间 ' + when +
    '\n手持 ' + (bot.heldItem ? bot.heldItem.name : '无') + ' 背包: ' + invSummary(bot) +
    '\n附近玩家: ' + players + '\n附近生物: ' + mobStr + '\n附近方块: ' + blockStr +
    dangerWarningText(dangerCells, p, String((bot.game && bot.game.dimension) || '')) +
    chestLedgerText(chestLedger, p, String((bot.game && bot.game.dimension) || ''))
}

// ---- 工具库 ----
function findItem(bot, name) {
  return bot.inventory.items().find(i => i.name === name) || bot.inventory.items().find(i => i.name.includes(name))
}
// 放置确认超时竞速（吸收 Baizhi-Angelica/mc-geminicat-companion
// bot/src/companionSafety.js placeSurvivalBlock）：mineflayer placeBlock
// 被服务器拒绝时要等满约 5 秒才抛错，place_block 逐面试依托最多 6 面
// = 干等 30 秒，place_torch 同理挂住。改竞速：1.5 秒没确认就先返回
// 交回读判定（可能已落位只是确认迟到），迟到的拒绝吞掉防未处理异常。
// place-ack-begin
async function placeBlockAck(bot, ref, face, ms = 1500) {
  let timer
  try {
    return await Promise.race([
      Promise.resolve().then(() => bot.placeBlock(ref, face)).then(() => true, () => false),
      new Promise(r => { timer = setTimeout(() => r(false), ms) })
    ])
  } finally { clearTimeout(timer) }
}
// place-ack-end
// ---- 悬崖边缘守卫（吸收 yc-software/minecraft-agent-harness guards.js edgeGuardTick）----
// pathfinder 默认 maxDropDown=4 + allowParkour，手机延迟下跟随/寻路常冲下悬崖摔死、
// 长任务直接断。确定性物理 tick 守卫：地面移动前方 0.7 格四角全是 >3 格落差
// （熔岩=无限深、水面按落差算）就立刻停寻路+清按键+刹车，不等 LLM 反应。
// gotoNear 读 bot._edgeStop 快速报错回喂模型换路线，不再挂 8s 卡住计时。
const SAFE_DROP = 3
function openDropBelow(bot, x, feetY, z, limit = 8) {
  for (let d = 1; d <= limit; d++) {
    const b = bot.blockAt(new Vec3(x, feetY - d, z))
    if (!b) return 0 // 区块未加载不误判
    if (b.name === 'water') return d - 1
    if (b.name === 'lava') return Infinity
    if (b.boundingBox === 'block') return d - 1
  }
  return Infinity
}
function edgeGuardTick(bot) {
  const e = bot.entity
  if (!e?.onGround || !e.velocity || bot.game?.gameMode === 'creative') return false
  const v = e.velocity, sp = Math.hypot(v.x, v.z)
  if (!(sp > 0.03)) return false
  const pos = e.position
  if (bot.blockAt(pos)?.name === 'water') return false // 游泳不拦
  const qx = pos.x + (v.x / sp) * 0.7, qz = pos.z + (v.z / sp) * 0.7
  const fy = Math.floor(pos.y + 0.01)
  let worst = null
  for (const cx of new Set([Math.floor(qx - 0.3), Math.floor(qx + 0.3)]))
    for (const cz of new Set([Math.floor(qz - 0.3), Math.floor(qz + 0.3)])) {
      const feet = bot.blockAt(new Vec3(cx, fy, cz))
      if (!feet || feet.boundingBox === 'block') return false
      const drop = openDropBelow(bot, cx, fy, cz)
      if (drop <= SAFE_DROP) return false
      if (!worst || drop < worst) worst = drop
    }
  bot._edgeStop = { at: Date.now(), drop: worst }
  try { bot.pathfinder?.setGoal(null) } catch {}
  try { bot.clearControlStates() } catch {}
  v.x = 0; v.z = 0
  if (Date.now() - (bot._edgeLogAt || 0) > 30000) {
    bot._edgeLogAt = Date.now()
    log('[自主] 前方悬崖（落差' + (Number.isFinite(worst) ? worst : '8+') + '格），已刹停防摔')
    if (!agentRunning) sayChat(bot, '前面是悬崖，我先停下了，你换个方向带我。')
  }
  return true
}
function installEdgeGuard(bot) {
  if (bot._edgeGuardInstalled) return
  bot._edgeGuardInstalled = true
  bot.on('physicsTick', () => { try { edgeGuardTick(bot) } catch {} })
}
// ---- 不可达地点记忆（吸收 TravnikovDev/Minecraft-GPT core/failures.ts +
// managers/stuckWatch.ts：卡死放弃时把目标地点记为一段时间内不可达，之后
// 再走同一地点立刻失败，不再重复走进同一条死路）----
// 适配：按 4 格网格记（模型微调坐标也绕不过），10 分钟过期；若 bot 已离开
// 失败时位置 16 格以上（换了个方向接近，路可能通）则解除；成功到达也清除。
const unreachablePlaces = new Map() // key -> {until, reason, tx,ty,tz, fx, fy, fz}
function placeKey(p) { return Math.floor(p.x / 4) + ',' + Math.floor(p.y / 4) + ',' + Math.floor(p.z / 4) }
function rememberUnreachable(pos, fromPos, reason, now = Date.now()) {
  for (const [k, v] of unreachablePlaces) if (now > v.until) unreachablePlaces.delete(k)
  if (unreachablePlaces.size >= 50) unreachablePlaces.delete(unreachablePlaces.keys().next().value)
  unreachablePlaces.set(placeKey(pos), { until: now + 10 * 60000, reason, tx: pos.x, ty: pos.y, tz: pos.z, fx: fromPos?.x ?? 0, fy: fromPos?.y ?? 0, fz: fromPos?.z ?? 0 })
}
function recentUnreachable(pos, botPos, now = Date.now()) {
  for (const [k, e] of unreachablePlaces) {
    if (now > e.until) { unreachablePlaces.delete(k); continue }
    if (Math.hypot(pos.x - e.tx, pos.y - e.ty, pos.z - e.tz) >= 6) continue // 与失败目标6格内算同一地点，微调坐标/跨网格都绕不过
    if (botPos && Math.hypot(botPos.x - e.fx, botPos.y - e.fy, botPos.z - e.fz) > 16) { unreachablePlaces.delete(k); return null }
    return e
  }
  return null
}
function clearUnreachableNear(pos) {
  for (const [k, e] of unreachablePlaces) if (Math.hypot(pos.x - e.tx, pos.y - e.ty, pos.z - e.tz) < 6) unreachablePlaces.delete(k)
}
// 寻路卡住频率守卫（吸收 JesseRWeigel/minecraft-agent-swarm src/bot/
// stall-rescue.ts 的 rate-not-run：卡住按窗口内频率判定，不按连续次数——
// 陷在坑里的 bot 在两次失败寻路之间照样能吃东西/聊天/查状态，任何一次
// 间插成功都会把「连续计数」清零，脱困永远触发不了；实测其救援只覆盖
// 3% 的卡住）。适配：5 分钟内寻路最终失败 ≥5 次（成功不重置计数），
// 判定为被困而非单个目标不可达，在报错里强制模型先脱困（跳跃/挖开身边
// 方块/换方向走出 16 格）再接近，禁止继续朝原目标反复寻路烧步数；
// 触发后清零窗口，避免之后每次失败都重复触发。悬崖刹停不算卡住
// （那是主动防摔，不是被困）。
const NAV_STALL_WINDOW_MS = 5 * 60000, NAV_STALL_THRESHOLD = 5
let navStallTimes = []
function pruneNavStalls(times, now) { return times.filter(t => now - t <= NAV_STALL_WINDOW_MS) }
function recordNavStall(now = Date.now()) { // 返回窗口内次数；达阈值返回 -次数 并清零
  navStallTimes = pruneNavStalls(navStallTimes, now)
  navStallTimes.push(now)
  if (navStallTimes.length >= NAV_STALL_THRESHOLD) { const n = navStallTimes.length; navStallTimes = []; return -n }
  return navStallTimes.length
}
// 堆内存压力守卫（吸收 cxk1923455/minecraft-ai-companion src/pathfinder-budget.mjs
// 的 heapRatio 保护）：Termux 手机内存小，复杂地形 A* 前沿无限扩展会把进程
// OOM 杀掉，长任务连检查点都来不及存。旧逻辑只限 thinkTimeout 时间、不看堆：
// 时间没到堆先爆。现在寻路前和寻路中（卡住检测 tick）都查堆占用，超 V8 上限
// 80% 就先试 GC，仍超限立刻中止本次寻路并回喂模型换近处中转点分段走，
// 保住进程和任务，而不是硬撑到崩溃。
function heapPressure(used, limit) { // 纯函数：返回占用比，数据无效返回 0
  return (Number.isFinite(used) && Number.isFinite(limit) && limit > 0) ? used / limit : 0
}
function heapTooHigh() {
  try {
    const ratio = heapPressure(process.memoryUsage().heapUsed, require('v8').getHeapStatistics().heap_size_limit)
    if (ratio < 0.8) return 0
    if (global.gc) { try { global.gc() } catch {} }
    const after = heapPressure(process.memoryUsage().heapUsed, require('v8').getHeapStatistics().heap_size_limit)
    return after >= 0.8 ? after : 0
  } catch { return 0 }
}
// 事件循环卡顿守卫（吸收 cagataycali/strands-minecraft src/loopwatch.ts）：
// MC keep-alive 由同一事件循环应答，Termux 上 A*/GC 把循环堵住几秒，
// 服务器就按 disconnect.timeout 踢人，长任务死得不明不白。旧逻辑只看堆
// 占用，看不见「堆没满但循环被堵死」。现在 500ms 定时器量自己迟到多少
// （截止时间在排定时器时算，不在迟到回调里算，防把迟到定义没了）：
// 迟到≥1s 只记日志（带堆占用，区分 GC 停顿还是纯计算堵），≥5s 判定
// 连接危险——立刻存任务检查点（真被踢也能重连续跑），并给当前 bot 打
// _lagStop 标记，gotoNear 的检测 tick 见到就中止本次寻路让出循环、
// 回喂模型分段走。边沿触发：一次卡顿只报一次，出现准时采样才重新武装，
// 防恢复期一串迟到采样刷屏。
function classifyLag(lagMs, heapRatio) { // 纯函数：返回 ''|'notice'|'risk'
  if (!Number.isFinite(lagMs) || lagMs < 1000) return ''
  return lagMs >= 5000 ? 'risk' : 'notice'
}
let loopWatchStarted = false
function startLoopWatch() {
  if (loopWatchStarted) return
  loopWatchStarted = true
  let armed = true
  const tick = (expected) => {
    const lag = Date.now() - expected
    const level = classifyLag(lag, 0)
    if (!level) armed = true
    else if (armed) {
      armed = false
      let heapPct = '?'
      try { heapPct = Math.round(heapPressure(process.memoryUsage().heapUsed, require('v8').getHeapStatistics().heap_size_limit) * 100) } catch {}
      log('[卡顿] 事件循环迟到 ' + (lag / 1000).toFixed(1) + 's（堆 ' + heapPct + '%' + (heapPct >= 85 ? '，多半是 GC 停顿' : '') + '）' + (level === 'risk' ? '，keep-alive 有被踢风险：已存检查点并中止当前寻路让出循环' : '，反射与 keep-alive 共用此循环'))
      if (level === 'risk') {
        if (currentBot) currentBot._lagStop = { at: Date.now(), lagMs: lag }
        if (agentRunning && currentTask) saveCheckpoint('事件循环卡顿 ' + (lag / 1000).toFixed(1) + 's，防掉线已存进度')
      }
    }
    arm()
  }
  const arm = () => { const expected = Date.now() + 500; setTimeout(() => tick(expected), 500).unref?.() }
  arm()
}
// 寻路停滞判定（吸收 moeru-ai/airi services/minecraft patched-goto 的
// hasMeaningfulPathfindingProgress + ETA 超时）：旧判定只要位置抖动 >0.3 格
// 就重置不动计时，水里漂/被顶在栅栏上小幅 shuffling 能一直骗过 8s 不动
// 检测、只能等满 20s；反过来绕湖绕山时距离暂时不缩短，20s 又会误杀正常
// 绕路。现在按 5s 窗口判定「有意义进展」：窗口内移动 ≥1.5 格或与目标
// 距离缩短 ≥0.75 格才算进展（挖路豁免）；连续 10s 无有意义进展判卡住；
// 一直在移动但距离不缩短（绕路）允许继续，但受 ETA 上限约束——无距离
// 进展时长超过 min(90s, max(25s, 起始距离×1.2s)) 仍判卡住，防绕圈烧满
// 工具 watchdog。纯函数便于本地 mock 测试。
function navStagnation(state, pos, d, now, digging) {
  if (d < state.best - 1) { state.best = d; state.lastDistProgress = now }
  if (now - state.anchorAt >= 5000) {
    const moved = pos && state.anchorPos ? Math.hypot(pos.x - state.anchorPos.x, pos.y - state.anchorPos.y, pos.z - state.anchorPos.z) : 0
    const improved = state.anchorBest - state.best
    if (moved >= 1.5 || improved >= 0.75) state.lastMeaningful = now
    state.anchorAt = now; state.anchorPos = pos ? { x: pos.x, y: pos.y, z: pos.z } : null; state.anchorBest = state.best
  }
  if (digging) { state.lastMeaningful = now; state.lastDistProgress = now; return false }
  const etaCapMs = Math.min(90000, Math.max(25000, state.startDist * 1200))
  return (now - state.lastMeaningful > 10000) || (now - state.lastDistProgress > etaCapMs)
}
// 低血寻路刹停（吸收 Vinciepincie/bulba-pathfinder src/plugin.ts 的
// minHealth/checkMinHealth：血低于地板且身体有支撑时停目标，不在半空停）。
// 适配：旧逻辑 survivalReflex 只在工具步与步之间吃东西，一次长 goto 途中
// 被怪追打血掉到危险值也照走不误，走完（或走死）才轮到吃/逃。现寻路中
// 血从地板上方跌破 6（与 survivalReflex 吃饭阈值一致）且已落地、还没到
// 目标附近就中止回喂模型先吃/逃；出发时已低血不拦（去找食物/主人的路
// 不能断），flee 显式豁免（逃命正是低血时），目标不记不可达（不是路的问题）。
const NAV_MIN_HEALTH = 6
function lowHealthNavStop(startHp, hp, onGround, dist, range) { // 纯函数
  return typeof startHp === 'number' && typeof hp === 'number' &&
    startHp > NAV_MIN_HEALTH && hp <= NAV_MIN_HEALTH && hp > 0 &&
    onGround !== false && dist > range + 1
}
// 有界寻路预算（吸收 cxk1923455/minecraft-ai-companion hiyori.8 的 pathfinder-budget：
// 时间切片限不了 A* 前沿大小，searchRadius 默认 -1 无限扩展，不可达远目标在手机上
// 撑爆堆 OOM 丢长任务）：按距离给搜索半径封顶 128、thinkTimeout 封顶 8s，
// 近目标小半径快速失败回喂模型换路，远目标靠 partial 路径分段推进。
function navBudget(dist) { // 纯函数
  const d = Number.isFinite(dist) && dist >= 0 ? dist : 64
  return { searchRadius: Math.round(Math.max(48, Math.min(128, d * 1.6 + 16))), thinkTimeout: d > 96 ? 8000 : 5000 }
}
// 卡住微脱困（吸收 Syrthax/Embark-Ai mc-server/bot/locomotionRecovery.js 的
// runEscapeSequence：寻路层之下用短时按键爆发脱困，jump→strafe→reverse 逐级
// 升级，不用 pathfinder）：旧逻辑首次卡住只是原地重规划，卡在门框/栅栏/台阶
// 边时新路径仍从同一物理死点出发、常二次卡住整步报废。现在首次 STUCK 先做
// 微脱困再重规划；适配改进：每步后量实际位移、脱开 ≥1.2 格立刻停（Embark
// 盲跑全套约 3.5s），低血/液体中/悬崖刹停刚触发时不乱动，喊停即中断。
function escapeShouldRun(onGround, hp, feetName, edgeStopAt, now = Date.now()) { // 纯函数
  if (!onGround || !(hp > NAV_MIN_HEALTH)) return false
  if (/water|lava/.test(feetName || '')) return false
  if (edgeStopAt && now - edgeStopAt < 3000) return false // 刚因悬崖刹停，别再往外冲
  return true
}
function escapeDisplaced(start, pos) { // 纯函数：水平位移，垂直不算（跳起不算脱困）
  if (!start || !pos) return 0
  return Math.hypot(pos.x - start.x, pos.z - start.z)
}
const ESCAPE_BURSTS = [ // [按键, 毫秒]，顺序同 Embark 升级梯
  [{ forward: true, jump: true, sprint: true }, 450],
  [{ left: true, jump: true }, 400],
  [{ right: true, jump: true }, 800], // 右移双倍：先抵消左移再探右侧
  [{ back: true, jump: true }, 500],
]
async function microEscape(bot, gen) {
  const e = bot.entity
  if (!e) return 0
  let feet = ''
  try { feet = bot.blockAt(e.position)?.name || '' } catch {}
  if (!escapeShouldRun(e.onGround, bot.health, feet, bot._edgeStop?.at)) return 0
  const start = { x: e.position.x, z: e.position.z }
  try {
    for (const [controls, ms] of ESCAPE_BURSTS) {
      if (toolCancelled(bot, gen)) break
      if (bot._edgeStop && Date.now() - bot._edgeStop.at < 1000) break // 脱困中触发悬崖刹停：停
      for (const [k, v] of Object.entries(controls)) { try { bot.setControlState(k, v) } catch {} }
      await new Promise(res => setTimeout(res, ms))
      try { bot.clearControlStates() } catch {}
      if (escapeDisplaced(start, bot.entity?.position) >= 1.2) break // 已脱开，不再乱走
      await new Promise(res => setTimeout(res, 120))
    }
  } finally { try { bot.clearControlStates() } catch {} }
  return escapeDisplaced(start, bot.entity?.position)
}
// 方向型目标不带高度（吸收 howard-bear/mineflayer docs/11-goal-y-trap.md
// 实测：explore 成功率 35%→62~100%）：flee/explore/move_away 的目标是
// 「朝某方向走 N 格」，y 只是借用当前高度。GoalNear 是三维的，等于要求
// 目的地地面高度和现在一样（±range），丘陵地形上目标本身不存在，A*
// 找不到解就超时/走几步放弃——逃跑在山坡上同理逃不掉。方向型目标改
// GoalNearXZ 只算水平距离，到达复验/停滞判定也按水平距离量；坐标型
// 目标（goto/方块/掉落物）y 是真目标，保持 GoalNear 三维。
// nav-goal-begin
function navDistance(p, pos, xzOnly) { // 纯函数
  if (!p || !pos) return Infinity
  const dx = p.x - pos.x, dz = p.z - pos.z
  if (xzOnly) return Math.hypot(dx, dz)
  const dy = p.y - pos.y
  return Math.hypot(dx, dy, dz)
}
function navGoalFor(goals, pos, r, xzOnly) { // 纯函数（goals 注入便于测）
  return xzOnly ? new goals.GoalNearXZ(pos.x, pos.z, r) : new goals.GoalNear(pos.x, pos.y, pos.z, r)
}
// nav-goal-end
// 远距分段推进（吸收 Zhu070124/minecraft-ai-companion src/behaviors.js 的
// _canReach 可行性预检：距离>150 直接拒绝，防寻路在不可达远目标上空转；
// 本 bot 不照搬拒绝——主人给的远坐标是真任务，拒绝等于丢长任务。改成
// 预检后自动分段：水平距离>128（searchRadius 封顶，见 navBudget）时先朝
// 目标方向走 64 格中转点（XZ 目标不带高度，见 navGoalFor），逐段靠近后
// 再走最后一段三维目标；单次最多 16 段（约 1024 格），再远多半是坐标
// 写错/该用 tpa，快速报错回喂而不是走十几分钟。某段失败时错误里带已
// 推进到的位置，模型重试 goto 是从新位置续走，不是从头再来。
// nav-segment-begin
const NAV_SEGMENT_TRIGGER = 128, NAV_SEGMENT_STEP = 64, NAV_SEGMENT_MAX = 16
function navWaypoint(from, pos, step = NAV_SEGMENT_STEP) { // 纯函数：朝目标 step 格的中转点，y 借当前高度
  if (!from || !pos) return null
  const dx = pos.x - from.x, dz = pos.z - from.z, d = Math.hypot(dx, dz)
  if (!(d > step)) return null
  return { x: from.x + dx / d * step, y: from.y, z: from.z + dz / d * step }
}
function navSegmentVerdict(horizDist) { // 纯函数：'direct'|'segment'|'tooFar'
  if (!Number.isFinite(horizDist) || horizDist <= NAV_SEGMENT_TRIGGER) return 'direct'
  return horizDist > NAV_SEGMENT_TRIGGER + NAV_SEGMENT_STEP * NAV_SEGMENT_MAX ? 'tooFar' : 'segment'
}
// nav-segment-end
// 挖前液体风险（吸收 firefly013/Tinycraft-Agent src/body/liquid_risk.ts 的
// digLiquidRisk/liquidReachRisk：判定必须在动作前一刻按真实方块做，从身体格
// 反向追踪液体来源——液体只能向下直落或水平扩散≤7格，反推只许向上（≤24格）
// 和同层水平扩展）。旧逻辑 mine/dig_down 挖前不查液体：矿隔墙是岩浆池、头顶
// 是水，挖开就灌到脚下，掉落物烧没、人烧死，长任务直接断，模型还不知道为啥。
// 适配：岩浆只要能流到身体就跳过这块；水只在「挖开这块才会引水过来」时跳过
// （路径经过被挖格），免得岸边/浅滩的矿全被误杀；已站在水里挖矿不拦水。
// 挖脚下支撑时把坠落路径也算身体格（落点旁的岩浆同样致命）。
// liquid-risk-begin
function liquidDigRisk(getBlock, feet, target) { // 纯函数：返回 'lava'|'water'|null
  const F = { x: Math.floor(feet.x), y: Math.floor(feet.y + 0.1), z: Math.floor(feet.z) }
  const T = { x: Math.floor(target.x), y: Math.floor(target.y), z: Math.floor(target.z) }
  const kindOf = b => !b ? null : b.name === 'lava' || b.name === 'flowing_lava' ? 'lava' : b.name === 'water' || b.name === 'flowing_water' ? 'water' : null
  const passable = b => !!b && b.boundingBox === 'empty'
  const inWater = kindOf(getBlock(F.x, F.y, F.z)) === 'water'
  const body = [F, { x: F.x, y: F.y + 1, z: F.z }]
  if (T.x === F.x && T.z === F.z && T.y === F.y - 1) { // 挖脚下支撑：坠落路径算身体格
    for (let y = F.y - 1; y > F.y - 65; y--) {
      const b = y === T.y ? null : getBlock(F.x, y, F.z)
      if (y !== T.y && !passable(b) && !kindOf(b)) break // 落到实心支撑为止
      body.push({ x: F.x, y, z: F.z })
      if (kindOf(b)) break
    }
  }
  let waterRisk = false
  const seen = new Map() // key -> 最小水平预算消耗，防 BFS 爆炸
  const queue = body.map(c => ({ ...c, h: 0, up: 0, via: false }))
  while (queue.length) {
    const c = queue.shift()
    const key = c.x + ',' + c.y + ',' + c.z + ',' + (c.via ? 1 : 0)
    if (seen.has(key) && seen.get(key) <= c.h) continue
    seen.set(key, c.h)
    if (seen.size > 6000) break // 预算上限：判定不完就按已查结果，不卡死手机
    const isTarget = c.x === T.x && c.y === T.y && c.z === T.z
    const b = isTarget ? null : getBlock(c.x, c.y, c.z)
    const kind = kindOf(b)
    if (kind === 'lava') return 'lava'
    if (kind === 'water' && c.via && !inWater) waterRisk = true
    if (!isTarget && !passable(b) && !kind) continue // 实心/未加载格液体过不来
    if (c.via && body.some(cc => cc.x === c.x && cc.y === c.y && cc.z === c.z)) continue // 绕回身体格的假路径不算（岸边水误报）
    const via = c.via || isTarget
    if (c.up < 24) queue.push({ x: c.x, y: c.y + 1, z: c.z, h: 0, up: c.up + 1, via })
    if (c.h < 7) for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]])
      queue.push({ x: c.x + dx, y: c.y, z: c.z + dz, h: c.h + 1, up: c.up, via })
  }
  return waterRisk ? 'water' : null
}
function digLiquidRisk(bot, target) {
  if (!bot.entity) return null
  return liquidDigRisk((x, y, z) => { try { return bot.blockAt(new Vec3(x, y, z)) } catch { return null } }, bot.entity.position, target)
}
// liquid-risk-end
async function gotoNear(bot, pos, range, opts) {
  if (agentRunning) setStatus('寻路中')
  // 进展感知寻路（吸收 MC-CIV 的 thinkTimeout + 无进展放弃）：不可达/被堵目标
  // 不再挂满工具 watchdog 的 180s，20s 没靠近就快速报错回喂模型换目标/换路线；
  // 只要在持续靠近，长途跋涉不受影响。
  // 卡住自动重规划（吸收 mineflayer-baritone executor 的 stuck→replan，挖方块时
  // 豁免）：第一次卡住不直接放弃，先停下从当前位置重新寻路一次（门框/拐角卡住
  // 多半换条路就通），第二次仍卡才报错；另加到达复验，goto 正常返回但实际没到
  // 不许假报到达。主人喊停（taskToken 变）绝不重试。
  const r = range ?? 2
  const token = taskToken
  const gen = bot._toolGen
  bot._edgeStop = null
  bot._doorStop = null // 锁门标记同理，只认本次寻路期间新发生的
  bot._lagStop = null // 本次寻路开始前的旧卡顿标记不算数，只认寻路期间新发生的
  const xzOnly = !!(opts && opts.xzOnly)
  const dist = () => bot.entity ? navDistance(bot.entity.position, pos, xzOnly) : Infinity
  const remembered = dist() > r + 2 ? recentUnreachable(pos, bot.entity?.position) : null
  if (remembered) throw new Error('这个地点约10分钟内刚寻路失败过（' + remembered.reason + '），已记住不再重复走同一条死路；换个目标，或先走到16格外的另一个方向再接近，或等几分钟再试')
  const heapRatio = heapTooHigh()
  if (heapRatio) throw new Error('手机内存压力过高（堆已用 ' + Math.round(heapRatio * 100) + '%），已停止扩展寻路防进程崩溃丢任务；先 goto 一个 16 格内的近处中转点分段走，或等一会儿再试，不要直接寻路去远目标')
  if (!(opts && opts.noSegment) && bot.entity) { // 远距自动分段（见 navSegmentVerdict）
    const horiz = () => Math.hypot(pos.x - bot.entity.position.x, pos.z - bot.entity.position.z)
    const verdict = navSegmentVerdict(horiz())
    if (verdict === 'tooFar') throw new Error('目标在约 ' + Math.round(horiz()) + ' 格外，太远不直接走（坐标可能写错）；确认坐标无误就用 tpa 传送，或分多次 goto 朝目标方向逐步靠近，不要一次给上千格外的坐标')
    if (verdict === 'segment') {
      for (let seg = 0; seg < NAV_SEGMENT_MAX && horiz() > NAV_SEGMENT_TRIGGER; seg++) {
        if (token !== taskToken || toolCancelled(bot, gen)) throw new Error('已取消（喊停/超时/世界事件），停止寻路')
        const wp = navWaypoint(bot.entity.position, pos)
        if (!wp) break
        log('[寻路] 远距分段第 ' + (seg + 1) + ' 段：先朝目标走约 ' + NAV_SEGMENT_STEP + ' 格（还剩约 ' + Math.round(horiz()) + ' 格）')
        try { await gotoNear(bot, new Vec3(wp.x, wp.y, wp.z), 3, { xzOnly: true, noSegment: true, allowLowHealth: !!(opts && opts.allowLowHealth) }) }
        catch (e) {
          if (token !== taskToken || toolCancelled(bot, gen)) throw e
          const p = bot.entity.position
          throw new Error('远距分段第 ' + (seg + 1) + ' 段没走通（' + e.message + '）；已推进到 ' + Math.round(p.x) + ',' + Math.round(p.y) + ',' + Math.round(p.z) + '，离终点还剩约 ' + Math.round(horiz()) + ' 格，进度没丢：感知周围换路线后重试 goto 同一终点会从这里续走，不要改终点坐标')
        }
      }
    }
  }
  const budget = navBudget(dist())
  bot.pathfinder.searchRadius = budget.searchRadius
  bot.pathfinder.thinkTimeout = budget.thinkTimeout
  for (let attempt = 0; attempt < 2; attempt++) {
    let timer
    const startNow = Date.now()
    const navState = { best: dist(), startDist: dist(), lastDistProgress: startNow, lastMeaningful: startNow, anchorAt: startNow, anchorPos: bot.entity ? { x: bot.entity.position.x, y: bot.entity.position.y, z: bot.entity.position.z } : null, anchorBest: dist() }
    const startHp = bot.health
    const stuck = new Promise((_, reject) => {
      timer = setInterval(() => {
        if (toolCancelled(bot, gen)) { clearInterval(timer); reject(new Error('CANCELLED')); return }
        const d = dist(), now = Date.now()
        if (bot._edgeStop && now - bot._edgeStop.at < 2000 && d > r + 1) { // 悬崖刹停：不等卡住计时，立刻回喂换路线
          clearInterval(timer)
          reject(new Error('EDGE:' + (Number.isFinite(bot._edgeStop.drop) ? bot._edgeStop.drop : '8+')))
          return
        }
        if (bot._doorStop && d > r + 1) { // 前方门点了没开（锁门/领地拒绝，已拉黑当墙）：立刻重规划绕行，不顶门等卡住
          clearInterval(timer)
          try { bot.pathfinder.setGoal(null); bot.clearControlStates() } catch {}
          reject(new Error('DOOR:' + Math.round(d)))
          return
        }
        if (bot._lagStop) { // 事件循环刚堵死过：中止寻路让出循环，防 keep-alive 超时被踢丢长任务
          clearInterval(timer)
          try { bot.pathfinder.setGoal(null); bot.clearControlStates() } catch {}; startBrake(bot)
          reject(new Error('LAG:' + (bot._lagStop.lagMs / 1000).toFixed(1)))
          return
        }
        if (!(opts && opts.allowLowHealth) && lowHealthNavStop(startHp, bot.health, bot.entity && bot.entity.onGround, d, r)) {
          clearInterval(timer)
          try { bot.pathfinder.setGoal(null); bot.clearControlStates() } catch {}; startBrake(bot)
          reject(new Error('LOWHP:' + Math.round(bot.health)))
          return
        }
        if (heapTooHigh()) { // 寻路中堆爆涨：中止扩展，保进程
          clearInterval(timer)
          try { bot.pathfinder.setGoal(null); bot.clearControlStates() } catch {}; startBrake(bot)
          reject(new Error('HEAP'))
          return
        }
        if (navStagnation(navState, bot.entity?.position, d, now, !!bot.targetDigBlock) && d > r + 1) {
          clearInterval(timer)
          try { bot.pathfinder.setGoal(null); bot.clearControlStates() } catch {}; startBrake(bot)
          reject(new Error('STUCK:' + Math.round(d)))
        }
      }, 1000)
    })
    const nav = bot.pathfinder.goto(navGoalFor(goals, pos, r, xzOnly))
    nav.catch(() => {}) // 无进展放弃后 goto 的迟到拒绝不算未处理异常
    try {
      await Promise.race([nav, stuck])
      if (dist() <= r + 2.5) { clearUnreachableNear(pos); return } // 到达复验通过，清除不可达记忆
      if (attempt || token !== taskToken) { if (token === taskToken) rememberUnreachable(pos, bot.entity?.position, '寻路结束但没真正到达'); throw new Error('寻路结束但没真正到达（还差约 ' + Math.round(dist()) + ' 格），可能被堵或目标不可达；换个目标或先感知周围找路') }
      log('[寻路] 返回但未到达，自动重新寻路一次')
    } catch (e) {
      if (token !== taskToken || toolCancelled(bot, gen)) throw new Error('已取消（喊停/超时/世界事件），停止寻路') // 主人已喊停或工具已超时，不重试
      if (/^LOWHP:/.test(e.message || '')) throw new Error('寻路途中血量跌到 ' + e.message.slice(6) + ' 已刹停（目标本身没问题，别记死路）；先 eat 吃东西回血、或 flee 逃离追打你的怪，血回上来再继续原任务，不要带伤硬走')
      if (e.message === 'HEAP') throw new Error('寻路中手机内存压力过高已中止（防进程 OOM 崩溃丢任务）；先 goto 一个 16 格内的近处中转点分段走，或等一会儿再试')
      if (/^LAG:/.test(e.message || '')) throw new Error('寻路期间事件循环卡顿 ' + e.message.slice(4) + 's 已中止寻路（防 keep-alive 超时被踢丢任务，目标本身未必不可达）；先 goto 一个 16 格内的近处中转点分段走，不要直接寻路去远目标')
      if (!/^(STUCK|EDGE|DOOR):/.test(e.message || '')) throw e
      const edge = e.message.startsWith('EDGE:'), door = e.message.startsWith('DOOR:')
      if (attempt) { rememberUnreachable(pos, bot.entity?.position, edge ? '前方悬崖刹停' : door ? '前方门锁着打不开' : '重规划后仍卡住')
        const stalls = edge || door ? 0 : recordNavStall() // 频率守卫：5分钟内卡住≥5次=被困，先脱困
        if (stalls < 0) log('[寻路] 5分钟内卡住 ' + (-stalls) + ' 次，判定被困，要求先脱困')
        throw new Error(edge
        ? '前方是悬崖（落差约 ' + e.message.slice(5) + ' 格）已刹停防摔，换条路线绕过去或换个目标，不要朝这个方向硬走'
        : door ? '前方木门点了没开（多半被锁/领地保护），绕行重规划后仍过不去（还差约 ' + e.message.slice(5) + ' 格）；换个入口、走近一点再试，或先感知周围找路，不要顶门重试'
        : '寻路无进展已放弃：重规划后仍卡住（还差约 ' + e.message.slice(6) + ' 格），目标可能不可达或被堵；换个目标、走近一点再试，或先感知周围找路'
          + (stalls < 0 ? '。注意：你已在5分钟内寻路卡住 ' + (-stalls) + ' 次，这不是单个目标的问题，你多半被困在坑/墙角里了：立刻先脱困——感知周围，跳跃上台阶、挖开挡路的身边方块、或朝开阔方向走出16格外，脱困成功前禁止再朝任何远目标寻路' : '')) }
      if (!edge && !door) { // 首次卡住先微脱困再重规划（悬崖/锁门不脱困，直接绕行重规划）
        const moved = await microEscape(bot, gen).catch(() => 0)
        if (token !== taskToken || toolCancelled(bot, gen)) throw new Error('已取消（喊停/超时/世界事件），停止寻路')
        if (moved >= 1.2) log('[寻路] 卡住微脱困成功（挪开约 ' + moved.toFixed(1) + ' 格），重新寻路')
      }
      bot._edgeStop = null; bot._doorStop = null
      log(edge ? '[寻路] 悬崖刹停，自动绕行重规划一次' : door ? '[寻路] 前方门打不开，已拉黑，自动绕行重规划一次' : '[寻路] 卡住，自动重新寻路一次')
    } finally { clearInterval(timer) }
    await new Promise(res => setTimeout(res, 300))
  }
}
// 收获守卫（吸收 BrendanH18/minecraft-autopilot src/collect-recovery.js 的
// TOOL_LOSS 处理：没有能用的镐就停下收集并明说，不硬挖）：旧 mine 只看
// canDigBlock，镐碎了/等级不够（木镐挖铁矿、石镐挖钻石）照样把矿挖掉，
// 方块没了却不出掉落物，还计入 done 假报进度，模型只看到背包没涨。
// 现在挖前查 harvestTools：空手和背包里任何工具都收获不了就停批，
// 矿留着，先合成更高级的镐再回来挖；判定抛错时放行，不误拦正常挖掘。
// harvest-guard-begin
function canHarvestWith(block, itemTypes) { // 纯函数
  try {
    if (!block || !block.harvestTools) return true // 空手可收获
    if (typeof block.canHarvest === 'function' && block.canHarvest(null)) return true
    return (itemTypes || []).some(t => block.harvestTools[t])
  } catch { return true }
}
// harvest-guard-end
async function equipBestTool(bot, block) {
  let best = null, bestTime = Infinity
  for (const it of bot.inventory.items()) {
    const t = block.digTime(it.type, false, false, false, [], bot.entity.effects)
    if (t < bestTime) { bestTime = t; best = it }
  }
  if (best && bot.heldItem?.type !== best.type) await bot.equip(best, 'hand').catch(() => {})
}
function nearestHostile(bot, maxDist) {
  let best = null, bd = maxDist || 24
  for (const e of Object.values(bot.entities)) {
    if (!e || !e.position || !HOSTILES.has(e.name)) continue
    const d = e.position.distanceTo(bot.entity.position)
    if (d < bd) { bd = d; best = e }
  }
  return best
}

// ---- 读书：从物品 NBT/components 里提取书名/作者/页面文字 ----
function deepPlain(v, depth) { // Map/组件结构转普通对象，防循环
  if (v === null || typeof v !== 'object' || (depth || 0) > 12) return v
  if (v instanceof Map) { const o = {}; for (const [k, val] of v) o[String(k)] = deepPlain(val, (depth || 0) + 1); return o }
  if (Array.isArray(v)) return v.map(x => deepPlain(x, (depth || 0) + 1))
  const o = {}; for (const k of Object.keys(v)) { try { o[k] = deepPlain(v[k], (depth || 0) + 1) } catch {} }
  return o
}
function bookText(v) { // 页面/标题可能是纯文本、JSON 组件字符串、{raw,filtered} 或组件对象
  if (v === null || v === undefined) return ''
  if (typeof v === 'object') {
    if (typeof v.raw === 'string') return bookText(v.raw)
    if (typeof v.filtered === 'string') return bookText(v.filtered)
    return textOf(v)
  }
  const str = String(v)
  if (/^\s*[[{]/.test(str)) { try { return textOf(JSON.parse(str)) } catch {} }
  return str.replace(/§[0-9a-fk-or]/gi, '')
}
function findBookData(node, depth, acc) { // 递归找带 pages 的对象（兼容旧 NBT 与新 components）
  if (!node || typeof node !== 'object' || (depth || 0) > 12) return acc
  if (Array.isArray(node.pages) && node.pages.length && !acc.pages) {
    acc.pages = node.pages
    if (node.title !== undefined) acc.title = node.title
    if (node.author !== undefined) acc.author = node.author
  }
  if (acc.title === undefined && node.title !== undefined && (node.author !== undefined || node.pages)) acc.title = node.title
  if (acc.author === undefined && node.author !== undefined) acc.author = node.author
  for (const k of Object.keys(node)) findBookData(node[k], (depth || 0) + 1, acc)
  return acc
}
const CMD_WHITELIST = ['tpa', 'tpaccept', 'tpdeny', 'home', 'sethome', 'delhome', 'spawn', 'rtp', 'pure', 'purelist', 'msg', 'warp', 'back', 'kit']
// 送达计数（见 give_item）：只认接收人本人捡到的同名物品，别人捡/自己
// 捡回都不算送达；getDroppedItem 缺失或抛错时忽略该事件不崩。
function makeCollectCounter(who, itemName, state) {
  return (collector, itemEntity) => {
    try {
      if (!collector || collector.username !== who) return
      const d = itemEntity && itemEntity.getDroppedItem ? itemEntity.getDroppedItem() : null
      if (d && d.name === itemName) state.given += d.count || 1
    } catch {}
  }
}
// 不可达连败早停（吸收 Luccama700/DragonRunner src/agent/library/no_way.js
// noWayFromHere：原项目实测站在桥上 collect，40 个目标全无路，bot 在桥两端
// 来回走 65 秒一无所获）：旧 mine 够不着要试满 5 处、collect_items 试满 20 件
// 才返回，每处寻路白等十几秒，长任务大半耗在注定够不着的目标上。现在同一
// 区域（32 格内）连续 3 个目标够不着且期间零收获，就判定「从这里够不着」
// 立刻停并明说先到实地/换区域；中途有收获或走出 32 格则重新计数，不误杀
// 正常换目标。纯函数便于本地 mock 测试。
const NO_WAY_MOST = 3, NO_WAY_ROUND = 32
function noWayFromHere(memo, me, gained) { // 纯函数：true=该早停
  const far = memo.at ? Math.hypot(me.x - memo.at.x, me.y - memo.at.y, me.z - memo.at.z) : Infinity
  if (!memo.count || gained > memo.gained || far > NO_WAY_ROUND) Object.assign(memo, { count: 0, at: { x: me.x, y: me.y, z: me.z }, gained })
  return ++memo.count >= NO_WAY_MOST
}
function noWayText(kind, memo, me) { // 纯渲染
  return '从这里都够不着：连续 ' + memo.count + ' 个' + kind + '在 (' + Math.floor(me.x) + ',' + Math.floor(me.y) + ',' + Math.floor(me.z) + ') 附近无路可达且一个没拿到，已提前停下不再逐个白试。先走到实地/地面或换个区域再收集，不要站在桥上、崖边或坑边硬够'
}
function deliveryVerdict(given, want) { // 纯函数
  if (given >= want && want > 0) return 'full'
  return given > 0 ? 'partial' : 'none'
}
// 配方树合成（吸收 fdsf53451001/mineflayer-mcp src/actions/craft.ts 的
// planCraft/planTargets）：旧 craft 只合成一步，模型必须自己排对
// 原木→木板→木棍→放工作台→工具的每一步，排错一步就报一句含糊的
// 「材料不够或附近没有工作台」，长任务反复撞墙。现先在模拟背包上递归
// 展开整棵配方树（变体按手头材料打分、循环配方靠 stack 截断、
// 铁锭←铁块这类逆向配方没现货不选），缺料在动手前明说缺什么、缺几个，
// 不先把材料合一半；需要工作台而附近没有、背包也没有时把工作台本身
// 纳入计划，合好自动就近放置。count = 想多拿到的个数（不是合成次数）。
function craftPlan(bot, targets) {
  const reg = bot.registry
  const start = new Map()
  for (const it of bot.inventory.items()) start.set(it.name, (start.get(it.name) || 0) + it.count)
  const inv = new Map(start), steps = [], missing = new Map(), cache = new Map()
  const recipesOf = name => {
    if (!cache.has(name)) {
      const id = reg.itemsByName[name]?.id
      let rs = []
      try { rs = id == null ? [] : (bot.recipesAll ? bot.recipesAll(id, null, true) : []) } catch { rs = [] }
      cache.set(name, (rs || []).filter(r => r.result && r.result.id === id))
    }
    return cache.get(name)
  }
  const parts = r => (r.delta || []).filter(d => d.count < 0).map(d => ({ name: reg.items[d.id]?.name, count: -d.count })).filter(p => p.name)
  const makes = r => Math.max(1, r.result?.count || (r.delta || []).find(d => d.count > 0)?.count || 1)
  const madeFrom = (ing, name) => recipesOf(ing).some(r => parts(r).some(p => p.name === name))
  function solve(name, need, depth, stack, inv, steps, missing) {
    const have = inv.get(name) || 0
    if (have >= need) { inv.set(name, have - need); return }
    need -= have; inv.set(name, 0)
    if (depth > 6 || stack.has(name) || !reg.itemsByName[name]) { missing.set(name, (missing.get(name) || 0) + need); return }
    const held = [...inv].filter(([, v]) => v > 0).map(([k]) => k)
    const score = p => {
      const h = inv.get(p.name) || 0
      if (h >= p.count) return 3
      const mat = p.name.split('_')[0]
      if (held.some(x => x.startsWith(mat + '_') || x === mat)) return 2 + h / p.count
      return h / p.count
    }
    const variants = recipesOf(name)
      .filter(r => parts(r).length && !parts(r).some(p => p.name === name))
      .filter(r => !parts(r).some(p => madeFrom(p.name, name) && (inv.get(p.name) || 0) < p.count)) // 逆向配方（铁块→铁锭）没现货不选
      .map(r => ({ r, s: parts(r).reduce((s, p) => s + score(p), 0) / parts(r).length }))
      .sort((a, b) => b.s - a.s).slice(0, 16)
    if (!variants.length) { missing.set(name, (missing.get(name) || 0) + need); return }
    let best = null
    for (const { r } of variants) {
      const times = Math.ceil(need / makes(r))
      const t = { inv: new Map(inv), steps: [], missing: new Map() }
      for (const p of parts(r)) solve(p.name, p.count * times, depth + 1, new Set([...stack, name]), t.inv, t.steps, t.missing)
      t.steps.push({ item: name, times, makes: makes(r), table: !!r.requiresTable, recipe: r })
      t.total = [...t.missing.values()].reduce((a, b) => a + b, 0)
      if (!best || t.total < best.total || (t.total === best.total && t.steps.length < best.steps.length)) best = t
      if (best.total === 0) break
    }
    for (const [k, v] of best.inv) inv.set(k, v)
    inv.set(name, (inv.get(name) || 0) + best.steps.at(-1).times * best.steps.at(-1).makes - need)
    steps.push(...best.steps)
    for (const [k, v] of best.missing) missing.set(k, (missing.get(k) || 0) + v)
  }
  for (const [name, count] of targets) solve(name, count + (start.get(name) || 0), 0, new Set(), inv, steps, missing)
  return { steps, missing }
}
function countInv(bot, name) { return bot.inventory.items().filter(i => i.name === name).reduce((s, i) => s + i.count, 0) }
async function ensureCraftTable(bot) {
  const id = bot.registry.blocksByName.crafting_table.id
  const near = bot.findBlock({ matching: id, maxDistance: 32 })
  const carried = countInv(bot, 'crafting_table') > 0
  const useNear = async () => { await gotoNear(bot, near.position, 3).catch(() => {}); const b = bot.blockAt(near.position); return b && b.name === 'crafting_table' && bot.entity.position.distanceTo(b.position) <= 5 ? b : null }
  if (near && (!carried || near.position.distanceTo(bot.entity.position) <= 8)) { const b = await useNear(); if (b) return b }
  if (carried) { // 就近放一个，免得为远处的工作台穿越地形
    const it = bot.inventory.items().find(i => i.name === 'crafting_table')
    const p = bot.entity.position.floored()
    for (const off of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [2, 0, 0], [0, 0, 2]]) {
      const dest = p.offset(off[0], off[1], off[2]), below = bot.blockAt(dest.offset(0, -1, 0)), at = bot.blockAt(dest)
      if (!below || /^(air|cave_air|void_air|water|lava)$/.test(below.name) || !at || !/^(air|cave_air|void_air|short_grass|tall_grass|fern|snow)$/.test(at.name)) continue
      await bot.equip(it, 'hand').catch(() => {})
      await placeBlockAck(bot, below, new Vec3(0, 1, 0))
      await new Promise(r => setTimeout(r, 600))
      const landed = bot.blockAt(dest)
      if (landed && landed.name === 'crafting_table') return landed
    }
  }
  if (near) { const b = await useNear(); if (b) return b }
  throw new Error('需要工作台但附近没有、背包里也没有（或放不下），先找块平地或带一个工作台再合成')
}
const tools = {
  async goto(bot, a) { await gotoNear(bot, new Vec3(+a.x, +a.y, +a.z), 1); const p = bot.entity.position; return '已到达 ' + Math.round(p.x) + ',' + Math.round(p.y) + ',' + Math.round(p.z) },
  async come(bot, a) {
    const t = bot.players[a.player || cfg.owner]?.entity
    if (!t) throw new Error('看不见主人，距离太远或不在同一世界，建议用 tpa')
    await gotoNear(bot, t.position, 2); return '已走到主人身边'
  },
  async follow(bot, a) {
    const t = bot.players[a.player || cfg.owner]?.entity
    if (!t) throw new Error('看不见主人，无法跟随')
    bot.pathfinder.setGoal(new goals.GoalFollow(t, 2), true); return '开始跟随主人'
  },
  async stop_follow(bot) { bot.pathfinder.setGoal(null); bot.clearControlStates(); await brakeToStop(bot); return '已停止移动/跟随' },
  async mine(bot, a) {
    const count = Math.min(parseInt(a.count || '1', 10) || 1, 64)
    const ids = Object.values(bot.registry.blocksByName).filter(b => b.name.includes(a.block)).map(b => b.id)
    if (!ids.length) throw new Error('没有叫 ' + a.block + ' 的方块')
    let done = 0
    if (agentRunning) setStatus('挖矿 0/' + count + ' ' + a.block)
    // 失败黑名单（吸收 minecraft-agent-swarm 的 immobile-watchdog 教训：卡在同一
    // 目标上反复重试是最常见的长任务死法）：够不着/挖不动的方块记下来换下一个，
    // 不再对同一块不可达的矿每轮白等 20s 寻路超时、循环 count 次才返回。
    const dead = new Set(); let fails = 0; let liquidSkips = 0; let harvestStop = ''
    const noWay = {}; let noWayStop = '' // 不可达连败早停（见 noWayFromHere）
    const keyOf = p => p.x + ',' + p.y + ',' + p.z
    const gen = bot._toolGen
    for (let i = 0; i < count && fails < 5; i++) {
      if (toolCancelled(bot, gen)) throw new Error('已取消（喊停/超时/世界事件），停止挖掘，已挖 ' + done + ' 个')
      const spots = bot.findBlocks({ matching: ids, maxDistance: 48, count: 16 })
      const spot = spots.find(p => !dead.has(keyOf(p)))
      if (!spot) break
      await gotoNear(bot, spot, 3).catch(() => {})
      const block = bot.blockAt(spot)
      const liquid = block && bot.canDigBlock(block) ? digLiquidRisk(bot, spot) : null
      if (block && bot.canDigBlock(block) && !canHarvestWith(block, bot.inventory.items().map(it => it.type))) {
        harvestStop = '停在 ' + spot.x + ',' + spot.y + ',' + spot.z + ' 的 ' + block.name + ' 前：当前工具等级不够/镐已碎，硬挖只会把矿挖没不出掉落物，已留着没挖；先合成更高级的镐（铁矿要石镐以上、钻石/金矿要铁镐以上、黑曜石要钻石镐）再回来挖'
        break
      } else if (liquid) { // 挖开会引岩浆/水到身上：跳过这块换下一块，不拿命换矿
        dead.add(keyOf(spot)); liquidSkips++; fails++; i--
        log('[挖掘] 跳过 ' + spot.x + ',' + spot.y + ',' + spot.z + ' 的 ' + a.block + '：挖开会引' + (liquid === 'lava' ? '岩浆' : '水') + '到身上')
      } else if (block && bot.canDigBlock(block)) {
        try {
          await equipBestTool(bot, block); await bot.dig(block)
          // 挖后回读：领地保护会回滚方块（2027-01-01 rempolon 实测同一块
          // 原木挖 3 次都在、无掉落物），还在就当挖不动换一块，不假报挖了。
          await new Promise(r => setTimeout(r, 350))
          if (bot.blockAt(spot)?.name === block.name) throw new Error('protected')
          done++; fails = 0; if (agentRunning) setStatus('挖矿 ' + done + '/' + count + ' ' + a.block)
          // 挖完走过去捡掉落物（2026-12-31 rempolon 野外实测：站 3 格外挖掉
          // 3 个原木，掉落物全留在树下没进背包，验收 0/3；2027-01-01 复测：
          // 朝树干位置寻路 GoalNear(1) 会挂住——目标在树里面不可达）。
          // 先等掉落物实体生成，朝掉落物实体走；找不到实体就朝方块位置
          // 直走贴近（不寻路），停留等拾取延迟，再继续下一块。
          await new Promise(r => setTimeout(r, 400))
          const drop = Object.values(bot.entities).find(e => e && e.name === 'item' && e.position && e.position.distanceTo(spot) <= 6)
          const target = drop ? drop.position : spot.offset(0.5, 0.5, 0.5)
          await gotoNear(bot, target, 1).catch(() => {})
          await bot.lookAt(target, true).catch(() => {})
          bot.setControlState('forward', true); bot.setControlState('jump', true)
          await new Promise(r => setTimeout(r, 1200))
          bot.setControlState('forward', false); bot.setControlState('jump', false)
          await new Promise(r => setTimeout(r, 700))
        }
        catch { dead.add(keyOf(spot)); fails++; i-- } // 挖失败不占名额，换一块
      } else { // 够不着不占名额，换一块；同区域连着 3 处够不着零收获就早停
        dead.add(keyOf(spot)); fails++; i--
        if (noWayFromHere(noWay, bot.entity.position, done)) { noWayStop = noWayText(a.block, noWay, bot.entity.position); break }
      }
    }
    const liquidNote = liquidSkips ? '（另跳过 ' + liquidSkips + ' 处挖开会引岩浆/水的，别硬挖那几块，换位置/先堵液体再说）' : ''
    if (!done) throw new Error(harvestStop || noWayStop || ('附近48格内没找到可挖的 ' + a.block + (dead.size ? '（试了 ' + dead.size + ' 处都够不着/挖不动，可能被堵或在悬崖/水下，换个位置再试）' : '') + liquidNote))
    return '挖了 ' + done + ' 个 ' + a.block + liquidNote + (harvestStop ? '；' + harvestStop : noWayStop ? '；' + noWayStop : (done < count && dead.size ? '（另有 ' + dead.size + ' 处够不着已跳过）' : ''))
  },
  async collect_items(bot) {
    // 同 mine 的失败黑名单：够不着的掉落物（坑里/水下/墙后）只试一次就跳过，
    // 不再对同一件每轮白等 20s 寻路超时；没真走到跟前不算捡到。
    let n = 0; const tried = new Set()
    const noWay = {}; let noWayStop = '' // 不可达连败早停（见 noWayFromHere）
    const gen = bot._toolGen
    for (let i = 0; i < 20; i++) {
      if (toolCancelled(bot, gen)) throw new Error('已取消（喊停/超时/世界事件），停止捡拾')
      const drop = Object.values(bot.entities).find(e => e && e.name === 'item' && e.position && !tried.has(e.id) && e.position.distanceTo(bot.entity.position) <= 16)
      if (!drop) break
      tried.add(drop.id)
      await gotoNear(bot, drop.position, 0).catch(() => {})
      if (bot.entity.position.distanceTo(drop.position) <= 2) n++
      else if (noWayFromHere(noWay, bot.entity.position, n)) { noWayStop = noWayText('掉落物', noWay, bot.entity.position); break }
    }
    if (noWayStop) return (n ? '捡了附近 ' + n + ' 处掉落物；' : '') + noWayStop
    return n ? '捡了附近 ' + n + ' 处掉落物' : (tried.size ? '附近掉落物都够不着（可能在坑里/水下/墙后），已跳过' : '附近没有掉落物')
  },
  async craft(bot, a) {
    const item = bot.registry.itemsByName[a.item]
    if (!item) throw new Error('没有叫 ' + a.item + ' 的物品')
    const count = Math.max(1, Math.min(parseInt(a.count || '1', 10) || 1, 256))
    const gen = bot._toolGen
    let plan = craftPlan(bot, [[a.item, count]])
    if (plan.steps.some(s => s.table) && a.item !== 'crafting_table' && !countInv(bot, 'crafting_table') &&
        !bot.findBlock({ matching: bot.registry.blocksByName.crafting_table.id, maxDistance: 24 }))
      plan = craftPlan(bot, [['crafting_table', 1], [a.item, count]]) // 工作台本身纳入计划
    if (plan.missing.size) {
      const miss = [...plan.missing].map(([k, v]) => k + '×' + v).join('、')
      const noRecipe = !bot.recipesAll?.(item.id, null, true)?.length
      throw new Error(noRecipe
        ? a.item + ' 没有合成配方（可能是烧炼/挖矿/掉落获得），别用 craft 硬试'
        : '合成 ' + a.item + '×' + count + ' 还缺原材料：' + miss + '；先去收集/烧炼这些再 craft，中间材料（木板/木棍等）不用自己先合，我会自动连锁合成')
    }
    const done = []
    for (const s of plan.steps) {
      if (toolCancelled(bot, gen)) throw new Error('已取消（喊停/超时/世界事件），停止合成' + (done.length ? '；已完成：' + done.join('、') : ''))
      const table = s.table ? await ensureCraftTable(bot) : null
      const id = bot.registry.itemsByName[s.item].id
      const sig = r => (r.delta || []).map(d => d.id + ':' + d.count).join(',')
      let remaining = s.times
      for (let attempt = 0; remaining > 0; attempt++) {
        if (attempt >= 4) throw new Error('合成 ' + s.item + ' 多次没产出（服务器拒绝/背包满？），已完成：' + (done.join('、') || '无'))
        let recipes = []
        for (let w = 0; w < 4 && !recipes.length; w++) { recipes = bot.recipesFor(id, null, 1, table) || []; if (!recipes.length) await new Promise(r => setTimeout(r, 400)) } // 背包同步有延迟
        if (!recipes.length) throw new Error('合成 ' + s.item + ' 时材料对不上（背包刚变化），已完成：' + (done.join('、') || '无') + '；重新 craft 一次即可')
        const r = recipes.find(x => sig(x) === sig(s.recipe)) || recipes[0]
        const before = countInv(bot, s.item)
        try { await bot.craft(r, remaining, table) } catch (e) { if (countInv(bot, s.item) <= before && attempt >= 1) throw e }
        for (let w = 0; w < 5 && countInv(bot, s.item) < before + remaining * s.makes; w++) await new Promise(r2 => setTimeout(r2, 400))
        const got = Math.floor((countInv(bot, s.item) - before) / s.makes)
        if (got > 0) remaining -= Math.min(got, remaining)
        else if (attempt >= 1) throw new Error('合成 ' + s.item + ' 没产出（服务器拒绝或背包满，成品可能掉在地上），先 collect_items/腾背包再试')
      }
      done.push(s.item + '×' + s.times * s.makes)
    }
    return '合成了 ' + a.item + '×' + count + '（现共 ' + countInv(bot, a.item) + '）' + (done.length > 1 ? '，连锁步骤：' + done.join(' → ') : '')
  },
  async equip(bot, a) {
    const it = findItem(bot, a.item)
    if (!it) throw new Error('背包里没有 ' + a.item)
    const dest = /helmet/.test(it.name) ? 'head' : /chestplate|elytra/.test(it.name) ? 'torso' : /leggings/.test(it.name) ? 'legs' : /boots/.test(it.name) ? 'feet' : 'hand'
    await bot.equip(it, dest); return '已装备 ' + it.name + ' 到 ' + dest
  },
  async eat(bot) {
    const foods = bot.registry.foodsByName || {}
    const it = bot.inventory.items().find(i => foods[i.name])
    if (!it) throw new Error('背包里没有食物')
    await bot.equip(it, 'hand'); await bot.consume()
    return '吃了 ' + it.name + '，饥饿 ' + bot.food + '/20'
  },
  async attack_nearest(bot) {
    let target = nearestHostile(bot, 24)
    if (target && target.name === 'creeper') { // 跳过苦力怕打别的怪；只有苦力怕就拒绝近战
      const others = Object.values(bot.entities).filter(e => e && e.position && e.name !== 'creeper' && HOSTILES.has(e.name) && e.position.distanceTo(bot.entity.position) <= 24)
      target = others.sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0] || null
      if (!target) throw new Error('附近只有苦力怕，近战会引爆；建议用 flee 退开，不要 attack_nearest')
    }
    if (!target) throw new Error('附近24格没有敌对生物')
    const weapon = bot.inventory.items().find(i => /sword|axe/.test(i.name))
    if (weapon) await bot.equip(weapon, 'hand').catch(() => {})
    const name = target.name
    const t0 = Date.now()
    const gen = bot._toolGen
    while (target.isValid && Date.now() - t0 < 20000) {
      if (toolCancelled(bot, gen)) throw new Error('已取消（喊停/超时/世界事件），停止攻击')
      if (target.position.distanceTo(bot.entity.position) > 3) await gotoNear(bot, target.position, 2).catch(() => {})
      await bot.lookAt(target.position.offset(0, target.height * 0.8, 0), true).catch(() => {})
      bot.attack(target)
      await new Promise(r => setTimeout(r, 600))
    }
    return target.isValid ? '打了 ' + name + ' 一阵，还没打死' : '已击杀 ' + name
  },
  async flee(bot) {
    const h = nearestHostile(bot, 24)
    const p = bot.entity.position
    let dx = 16, dz = 0
    if (h) { const vx = p.x - h.position.x, vz = p.z - h.position.z; const len = Math.hypot(vx, vz) || 1; dx = vx / len * 16; dz = vz / len * 16 }
    await gotoNear(bot, new Vec3(p.x + dx, p.y, p.z + dz), 2, { allowLowHealth: true, xzOnly: true }).catch(() => {})
    return '已逃离到 ' + Math.round(bot.entity.position.x) + ',' + Math.round(bot.entity.position.z)
  },
  async place_block(bot, a) {
    // 放置回读验证（吸收 NoblerWorks-HQ/minecraft-agentic src/repair.js
    // missingBlocks/failureReport：放完等服务器回声再回读世界，缺了才
    // 诊断「下面是什么/此处现在是什么」）：旧逻辑 placeBlock 不抛错就报
    // 成功，服务器拒绝（无支撑的火把/门、目标被占、纯净模式拦截）时模型
    // 拿着假进展继续下一步，建筑类长任务越盖越缺还不自知。现在每面依托
    // 放完等 600ms 回读目标格：真落位才报成功，没落位换一面依托再试，
    // 全失败抛带诊断的错误逼模型补支撑/换位置，别原样重试。
    const it = findItem(bot, a.block)
    if (!it) throw new Error('背包里没有 ' + a.block)
    const dest = new Vec3(Math.floor(+a.x), Math.floor(+a.y), Math.floor(+a.z))
    await gotoNear(bot, dest, 3).catch(() => {})
    const at0 = bot.blockAt(dest)
    if (at0 && at0.name === it.name) return dest.x + ',' + dest.y + ',' + dest.z + ' 已经是 ' + it.name + '，不用再放'
    if (at0 && !/^(air|cave_air|void_air|water|lava|short_grass|tall_grass|fern|dead_bush|snow)$/.test(at0.name))
      throw new Error('目标位置 ' + dest.x + ',' + dest.y + ',' + dest.z + ' 已被 ' + at0.name + ' 占着，放不进去；换个坐标或先挖掉它')
    await bot.equip(it, 'hand')
    let tried = 0, lastErr = ''
    for (const off of [[0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]]) {
      const ref = bot.blockAt(dest.offset(off[0], off[1], off[2]))
      if (!ref || /^(air|cave_air|void_air|water|lava)$/.test(ref.name)) continue
      tried++
      await placeBlockAck(bot, ref, new Vec3(-off[0], -off[1], -off[2])) // 超时/拒绝不干等，回读说了算
      await new Promise(r => setTimeout(r, 600)) // 等服务器回声，太早回读会误报没落位
      const landed = bot.blockAt(dest)
      if (landed && landed.name !== 'air' && landed.name !== 'cave_air')
        return '已在 ' + dest.x + ',' + dest.y + ',' + dest.z + ' 放置 ' + it.name + '（回读确认是 ' + landed.name + '）'
      lastErr = '放出去了但没落位'
    }
    if (!tried) throw new Error('目标位置周围没有可依托的方块')
    const below = bot.blockAt(dest.offset(0, -1, 0))?.name || '未知'
    const nowAt = bot.blockAt(dest)?.name || '未知'
    throw new Error(it.name + ' 在 ' + dest.x + ',' + dest.y + ',' + dest.z + ' 没放上（' + lastErr + '）：它下面是 ' + below + '、此处现在是 ' + nowAt + '；火把/门/梯子/植物/沙子等需要支撑，先在下面或旁边补一块实心方块再放，或换个位置，别原样重试')
  },
  async interact_block(bot, a) {
    const ids = Object.values(bot.registry.blocksByName).filter(b => b.name.includes(a.block)).map(b => b.id)
    const found = bot.findBlock({ matching: ids, maxDistance: 48 })
    if (!found) throw new Error('附近48格没找到 ' + a.block)
    await gotoNear(bot, found.position, 3)
    const block = bot.blockAt(found.position)
    await bot.lookAt(block.position.offset(0.5, 0.5, 0.5), true).catch(() => {})
    await bot.activateBlock(block)
    return '已右键 ' + block.name + '（' + block.position.x + ',' + block.position.y + ',' + block.position.z + '）'
  },
  async sleep(bot) {
    const ids = Object.values(bot.registry.blocksByName).filter(b => b.name.endsWith('_bed')).map(b => b.id)
    const found = bot.findBlock({ matching: ids, maxDistance: 48 })
    if (!found) throw new Error('附近48格没有床')
    await gotoNear(bot, found.position, 2)
    await bot.sleep(bot.blockAt(found.position))
    return '已躺下睡觉'
  },
  async open_chest_deposit(bot, a) { return chestMove(bot, a, true) },
  async open_chest_withdraw(bot, a) { return chestMove(bot, a, false) },
  // 送达验收（吸收 xatuke/herobrine src/actions.mjs handOver）：旧逻辑丢出
  // 即报「已给」，看不到人也照丢、对方没捡到/被别人捡走/掉坑里都算成功，
  // 长任务按假送达收工。现在：看不到接收人或走不到 4 格内不丢（防丢进
  // 虚空）；丢前 lookAt 对方；只认 playerCollect 里接收人本人捡到的同名
  // 物品计数，等最多 8 秒（拾取有延迟）；全额确认才报送达，部分确认报
  // 还差多少，零确认抛错且明说别重复丢（地上那份先让对方捡）。
  async give_item(bot, a) {
    const it = findItem(bot, a.item)
    if (!it) throw new Error('背包里没有 ' + a.item)
    const who = a.player || cfg.owner
    const t = bot.players[who]?.entity
    if (!t) throw new Error('看不到 ' + who + '，没丢物品：先让他走近或用 tpa/come 靠近后再给，别隔空丢')
    await gotoNear(bot, t.position, 2).catch(() => {})
    const target = bot.players[who]?.entity
    if (!target || target.position.distanceTo(bot.entity.position) > 4)
      throw new Error('走不到 ' + who + ' 身边 4 格内，没丢物品：先靠近再给，隔远丢只会掉地上被别人捡')
    const have = bot.inventory.items().filter(i => i.name === it.name).reduce((s, i) => s + i.count, 0)
    const want = Math.min(parseInt(a.count || '1', 10) || 1, have)
    const state = { given: 0 }
    const onCollect = makeCollectCounter(who, it.name, state)
    bot.on('playerCollect', onCollect)
    try {
      try { await bot.lookAt(target.position.offset(0, 1.2, 0), true) } catch {}
      let pending = want
      while (pending > 0) { // 跨堆丢：单堆不够时逐堆补齐
        const stack = bot.inventory.items().find(i => i.name === it.name)
        if (!stack) break
        const n = Math.min(pending, stack.count)
        await bot.toss(stack.type, null, n)
        pending -= n
      }
      const end = Date.now() + 8000
      while (Date.now() < end && state.given < want) await new Promise(r => setTimeout(r, 250))
    } finally { bot.removeListener('playerCollect', onCollect) }
    const v = deliveryVerdict(state.given, want)
    if (v === 'full') return '已确认 ' + who + ' 捡到 ' + it.name + ' x' + state.given + '，送达完成'
    if (v === 'partial') return '只确认 ' + who + ' 捡到 ' + it.name + ' x' + state.given + '/' + want + '，还差 ' + (want - state.given) + ' 个没确认送达：先让对方把地上的捡完再补，别当已给完'
    throw new Error('已丢出 ' + it.name + ' x' + want + ' 但 8 秒内没确认 ' + who + ' 捡到，物品可能还在地上：别重复丢，先让对方走近捡起或确认背包')
  },
  async tpa(bot, a) { sayChat(bot, '/tpa ' + (a.player || cfg.owner)); return '已发送传送请求，等对方接受' },
  async server_command(bot, a) {
    let cmd = String(a.cmd || '').trim()
    if (cmd && !cmd.startsWith('/')) cmd = '/' + cmd // 模型常漏斜杠，自动补
    const m = cmd.match(/^\/([a-z]+)( [\w\- ]*)?$/)
    if (!m || !CMD_WHITELIST.includes(m[1])) throw new Error('命令不在白名单: ' + cmd + '。这条指令不允许使用，换别的方法，不要再试这条指令')
    sayChat(bot, cmd); return '已执行服务器命令 ' + cmd
  },
  async use_item(bot) {
    if (!bot.heldItem) throw new Error('手里没拿东西，先用 equip 拿上物品再右键使用')
    const name = bot.heldItem.name
    bot.activateItem()
    await new Promise(r => setTimeout(r, 500))
    return '已右键使用手持物品 ' + name
  },
  async read_book(bot, a) {
    const items = bot.inventory.items()
    const book = (a.item ? findItem(bot, a.item) : null)
      || items.find(i => i.name === 'written_book')
      || items.find(i => i.name === 'writable_book')
      || items.find(i => /book/.test(i.name))
    if (!book) throw new Error('背包里没有书（written_book/writable_book 都没有），先确认书在不在背包里')
    const sources = [book.nbt, book.components, book.componentMap, book.rawComponents]
      .filter(Boolean).map(x => deepPlain(unwrap(x)))
    let data = { pages: null }
    for (const src of sources) { data = findBookData(src, 0, data); if (data.pages) break }
    if (!data.pages || !data.pages.length) {
      throw new Error('找到了 ' + book.name + '，但物品数据里没有可读的页面内容，可能是服务器插件的书、内容不在物品数据里；建议 use_item 右键打开看看，或问主人这本书怎么读')
    }
    const title = bookText(data.title) || '无标题'
    const author = bookText(data.author)
    const pages = data.pages.map((pg, i) => '【第' + (i + 1) + '页】' + bookText(pg)).join('\n')
    let out = '书名《' + title + '》' + (author ? ' 作者 ' + author : '') + ' 共' + data.pages.length + '页：\n' + pages
    if (out.length > 2000) out = out.slice(0, 2000) + '…（内容过长已截断）'
    return out
  },
  async say(bot, a) { const t = String(a.text || ''); log(C.blue + '[回复] ' + t + C.reset); return '已记录（过程话不发游戏，最终回复才发）' },
  async remember(bot, a) {
    const fact = normalizeFact(a.fact)
    if (!fact) throw new Error('fact 为空')
    const r = addFact(longFacts, fact)
    longFacts = r.list; saveFacts()
    return '已记住: ' + fact + '（共 ' + longFacts.length + '/' + FACT_CAP + ' 条' +
      (r.evicted.length ? '，已淘汰最旧的：' + r.evicted.join('；') : '') + '）'
  },
  async forget(bot, a) {
    const kw = String(a.keyword || '').trim()
    if (!kw) throw new Error('keyword 为空，不执行遗忘（空关键词会误删全部记忆）')
    const before = longFacts.length
    longFacts = longFacts.filter(f => !f.includes(kw))
    saveFacts()
    return '已忘掉 ' + (before - longFacts.length) + ' 条含「' + kw + '」的记忆'
  },
  // ---- 吸收 Mindcraft skills.js 的技能（适配版）----
  async smelt(bot, a) {
    const furnaceBlock = bot.findBlock({ matching: ['furnace','blast_furnace','smoker'].map(n=>bot.registry.blocksByName[n]?.id).filter(Boolean), maxDistance: 32 })
    if (!furnaceBlock) throw new Error('附近32格没有熔炉')
    await gotoNear(bot, furnaceBlock.position, 3)
    const furnace = await openWindowBounded(bot, () => bot.openFurnace(furnaceBlock), '熔炉')
    try { // putFuel/putInput 中途抛错也要关窗，防残留窗口吃掉下一步背包点击
      const input = bot.inventory.items().find(i => i.name === a.item)
      if (!input) throw new Error('背包没有 ' + a.item)
      const fuel = bot.inventory.items().find(i => /coal|charcoal|_log|_planks|stick/.test(i.name))
      if (!fuel) throw new Error('没有燃料（煤/木炭/原木/木板）')
      await furnace.putFuel(fuel.type, null, Math.min(fuel.count, 8))
      await furnace.putInput(input.type, null, Math.min(input.count, +(a.count||1)))
      const waitMs = Math.min(+(a.count||1), 8) * 10000 + 2000
      await new Promise(r => setTimeout(r, waitMs))
      let got = ''
      try { const out = await furnace.takeOutput(); got = out ? out.name + 'x' + out.count : '还没烧好' } catch { got = '还没烧好，稍后再取' }
      return '熔炉烧制完成，取出: ' + got
    } finally { closeWindowIfCurrent(bot, furnace) }
  },
  async discard(bot, a) {
    const item = bot.inventory.items().find(i => i.name === a.item)
    if (!item) throw new Error('背包没有 ' + a.item)
    await bot.toss(item.type, null, Math.min(item.count, +(a.count || item.count)))
    return '已丢弃 ' + a.item
  },
  async view_chest(bot) {
    const ids = ['chest','trapped_chest','barrel'].map(n=>bot.registry.blocksByName[n]?.id).filter(Boolean)
    const found = bot.findBlock({ matching: ids, maxDistance: 32 })
    if (!found) throw new Error('附近32格没有箱子')
    await gotoNear(bot, found.position, 3)
    const win = await openWindowBounded(bot, () => bot.openContainer(bot.blockAt(found.position)), '箱子')
    try {
      recordChest(bot, found.position, found.name, win.containerItems())
      const items = win.containerItems().map(i => i.name + 'x' + i.count).join(', ') || '空'
      return '箱子内容(' + found.position.x + ',' + found.position.y + ',' + found.position.z + '，已记账): ' + items
    } finally { closeWindowIfCurrent(bot, win) }
  },
  async wait(bot, a) { const sec = Math.min(+(a.seconds || 5), 120); await new Promise(r => setTimeout(r, sec * 1000)); return '已等待 ' + sec + ' 秒' },
  // 有界探索找资源（吸收 okiexia-ui/mc-ai-agent src/skills.js explore 的边走边看）：
  // 旧逻辑 mine 只扫 48 格、找不到就失败，模型只能原地重试或乱 goto 走丢；
  // 现在沿六边形环走 6 段、每段 24 格（全走完回到起点附近，不走丢），
  // 每段前后扫 48 格，找到就报坐标停下让模型 mine；单段寻路失败换下一
  // 方向继续，不因一面墙整轮放弃；全环没找到抛错并报起点坐标，模型可
  // 回起点、dig_down 换深度或换区域，而不是在原地重发 mine。
  async explore(bot, a) {
    const ids = Object.values(bot.registry.blocksByName).filter(b => b.name.includes(a.block)).map(b => b.id)
    if (!ids.length) throw new Error('没有叫 ' + a.block + ' 的方块')
    const gen = bot._toolGen
    const start = bot.entity.position.clone()
    const scan = () => bot.findBlocks({ matching: ids, maxDistance: 48, count: 1 })[0]
    const found0 = scan()
    if (found0) return '附近已有 ' + a.block + ' 在 ' + found0.x + ',' + found0.y + ',' + found0.z + '，直接 mine 即可，不用探索'
    let failedLegs = 0
    for (let leg = 0; leg < 6; leg++) {
      if (toolCancelled(bot, gen)) throw new Error('已取消（喊停/超时/世界事件），停止探索，起点在 ' + Math.floor(start.x) + ',' + Math.floor(start.y) + ',' + Math.floor(start.z))
      const ang = leg * Math.PI / 3
      const p = bot.entity.position
      if (agentRunning) setStatus('探索找 ' + a.block + ' 第' + (leg + 1) + '/6 段')
      try { await gotoNear(bot, new Vec3(p.x + Math.cos(ang) * 24, p.y, p.z + Math.sin(ang) * 24), 3, { xzOnly: true }) }
      catch (e) { if (toolCancelled(bot, gen)) throw e; failedLegs++ }
      const found = scan()
      if (found) return '探索第' + (leg + 1) + '段找到 ' + a.block + ' 在 ' + found.x + ',' + found.y + ',' + found.z + '（距你约 ' + Math.round(found.distanceTo(bot.entity.position)) + ' 格），现在 mine 它'
    }
    throw new Error('绕起点探索了一圈（6 段' + (failedLegs ? '，其中 ' + failedLegs + ' 段寻路失败' : '') + '）没找到 ' + a.block + '，起点在 ' + Math.floor(start.x) + ',' + Math.floor(start.y) + ',' + Math.floor(start.z) + '；别原地重发 mine，换深度 dig_down、换区域，或先回起点再决定')
  },
  async move_away(bot, a) {
    const dist = +(a.distance || 16); const p = bot.entity.position
    const ang = Math.random() * Math.PI * 2
    await gotoNear(bot, new Vec3(p.x + Math.cos(ang) * dist, p.y, p.z + Math.sin(ang) * dist), 2, { xzOnly: true })
    return '已移动到别处'
  },
  async dig_down(bot, a) {
    const depth = Math.min(+(a.depth || 5), 30); let dug = 0
    const gen = bot._toolGen
    for (let i = 0; i < depth; i++) {
      if (toolCancelled(bot, gen)) throw new Error('已取消（喊停/超时/世界事件），停止下挖，已挖 ' + dug + ' 格')
      const below = bot.blockAt(bot.entity.position.offset(0, -1, 0))
      if (!below || below.name === 'air' || /lava|water/.test(below.name)) break
      const liquid = digLiquidRisk(bot, below.position) // 脚下这块隔着岩浆/水或落点旁有岩浆：停，别挖穿
      if (liquid) {
        const msg = '再往下挖会引' + (liquid === 'lava' ? '岩浆' : '水') + '进来/落进' + (liquid === 'lava' ? '岩浆' : '水') + '里，已停在 y=' + Math.floor(bot.entity.position.y) + '；换个位置下挖或先堵住液体，不要原地重试 dig_down'
        if (!dug) throw new Error(msg)
        return '向下挖了 ' + dug + ' 格后停下：' + msg
      }
      if (bot.canDigBlock(below)) { await equipBestTool(bot, below); await bot.dig(below); dug++ }
      await new Promise(r => setTimeout(r, 400))
    }
    return '向下挖了 ' + dug + ' 格，现在 y=' + Math.floor(bot.entity.position.y)
  },
  async go_surface(bot) {
    const p = bot.entity.position
    await gotoNear(bot, new Vec3(p.x, 320, p.z), 2).catch(() => {})
    return '已尝试上到地面，y=' + Math.floor(bot.entity.position.y)
  },
  async place_torch(bot) {
    const torch = bot.inventory.items().find(i => i.name === 'torch')
    if (!torch) throw new Error('背包没有火把')
    await bot.equip(torch, 'hand')
    const below = bot.blockAt(bot.entity.position.offset(0, -1, 0))
    await placeBlockAck(bot, below, new Vec3(0, 1, 0))
    await new Promise(r => setTimeout(r, 400))
    const at = bot.blockAt(bot.entity.position)
    if (at && at.name === 'torch') return '已插火把（回读确认）'
    throw new Error('火把没插上（脚下是 ' + (below?.name || '未知') + '、此处是 ' + (at?.name || '未知') + '），换个位置或先放实心方块再插，别原样重试')
  },
  async status(bot) { return perception(bot) }
}
// 存取箱双边验收（吸收 Shreyas1860/Minecraft-Civilization-AI container.js
// withdraw/depositItem：不信开窗时的乐观槽位状态，关窗等同步后读背包、
// 重开同一箱子读箱内，两边增减都对上才算成功）。旧逻辑只信 deposit/
// withdraw 的 Promise resolve，且数量被第一组堆叠截断（要存 100 只存
// 一组 64 还报成功），长任务据此误判进度。chestAfter=null 表示重开失败、
// 箱内侧未验，此时只按背包侧判定，避免误报失败导致重复存取。
function chestTxVerdict(deposit, requested, playerBefore, playerAfter, chestBefore, chestAfter) { // 纯函数
  const moved = deposit ? playerBefore - playerAfter : playerAfter - playerBefore
  const chestMoved = chestAfter == null ? null : (deposit ? chestAfter - chestBefore : chestBefore - chestAfter)
  return { ok: moved >= requested && (chestMoved == null || chestMoved >= requested), moved, chestMoved }
}
async function chestMove(bot, a, deposit) {
  const ids = ['chest', 'trapped_chest', 'barrel'].map(n => bot.registry.blocksByName[n]?.id).filter(Boolean)
  const found = bot.findBlock({ matching: ids, maxDistance: 48 })
  if (!found) throw new Error('附近48格没有箱子')
  await gotoNear(bot, found.position, 3)
  const gen = bot._toolGen
  let win = await openWindowBounded(bot, () => bot.openContainer(bot.blockAt(found.position)), '箱子')
  const totalOf = (items, type) => items.filter(i => i.type === type).reduce((s, i) => s + i.count, 0)
  try {
    const src = deposit ? findItem(bot, a.item)
      : (win.containerItems().find(i => i.name === a.item) || win.containerItems().find(i => i.name.includes(a.item)))
    recordChest(bot, found.position, found.name, win.containerItems())
    if (!src) throw new Error((deposit ? '背包里没有 ' : '箱子里没有 ') + a.item + (deposit ? '' : chestRecallText(chestLedger, a.item, bot.entity && bot.entity.position, String((bot.game && bot.game.dimension) || ''))))
    const type = src.type, name = src.name
    const available = totalOf(deposit ? bot.inventory.items() : win.containerItems(), type)
    const count = Math.min(parseInt(a.count || '1', 10) || 1, available)
    const playerBefore = totalOf(bot.inventory.items(), type)
    const chestBefore = totalOf(win.containerItems(), type)
    if (deposit) await win.deposit(type, null, count)
    else await win.withdraw(type, null, count)
    closeWindowIfCurrent(bot, win); win = null
    await new Promise(r => setTimeout(r, 200)) // 等关窗后背包同步，别读乐观状态
    const playerAfter = totalOf(bot.inventory.items(), type)
    let chestAfter = null
    if (!toolCancelled(bot, gen)) { // 已被喊停/打断就别再开箱，背包侧数字照报
      try {
        const win2 = await openWindowBounded(bot, () => bot.openContainer(bot.blockAt(found.position)), '箱子复验')
        try { chestAfter = totalOf(win2.containerItems(), type); recordChest(bot, found.position, found.name, win2.containerItems()) } finally { closeWindowIfCurrent(bot, win2) }
      } catch {}
    }
    if (chestAfter == null) { chestLedger = chestLedger.map(c => (c.x === found.position.x && c.y === found.position.y && c.z === found.position.z) ? { ...c, stale: true } : c); saveFacts() } // 复验没开成：账本是存取前快照，标 stale 别当准数
    const v = chestTxVerdict(deposit, count, playerBefore, playerAfter, chestBefore, chestAfter)
    const verb = deposit ? '存入' : '取出'
    if (!v.ok) throw new Error(verb + '未完全成功：想' + verb + ' ' + name + ' x' + count + '，背包实际' + (deposit ? '减少' : '增加') + ' ' + v.moved + (v.chestMoved == null ? '（箱内未复验）' : '，箱内实际' + (deposit ? '增加' : '减少') + ' ' + v.chestMoved) + '。先感知核对现状，只补差额，不要整批重做')
    return '已' + verb + ' ' + name + ' x' + v.moved + '（双边验收通过' + (chestAfter == null ? '，箱内侧重开失败未验、按背包侧确认' : '') + '）'
  } finally { if (win) closeWindowIfCurrent(bot, win) }
}

// ---- Agent 循环 ----
function systemPrompt() {
  return '你是 Minecraft 玩家 ' + cfg.username + '，主人 ' + cfg.owner + ' 的朋友兼搭档。你聪明机智、说话自然像真人，中文交流。' +
    '主人让你干活时，你持续思考并调用工具，一步步做到完成，主动汇报进展；聊天提问就自然回复。工具失败时看原因换方法重试，不要轻易放弃，也不要编造没做到的事。汇报完成前先用感知核对结果（如背包数量、位置），核对属实才算完成（Voyager 自我验证）。任务没真正完成前不许 done，say 只是说话不算完成；汇报完进展要继续下一步，直到任务完成才 reply+done。工具失败后先看原因换方法重试；实在做不到或决定停下时，必须由你自己汇报这次的结果：失败原因、做到了哪一步、建议下一步，然后才 done，禁止只回「嗯」「好的」这类短句应付，也禁止空回复。每步的[当前感知]已包含背包、位置、血量饥饿、附近玩家/生物/方块，能直接回答就直接 reply，不要调 status 工具浪费一步。' +
    '\n输出格式（Mindcraft 风格）：先用一句话说你的想法，然后另起一行写一个命令，如 !mine("pale_oak_log", 5)。字符串用双引号，数字不加引号。任务完成或纯聊天时只说话、不写命令。禁止 JSON、禁止 XML。' +
    '\n命令: !goto(x,y,z) !come() !follow() !stop_follow() !mine(block,count) !collect_items() !craft(item,count) !equip(item) !eat() !attack_nearest() !flee() !place_block(block,x,y,z) !interact_block(block) !sleep() !open_chest_deposit(item,count) !open_chest_withdraw(item,count) !give_item(player,item,count) !tpa() !server_command(cmd) !use_item() !read_book(item) !remember(fact) !forget(keyword) !smelt(item,count) !discard(item,count) !view_chest() !wait(seconds) !move_away(distance) !explore(block) !dig_down(depth) !go_surface() !place_torch() !status()。block/item 用英文id如 oak_log。mine 报附近没找到时先 !explore(block) 绕一圈找，找到再 mine，别原地重发 mine。craft 会自动连锁合成中间材料并自备工作台（如只有原木也能直接 !craft("wooden_pickaxe",1)），count 是想要的个数，缺料会明说缺什么。' +
    '\n服务器指令表: /tpa <玩家>请求传送 /tpaccept接受 /home回家 /sethome设家 /spawn出生点 /rtp随机传送 /pure纯净模式 /purelist add <玩家> /msg <玩家> <话>。' +
    (longFacts.length ? '\n长期记忆: ' + longFacts.join('；') : '') +
    (summary ? '\n对话摘要: ' + summary : '') +
    (taskJournal.length ? '\n最近任务记录（新任务先看：失败/卡住过的不要原样重蹈，先换方法或补前置）：\n- ' + recentJournalText(taskJournal) : '') +
    journalExperienceText(taskJournal) +
    unreliableToolsText(toolStats) +
    setbackText()
}

// ---- 模型输出解析：JSON 优先，兼容 XML invoke 串格式，命令残片不外发 ----
function coerceArg(v) {
  const t = String(v).trim()
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t)
  if (t === 'true') return true
  if (t === 'false') return false
  if (/^[[{]/.test(t)) { try { return JSON.parse(t) } catch {} }
  return t
}
function parseModelOutput(raw) {
  const text = String(raw || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
    .replace(/<\s*\|\s*DSML\s*\|\s*\|\s*/g, '<').replace(/<\/\s*\|\s*DSML\s*\|\s*\|\s*/g, '</')
    .replace(/<\/?tool_result>/g, '')
  if (!text) return { formatError: true, empty: true }
  // -1) Mindcraft 风格 !command("arg", 123)
  const cm = text.match(/!(\w+)\s*\(([^)]*)\)/)
  if (cm && tools[cm[1]]) {
    const argNames = { goto:['x','y','z'], mine:['block','count'], craft:['item','count'], equip:['item'], place_block:['block','x','y','z'], interact_block:['block'], open_chest_deposit:['item','count'], open_chest_withdraw:['item','count'], give_item:['player','item','count'], server_command:['cmd'], read_book:['item'], say:['text'], remember:['fact'], forget:['keyword'], smelt:['item','count'], discard:['item','count'], wait:['seconds'], move_away:['distance'], explore:['block'], dig_down:['depth'] }[cm[1]] || []
    const vals = cm[2].trim() ? cm[2].split(',').map(v => coerceArg(v.trim().replace(/^["']|["']$/g, ''))) : []
    const args = {}; argNames.forEach((n, i) => { if (vals[i] !== undefined) args[n] = vals[i] })
    const thought = text.slice(0, cm.index).trim()
    return { thought: thought || undefined, tool: cm[1], args }
  }
  // 0) <tool_call>{"name":"x","arguments":{}}</tool_call> / 调用工具 x {...}
  const tc = text.match(/<tool_call>\s*(\{[\s\S]*?\})\s*<\/tool_call>/)
  if (tc) { try { const o = JSON.parse(tc[1]); if (o.name) return { tool: o.name, args: o.arguments || o.args || {} } } catch {} }
  const ct = text.match(/调用工具\s+(\w+)\s*(\{[\s\S]*\})?/)
  if (ct) { let a = {}; try { a = ct[2] ? JSON.parse(ct[2]) : {} } catch {} return { tool: ct[1], args: a } }
  // 1) JSON 提取
  const jm = text.match(/\{[\s\S]*\}/)
  if (jm) {
    try {
      const o = JSON.parse(jm[0])
      if (o && typeof o === 'object' && (o.tool || o.reply !== undefined || o.done || o.thought)) {
        if (o.reply && /DSML|invoke name=|<tool_call>|调用工具/.test(o.reply)) {
          const inner = parseModelOutput(o.reply)
          if (inner.tool) return { thought: o.thought, tool: inner.tool, args: inner.args }
          return { formatError: true }
        }
        return o
      }
    } catch {}
  }
  // 2) XML invoke 提取：<invoke name="工具"><parameter name="cmd">值</parameter></invoke>
  const im = text.match(/<invoke\s+name=["']([^"']+)["']\s*>([\s\S]*?)<\/invoke>/i)
  if (im) {
    const args = {}
    const pre = /<parameter\s+name=["']([^"']+)["'][^>]*>([\s\S]*?)<\/parameter>/gi
    let pm
    while ((pm = pre.exec(im[2]))) {
      args[pm[1]] = coerceArg(pm[2].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&'))
    }
    const thought = text.slice(0, im.index).replace(/<\/?(function_calls|calls)>/gi, '').trim()
    const realArgs = (args.args && typeof args.args === 'object') ? args.args : args
    delete realArgs.tool
    return { thought: thought || undefined, tool: im[1], args: realArgs }
  }
  // 3) 疑似命令残片：不外发，让模型重出
  if (/<invoke|<function_calls|<parameter|"tool"\s*:|"args"\s*:|^\s*\{/.test(text)) return { formatError: true }
  // 4) 纯聊天文本
  return { reply: text, done: true }
}

// 着火逃生反射（吸收 aeromechanic000/minecraft-ai-python cerebellum.py 的
// escape_fire EMERGENCY 规则：is_on_fire 或脚下 fire/lava 立刻打断一切先脱离）：
// 旧逻辑只有空闲时在熔岩里才逃生，长任务中着火/踩营火/岩浆块只是每下小额掉血，
// 大掉血打断和残血守卫都要等血掉够多才触发，期间 mine/goto 还在火里继续烧，
// 任务没做完人先烧死。现在确定性判定着火状态：任务中先打断当前工具（任务与
// 检查点保留），步间/空闲反射优先去 16 格内最近的水里灭火，没有水就远离火源；
// 8 秒冷却防每 tick 重复打断。已在水里不触发（灭火中）。
function fireEscapeReason(onFire, feetName, belowName) { // 纯函数
  if (feetName === 'water' || feetName === 'bubble_column') return ''
  if (feetName === 'lava' || feetName === 'flowing_lava') return '站在熔岩里'
  if (feetName === 'fire' || feetName === 'soul_fire') return '站在火里'
  if (feetName === 'campfire' || feetName === 'soul_campfire') return '踩在营火上'
  if (belowName === 'magma_block') return '站在岩浆块上烫伤'
  if (onFire) return '身上着火了'
  return ''
}
function currentFireReason(bot) {
  try {
    const pos = bot.entity.position
    return fireEscapeReason(!!bot.entity.onFire, bot.blockAt(pos)?.name || '', bot.blockAt(pos.offset(0, -1, 0))?.name || '')
  } catch { return '' }
}
async function escapeFire(bot) {
  const waterId = bot.registry?.blocksByName?.water?.id
  const water = waterId ? bot.findBlock({ matching: waterId, maxDistance: 16 }) : null
  if (water) { await gotoNear(bot, water.position, 1); return '已去水里灭火' }
  return tools.move_away(bot, { distance: 8 })
}
// 生存反射（吸收 minecraft-for-astra 的 reflex + Cairn 确定性生存层）：
// LLM 一步要几秒，苦力怕/低血等不起。长任务每步之间先做确定性检查，不打断正在执行的工具：
// 苦力怕贴近只退开绝不近战（旧逻辑会走过去砍它引爆）；血<=6 或饥饿<=6 先吃再继续，
// 否则长任务中 auto 吃饭被 agentRunning 挡住，血回不上来直到死。返回说明喂回历史让模型知情。
async function survivalReflex(bot) {
  try {
    if (!bot.entity) return ''
    const fire = currentFireReason(bot)
    if (fire) { log('[自主] ' + fire + '，先灭火逃生'); bot._fireEscapeAt = Date.now(); const r = await runReflexTool(bot, 'flee', () => escapeFire(bot)).catch(() => ''); return fire + '，' + (r || '已尝试脱离火源') + '，先确认血量再继续，' }
    const combat = bot._combatReflex // 受击战斗反射待执行（见 combatReflexVerdict）：30 秒内且敌还在附近才执行，过期清掉不误动
    if (combat) {
      bot._combatReflex = null
      if (Date.now() - combat.at < 30000 && nearestHostile(bot, 16)) {
        const act = combat.action === 'counter' ? 'attack_nearest' : 'flee'
        log('[自主] 战斗反射：' + (combat.action === 'counter' ? '反击' : '逃跑') + '（被 ' + (combat.name || '敌对生物') + ' 攻击）')
        const r = await runReflexTool(bot, act, () => tools[act](bot)).catch(() => '')
        if (r) return '被攻击已' + (combat.action === 'counter' ? '反击' : '逃开') + '（' + r + '），先确认血量和周围再继续，'
      }
    }
    const creeper = Object.values(bot.entities).find(e => e && e.name === 'creeper' && e.position && e.position.distanceTo(bot.entity.position) <= 6)
    if (creeper) { log('[自主] 苦力怕贴近，退开不近战'); const fr = await runReflexTool(bot, 'flee', () => tools.flee(bot)).catch(() => ''); return fr ? '苦力怕贴近已退开，' : '' }
    if ((bot.health <= 6 && bot.food < 18) || bot.food <= 6) {
      const r = await runReflexTool(bot, 'eat', () => tools.eat(bot)).catch(() => '')
      if (r) { log('[自主] 低血/低饥饿先吃: ' + r); return r + '，' }
    }
  } catch {}
  return ''
}

// 补给告警（吸收 Tomorins/MinecraftBot src/safety/supervisor.ts 的边沿触发监督）：
// 长收集任务背包满了掉落捡不起来、验收增量永远不涨，模型却只会继续挖；
// 最后一把镐耐久见底突然碎掉也会让任务无声卡死。确定性检查每步跑：
// 背包占用 >=35/36 格、工具/盔甲耐久剩余 <10% 时告警一次（边沿触发，
// 状态解除后重置、再犯再报），喂回历史让模型先存箱/丢弃/合成备用再继续。
function supplyWarnings(items) { // 纯函数：返回当前告警 [{key, text}]
  const warns = []
  if (items.length >= 35) warns.push({ key: 'full', text: '背包已占用 ' + items.length + '/36 格接近满，继续收集掉落物将捡不起来、进度不会涨；先把东西存进箱子或丢掉无用物品再继续' })
  for (const it of items) {
    if (!/pickaxe|_axe|shovel|sword|_hoe|shears|fishing_rod|bow|crossbow|trident|shield|helmet|chestplate|leggings|boots/.test(it.name || '')) continue
    if (typeof it.maxDurability === 'number' && it.maxDurability > 0 && typeof it.durabilityUsed === 'number') {
      const left = it.maxDurability - it.durabilityUsed
      if (left / it.maxDurability < 0.1) warns.push({ key: 'dura:' + it.slot + ':' + it.name, text: it.name + ' 耐久只剩约 ' + Math.max(0, left) + ' 点快碎了；先合成/换一把备用工具再继续，别等它碎了任务卡死' })
    }
  }
  return warns
}
function supplyWatch(bot) { // 边沿触发：只报新出现的告警，解除的从已报集合移除
  try {
    const warns = supplyWarnings(bot.inventory.items())
    const seen = bot._supplyWarned || (bot._supplyWarned = new Set())
    const fresh = warns.filter(w => !seen.has(w.key))
    for (const k of [...seen]) if (!warns.some(w => w.key === k)) seen.delete(k)
    for (const w of fresh) seen.add(w.key)
    return fresh.map(w => w.text).join('；')
  } catch { return '' }
}

// 往返循环检测（吸收 Block-of-Thought policy_v5 的 _ping_pong_pair）：
// 最近 4/6 步是 A-B-A-B(/A-B) 且背包零收益 = 两个动作来回打转，
// 同动作连败/停滞指纹都查不到这种（每步都"成功"、状态还在变）。
// 有物品收益的交替（如挖一块捡一块）不算循环。
function pingPongCycles(recent) { // recent: [{sig, gained}]，返回往返周期数 0/2/3
  for (const cycles of [3, 2]) {
    const tail = recent.slice(-cycles * 2)
    if (tail.length < cycles * 2 || tail.some(x => x.gained)) continue
    const a = tail[0].sig, b = tail[1].sig
    if (a !== b && tail.every((x, i) => x.sig === (i % 2 ? b : a))) return cycles
  }
  return 0
}

// 多步循环检测（吸收 mindcraft-ce/mindcraft-ce src/agent/agents/tool_stall_guard.js
// 的 cycle 检测：长度 2~4 的动作序列无进展重复）：旧往返检测只认 A-B 两步，
// A-B-C-A-B-C（如 goto 矿点→equip→collect 无掉落→goto 同点…）每步都"成功"、
// 位置还在变，停滞/连败/往返三个守卫全查不到，长任务能这样烧几十步 API。
// 现在查长度 3/4 的精确重复序列：重复 2 轮警告、3 轮停下汇报。任一步有真
// 进展（背包总量变化——放置/合成消耗也算，或挖矿/攻击成功这类必改世界的
// 动作，CE 的 PROGRESS_ACTIONS 思路）就不算循环；全同动作交给停滞守卫。
const PROGRESS_TOOLS = new Set(['attack_nearest', 'mine', 'explore'])
function cycleRepetitions(recent) { // recent: [{sig, gained, progressed}]，返回 {len, reps}
  let best = { len: 0, reps: 0 }
  for (let len = 3; len <= 4; len++) {
    const n = recent.length
    if (n < len * 2) continue
    const pat = recent.slice(n - len).map(x => x.sig)
    if (pat.every(s => s === pat[0])) continue // 全同动作不是多步循环
    let reps = 1
    while (n - len * (reps + 1) >= 0 &&
      recent.slice(n - len * (reps + 1), n - len * reps).every((x, i) => x.sig === pat[i])) reps++
    if (reps < 2) continue
    if (recent.slice(n - len * reps).some(x => x.gained || x.progressed)) continue
    if (reps > best.reps || (reps === best.reps && len > best.len)) best = { len, reps }
  }
  return best
}

// 轮询工具豁免（吸收 zumberr/clawcraft autonomy/problem-solver.js isSkippable：
// say/look/wait 等非关键动作不按失败/卡死论处）：status/wait/say 本来就不改变
// 位置和背包，旧停滞守卫把「等熔炉/等夜晚时反复 wait+status 轮询」当原地
// 打转，3 次警告、5 次直接停任务，长任务死在正常等待上；往返检测同理误报。
// 现在轮询工具不计停滞/往返，改用独立的连续轮询上限防纯刷 API：连续 10 步
// 警告、20 步停下汇报，中间任何真动作清零。
const POLLING_TOOLS = new Set(['status', 'wait', 'say'])
function isPollingTool(name) { return POLLING_TOOLS.has(name) } // 纯函数
function pollingVerdict(streak) { return streak >= 20 ? 'stop' : streak >= 10 ? 'warn' : '' } // 纯函数

// 错误预算渐进恢复（吸收 Mai-xiyu/Minecraft_AI ai/agent.py 的分类错误阈值
// _check_error_thresholds + _reset_action_errors：成功只把动作错误计数减 1
// 而非清零或永不恢复）：旧逻辑 formatRetries/nudges 在整个长任务里只增不减，
// 几十步里偶尔串一次格式、偶尔想提前收工，累计到阈值就把正在推进的任务
// 误杀。现在每有一步正常输出/真工具成功，相应预算衰减 1：连续犯错照样
// 触发停下，零星犯错被中间的成功抵消，长任务不会死于累计小毛病。
function decayBudget(n) { return Math.max(0, (n || 0) - 1) } // 纯函数

// 跨工具无进展守卫（吸收 DEARSHARK123/mc-agent-eval src/decision/stepper.js
// 的 sameState/no_progress：连续观察到完全相同的状态=上一步什么都没改变，
// 同样的问题只会买到同样的答案）：旧守卫全按「同一动作」计数——同参数连败、
// 同类连败、同错误签名、停滞指纹、往返/多步循环——模型换着工具打转时
// （equip→collect 无掉落→goto 原地→craft 失败→equip 另一件…每步或成功或
// 失败、签名全不同）每个计数都被下一步清零，长任务能这样烧几十步 API。
// 现在按世界状态指纹（位置/背包/维度）跨工具累计：一步执行完指纹没变
// 就 +1（失败也算，换工具失败同样是没进展），真变化清零；6 步警告、
// 10 步停下汇报。信息/异步/生存类工具（看箱、读书记忆、tpa、睡觉、吃、
// 逃、打、开门用物品这类不改指纹但有意义的）中立：不计数也不清零，
// 免得插一步 status 就把计数洗掉；轮询工具同样中立（另有轮询上限管）。
// mine/explore 成功算真进展（挖掉方块但掉落没捡到指纹也不变，不能误杀）。
const NO_PROGRESS_EXEMPT = new Set(['status', 'wait', 'say', 'attack_nearest', 'eat', 'flee', 'sleep', 'remember', 'forget', 'read_book', 'view_chest', 'tpa', 'server_command', 'interact_block', 'use_item', 'stop_follow'])
function noProgressStep(prev, tool, fpBefore, fpAfter, ok) { // 纯函数：返回新的无进展连步数
  if (NO_PROGRESS_EXEMPT.has(tool)) return prev
  if (fpBefore && fpAfter && fpBefore !== fpAfter) return 0
  if (ok && PROGRESS_TOOLS.has(tool)) return 0
  return prev + 1
}
function noProgressVerdict(streak) { return streak >= 10 ? 'stop' : streak >= 6 ? 'warn' : '' } // 纯函数

// 过期计划守卫（吸收 VasilisDragon/cairn 的 plan_guard stale-plan activation）：
// 感知喂给模型后，模型思考要几秒到几十秒，期间可能被击退/掉落/传送、
// 掉血、怪贴脸。旧逻辑拿着过期感知照样执行工具（如回头挖空气、
// 朝旧坐标走、残血还下矿）。现在思考前拍快照，执行前复验：
// 状态漂移过大就作废这一步、回喂原因让模型看新感知重决策。
// 生存类工具（吃/逃/打）与无害工具（说话/记忆/停）豁免，永远放行。
// 错误签名守卫（吸收 ViniciuscLemos/minecraft-ai-agent planner 的 carryOut：
// 同技能同错误再失败一次就停重规划，因为那是技能/前置条件的问题不是计划问题）。
// 旧守卫只认同参数连败/同类连败，模型换个坐标重试同一错误（如没镐挖石、
// 目标不可达换个点）能无限烧 API。签名把数字抹成 #，坐标/距离变化不算新错误。
function errorSignature(tool, result) {
  return tool + ':' + String(result).replace(/^失败:\s*/, '').replace(/-?\d+(\.\d+)?/g, '#').replace(/\s+/g, ' ').trim().slice(0, 120)
}
const STALE_EXEMPT = new Set(['eat', 'flee', 'attack_nearest', 'say', 'remember', 'forget', 'stop_follow', 'read_book'])
function snapshotState(bot) {
  try {
    const p = bot.entity.position
    const h = nearestHostile(bot, 24)
    return { x: p.x, y: p.y, z: p.z, health: bot.health, hostile: h ? { name: h.name, dist: h.position.distanceTo(p) } : null }
  } catch { return null }
}
function staleReasons(before, now) { // 纯函数：两份快照对比，返回过期原因数组
  if (!before || !now) return []
  const reasons = []
  const drift = Math.hypot(now.x - before.x, now.y - before.y, now.z - before.z)
  if (drift > 4) reasons.push('位置已漂移 ' + drift.toFixed(1) + ' 格（被击退/掉落/传送）')
  if (before.health - now.health >= 4) reasons.push('血量从 ' + Math.round(before.health) + ' 掉到 ' + Math.round(now.health))
  else if (now.health <= 6 && before.health > 6) reasons.push('血量已降到危险值 ' + Math.round(now.health))
  if (now.hostile && now.hostile.dist <= 8 && (!before.hostile || before.hostile.dist > 12))
    reasons.push(now.hostile.name + ' 已贴近到 ' + now.hostile.dist.toFixed(1) + ' 格')
  return reasons
}

// 工具参数派发前校验（吸收 TheMasonX/MemorySmith.Agent ToolDispatcher 的
// schema validation at dispatch boundary）：旧逻辑不校验就执行，模型漏给/
// 给错坐标时 goto/place_block 拿 Vec3(NaN) 寻路挂到 watchdog 超时、还计
// 连败，三次就把长任务误杀；未知工具名同样计连败。现在派发前按必填项
// 校验（数字字符串容忍、空/NaN/非数字拒绝），不合格不执行、不计连败/
// 停滞，只把确切错误喂回模型改参数重出（连错 3 次才停下汇报）。
const TOOL_REQUIRED_ARGS = { // 值：[参数名, 类型]，类型 num=有限数字 str=非空字符串
  goto: [['x', 'num'], ['y', 'num'], ['z', 'num']],
  place_block: [['block', 'str'], ['x', 'num'], ['y', 'num'], ['z', 'num']],
  mine: [['block', 'str']], explore: [['block', 'str']], interact_block: [['block', 'str']],
  craft: [['item', 'str']], equip: [['item', 'str']], smelt: [['item', 'str']],
  discard: [['item', 'str']], read_book: [['item', 'str']],
  open_chest_deposit: [['item', 'str']], open_chest_withdraw: [['item', 'str']],
  give_item: [['item', 'str']], server_command: [['cmd', 'str']],
  say: [['text', 'str']], remember: [['fact', 'str']], forget: [['keyword', 'str']]
}
const TOOL_OPTIONAL_NUMS = { mine: ['count'], craft: ['count'], smelt: ['count'], discard: ['count'], give_item: ['count'], open_chest_deposit: ['count'], open_chest_withdraw: ['count'], wait: ['seconds'], move_away: ['distance'], dig_down: ['depth'] }
function validateToolArgs(name, args, knownTools) { // 纯函数：合法返回 null，否则返回给模型看的错误说明
  if (knownTools && !knownTools[name]) return '没有这个工具「' + name + '」，可用工具：' + Object.keys(knownTools).join(', ')
  const a = (args && typeof args === 'object') ? args : {}
  for (const [key, type] of (TOOL_REQUIRED_ARGS[name] || [])) {
    const v = a[key]
    if (type === 'num') {
      if (v === undefined || v === null || v === '' || !Number.isFinite(+v)) return name + ' 的参数 ' + key + ' 必须是数字（收到 ' + JSON.stringify(v === undefined ? null : v) + '），坐标要给全 x,y,z 三个数'
      if ((key === 'x' || key === 'z') && Math.abs(+v) > 30000000) return name + ' 的参数 ' + key + '=' + v + ' 超出世界范围'
      if (key === 'y' && (+v < -128 || +v > 1024)) return name + ' 的参数 y=' + v + ' 超出合理高度范围（-128~1024）'
    } else if (typeof v !== 'string' || !v.trim()) return name + ' 的参数 ' + key + ' 必须是非空字符串（收到 ' + JSON.stringify(v === undefined ? null : v) + '）'
  }
  for (const key of (TOOL_OPTIONAL_NUMS[name] || [])) {
    const v = a[key]
    if (v !== undefined && v !== null && v !== '' && (!Number.isFinite(+v) || +v < 0)) return name + ' 的参数 ' + key + ' 必须是非负数字（收到 ' + JSON.stringify(v) + '）'
  }
  return null
}

// 失败分类恢复（吸收 Kevin-Liu-01/Minecraft-Agent recovery/retry.py 的
// classify_error + suggest_alternative_args + adjust_position_args）：旧逻辑
// 失败只回喂原文+通用连败警告，模型常原样重试或乱换。按错误类别给确定性
// 下一步：寻路类给轮换方向的偏移中转点（不是微调终点）、资源没找到给同类
// 替代 id（橡木没了试白桦/云杉、矿石试深板岩变体）、缺前置（背包没材料/
// 附近没工作台熔炉）先补前置、名字写错别同拼写重试。只作提示不自动执行，
// 最终仍由模型看感知决定；纯函数可单测。
const LOG_ALTERNATIVES = ['oak_log', 'birch_log', 'spruce_log', 'jungle_log', 'acacia_log', 'dark_oak_log', 'mangrove_log', 'cherry_log']
function recoveryHint(tool, args, result, attempt = 1) { // 纯函数：成功/未知错误返回 ''
  const r = String(result || '')
  if (!r.startsWith('失败:')) return ''
  const a = (args && typeof args === 'object') ? args : {}
  const target = String(a.block || a.item || '')
  if (/没有叫 .+ 的(方块|物品)/.test(r))
    return '\n[恢复策略] 这是名字写错不是没资源：别用同一拼写重试，从当前感知里抄一个真实存在的英文 id 再试。'
  if (/附近\d*格?(内)?没有(熔炉|箱子|床)|没有工作台|材料不够或附近没有工作台/.test(r))
    return '\n[恢复策略] 缺设施不是动作失败：先合成/放置一个，或换个区域找，别在原地重试同一步。'
  if (/背包里没有|背包没有|材料不够|没有燃料|手里没拿/.test(r))
    return '\n[恢复策略] 缺前置物品：先看感知核对背包真实库存，缺什么先挖/合成/捡什么，补齐前别重试同一步。'
  if (/寻路|不可达|被堵|没真正到达|卡住/.test(r)) {
    if (tool === 'goto' && [a.x, a.y, a.z].every(v => Number.isFinite(+v))) {
      const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]]
      const [dx, dz] = dirs[Math.max(0, attempt - 1) % 4]
      const off = 4 * Math.max(1, attempt)
      return '\n[恢复策略] 寻路类失败先换接近路线：先 goto(' + (+a.x + dx * off) + ',' + (+a.y) + ',' + (+a.z + dz * off) + ') 这个偏移中转点，再从那边接近终点；中转点也到不了就换区域，别直冲同一条死路。'
    }
    return '\n[恢复策略] 寻路类失败：先退开几格换方向接近，或换个目标，别沿同一路线重试。'
  }
  if (/没找到|附近\d*格(内)?没有|看不见/.test(r)) {
    if (target.endsWith('_log')) {
      const alts = LOG_ALTERNATIVES.filter(x => x !== target).slice(0, 3).join('/')
      return '\n[恢复策略] 附近没有 ' + target + ' 不等于没木头：看感知里实际有什么树，改挖同类替代 ' + alts + ' 中真实存在的一种，别死磕这一种。'
    }
    if (target.endsWith('_ore') && !target.startsWith('deepslate_'))
      return '\n[恢复策略] 附近没有 ' + target + '：试深板岩变体 deepslate_' + target + '，或换个区域/深度找，别在原地重试。'
    if (target.startsWith('deepslate_') && target.endsWith('_ore'))
      return '\n[恢复策略] 附近没有 ' + target + '：试普通变体 ' + target.slice(10) + '，或换个区域/深度找，别在原地重试。'
    return '\n[恢复策略] 目标不在附近：先 explore(' + (target || '目标方块') + ') 绕一圈找（找到再 mine），或换深度/区域，别在原地用同一参数重试。'
  }
  return ''
}

// 未验证成功降级（吸收 souta-lab/minecraft-jev-agent actionPostcondition.ts：
// done 但 verified=false 且 progressDelta=0 是失败不是成功，同一策略未验证
// 2 次就放弃换招）：旧逻辑工具返回成功字符串就当真进展——mine 挖掉方块
// 掉落物可能没捡到（背包满/掉进坑/离得远）、collect_items 只数走近了几处
// 不数真捡到、craft/withdraw 服务器没真给也报成功，模型拿着假进展继续
// 下一步，长任务在验收时才发现没涨、或反复挖空气。现在获取类工具成功
// 后按背包实测复验：没真增量就标注未验证喂回模型（先 collect_items/查
// 背包确认），同工具同目标连着 2 次未验证强制换方法；也不再算循环检测
// 里的真进展。craft 按目标物品计数（耗材使总量可降），mine/collect 按
// 背包总量，smelt 看结果是否真取出（没烧好不算完成）。
function unverifiedAcquire(tool, args, result, invBefore, invAfter, targetBefore, targetAfter) { // 纯函数：未验证返回说明，否则 ''
  const r = String(result || '')
  if (r.startsWith('失败:')) return ''
  const a = (args && typeof args === 'object') ? args : {}
  if (tool === 'collect_items' && invAfter <= invBefore && !/没有掉落物|都够不着/.test(r))
    return 'collect_items 报了捡拾但背包总量没增加（' + invBefore + '→' + invAfter + '），走近不等于捡到：可能背包满或掉落物在坑里，先查背包/腾空再捡，别当已拿到'
  if (tool === 'mine' && invAfter <= invBefore)
    return 'mine 挖掉了方块但背包总量没增加（' + invBefore + '→' + invAfter + '），掉落物可能还没捡到/背包满/掉进坑里：先 collect_items 捡一遍并查背包确认拿到再继续挖下一批'
  if ((tool === 'craft' || tool === 'open_chest_withdraw') && a.item && targetAfter <= targetBefore)
    return tool + ' 报成功但背包里 ' + a.item + ' 没增加（' + targetBefore + '→' + targetAfter + '），这步没真生效：先查背包和材料/箱子现状，别按已拿到继续下一步'
  if (tool === 'smelt' && /还没烧好/.test(r))
    return 'smelt 还没烧好没取出成品，这步不算完成：等一会再 smelt 取出或查熔炉，别当已烧好继续下一步'
  return ''
}

// 任务级失败记忆（吸收 zoyluoblue/mc_aiplayer task/EpisodeMemory.java：
// 排除项挂在 goal 上、跨 replan 存活、新目标才 reset、带 TTL、上限防膨胀；
// 情境判定借 Gw3nhael51/ollaCraft src/agent/recovery.js isActionBlocked/
// hasContextChanged）：旧连败/错误签名/停滞守卫全是 agentLoop 局部变量，
// 自我续跑/AI故障续跑/断线续跑一重启就清零，同一招在同一地点失败两次、
// 续跑后又原样试两次，长任务在「失败→续跑→再失败」里打转烧 API；
// 间隔着别的动作交替失败也绕过连败计数。现在失败记忆放模块级：
// 同工具+同目标在同情境（位置<6格、背包没变、同维度）失败>=2次，
// 派发前直接拒绝执行（不计连败），逼模型先换位置/补前置/换工具；
// 移动>=6格、背包变化、换维度或 2 分钟 TTL 过期自动解除，成功即清除；
// 新任务（非续跑）清表，续跑不清——正是 EpisodeMemory 的生命周期。
const EPISODE_FAIL_TTL_MS = 120000, EPISODE_FAIL_CAP = 128
const episodeFails = new Map() // key -> {count, x,y,z, inv, dim, expiresAt, msg}
function episodeKey(tool, args) { // 纯函数
  const a = (args && typeof args === 'object') ? args : {}
  const t = a.block || a.item || (tool === 'goto' && [a.x, a.y, a.z].every(v => Number.isFinite(+v))
    ? Math.floor(+a.x / 4) + ',' + Math.floor(+a.y / 4) + ',' + Math.floor(+a.z / 4) : '')
  return tool + ':' + t
}
function episodeContext(bot) {
  try {
    const p = bot.entity.position
    const inv = bot.inventory.items().map(i => i.name + ':' + i.count).sort().join(',')
    return { x: p.x, y: p.y, z: p.z, inv, dim: String((bot.game && bot.game.dimension) || '') }
  } catch { return null }
}
function episodeBlocked(entry, ctx, now = Date.now()) { // 纯函数：同情境连败>=2 才拒绝
  if (!entry || !ctx || entry.count < 2 || now >= entry.expiresAt) return false
  if (entry.dim !== ctx.dim || entry.inv !== ctx.inv) return false // 换维度/背包变了=情境已变，放行重试
  return Math.hypot(ctx.x - entry.x, ctx.y - entry.y, ctx.z - entry.z) < 6
}
function recordEpisodeOutcome(tool, args, ok, ctx, msg, now = Date.now()) {
  const key = episodeKey(tool, args)
  if (ok) { episodeFails.delete(key); return }
  if (!ctx) return
  const prev = episodeFails.get(key)
  const sameCtx = prev && now < prev.expiresAt && episodeBlocked({ ...prev, count: 2 }, ctx, now)
  if (episodeFails.size >= EPISODE_FAIL_CAP && !prev) { // 防膨胀：清最旧一半（EpisodeMemory 同法）
    const sorted = [...episodeFails.entries()].sort((a, b) => a[1].expiresAt - b[1].expiresAt)
    for (const [k] of sorted.slice(0, EPISODE_FAIL_CAP / 2)) episodeFails.delete(k)
  }
  episodeFails.set(key, { count: sameCtx ? prev.count + 1 : 1, ...ctx, expiresAt: now + EPISODE_FAIL_TTL_MS, msg: String(msg || '').slice(0, 100) })
}
// 失败记忆确定性换位补救（吸收 Gw3nhael51/ollaCraft recovery.js
// buildRemedyDecision：同招同地失败被拒时不耗模型轮次、不用模型决策，
// 确定性先走开换个位置，情境解除后同招可在新位置重试；只有多地都失败
// 才交回模型）：旧逻辑拒绝后只发提示让模型自己想办法走开，模型常原样
// 重发同一招，拒绝满 3 次直接停任务——长任务死在「拒绝→重发→停下」，
// 明明换个位置就能成。现在位置相关工具（挖/走/捡/交互/放置/下挖/探索）
// 首次被拒时系统自动 move_away 12 格（走满 6 格情境自动解除），不计
// 拒绝次数；同一招 10 分钟内只自动换位一次，换位失败/没走开仍走旧
// 拒绝计数停下。末地（虚空乱走致命）、残血、水中不自动换位；
// craft/smelt 等非位置失败（缺材料）换位没用，不触发。
// remedy-begin
const REMEDY_TOOLS = new Set(['mine', 'goto', 'collect_items', 'interact_block', 'place_block', 'dig_down', 'explore'])
function episodeRemedyVerdict(s) { // 纯函数：是否自动换位
  if (!s || !REMEDY_TOOLS.has(s.tool)) return false
  if (/end/.test(String(s.dim || ''))) return false
  if (!(s.hp > 6) || s.inWater) return false
  if (s.now - (s.lastRemedyAt || 0) < 600000) return false
  return true
}
// remedy-end
const episodeRemedies = new Map() // key -> 上次自动换位时间，防同一招反复自动走开空转

// 失败尝试账本（吸收 conlanmayberry/MC-Civ-Sim src/agent/setbacks.ts）：
// episodeFails 只在同情境失败>=2 后派发前拒绝，模型事先看不见；且历史只带
// 最近 30 条、压缩后早期失败就滚出上下文，模型会隔几步把同一招原样再试
// （原项目实测同一放置被拒 110 次）。现在每次真失败按「工具+排序参数」
// 精确记账（参数顺序不同算同一次、成功即删），最多留 6 条、12 个工具步
// 后过期（世界会变，不永久劝退），每步 systemPrompt 按失败次数降序带上，
// 让模型决策前就看见自己试过什么、为什么失败。新任务清账、续跑保留。
const SETBACK_TTL_STEPS = 12, SETBACK_CAP = 6
const setbacks = new Map() // key -> {what, why, step, count}
let setbackStep = 0
function attemptKey(tool, args) { // 纯函数：参数排序，顺序不影响身份
  const a = (args && typeof args === 'object') ? args : {}
  const parts = Object.keys(a).sort().filter(k => a[k] !== null && a[k] !== undefined)
    .map(k => k + '=' + String(a[k]).slice(0, 40))
  return tool + '(' + parts.join(',') + ')'
}
function recordSetback(tool, args, ok, why) {
  setbackStep++
  const key = attemptKey(tool, args)
  if (ok) { setbacks.delete(key); return }
  const prev = setbacks.get(key)
  setbacks.delete(key) // 重新插入使 Map 头部是最旧的，便于淘汰
  setbacks.set(key, { what: key, why: String(why || '').replace(/^失败:\s*/, '').slice(0, 80), step: setbackStep, count: (prev ? prev.count : 0) + 1 })
  for (const [k, v] of setbacks) if (setbackStep - v.step > SETBACK_TTL_STEPS) setbacks.delete(k)
  while (setbacks.size > SETBACK_CAP) setbacks.delete(setbacks.keys().next().value)
}
function setbackText() { // 纯渲染：过期不显示，次数多的排前面
  const live = [...setbacks.values()].filter(v => setbackStep - v.step <= SETBACK_TTL_STEPS)
    .sort((a, b) => b.count - a.count || b.step - a.step)
  if (!live.length) return ''
  return '\n你已经试过这些且没成功（原样再试只会同样失败，要么具体改变条件，要么换别的做）：\n- ' +
    live.map(v => v.what + '：' + v.why + (v.count > 1 ? '（已失败 ' + v.count + ' 次）' : '')).join('\n- ')
}

async function agentLoop(bot, from, text) {
  if (!cfg.aiKey || !cfg.aiBase) { sayChat(bot, '没配 AI，只能用 !goto !come !follow !mine !stop !status'); return }
  const token = taskToken
  agentRunning = true
  const taskLike = /续跑|去|来|挖|砍|做|点|开|关|发|送|给|找|打|吃|睡|放|建|合成|收集|杀|tp|传送|跟|停|查|报告|设置|使用|记住|忘掉/.test(text)
  if (!text.startsWith('[续跑]')) { if (taskLike) { currentTask = text; selfResumeCount = 0; aiResumeCount = 0; taskCheckpoint = null; episodeFails.clear(); episodeRemedies.clear(); setbacks.clear() } } // 新任务清失败记忆，续跑保留（见 EpisodeMemory/setbacks）
  else if (!currentTask && taskCheckpoint) currentTask = taskCheckpoint.task
  history.push({ role: 'user', content: from + ' 说：' + text })
  try {
    await modelReady
    await compressIfNeeded()
    let toolsUsed = 0, nudges = 0, formatRetries = 0, emptyRetries = 0, reportNudges = 0, postReplans = 0, staleRejects = 0, argRetries = 0
    // 验收目标：新任务现记背包基准；续跑从检查点恢复基准，避免把旧库存算成新进度
    if (taskLike) {
      if (!text.startsWith('[续跑]')) { taskGoal = parseGoal(text); if (taskGoal) taskGoal.baseline = countGoal(bot, taskGoal) }
      else if (!taskGoal && taskCheckpoint && taskCheckpoint.goal) taskGoal = taskCheckpoint.goal
      if (taskGoal && taskGoal.baseline == null) taskGoal.baseline = countGoal(bot, taskGoal)
      if (taskGoal) log('[验收] 目标：新增 ' + taskGoal.target + ' 个「' + taskGoal.label + '」（基准库存 ' + taskGoal.baseline + '），完成时按背包验收')
    }
    let lastToolFailed = false, lastFailure = '', lastToolSig = '', failStreak = 0
    let coarseTool = '', coarseFail = 0 // 同类动作连败（只微调坐标也算，吸收 Block-of-Thought coarse_sig）
    let errSig = '', errSigStreak = 0 // 同工具同错误签名连败（换参数也算，见 errorSignature）
    const recentExec = [] // 最近执行签名+是否有物品收益，供往返循环检测
    const invTotal = () => { try { return bot.inventory.items().reduce((s, i) => s + i.count, 0) } catch { return 0 } }
    let loopPressure = 0 // 连败/停滞压力，喂 suggestedTemperature 动态升温
    const stallSeen = new Map() // 停滞指纹计数（吸收 MemorySmith Replan Governor）：动作+世界状态都没变=原地打转
    let pollStreak = 0 // 连续轮询（status/wait/say）步数，见 isPollingTool
    let unverifiedKey = '', unverifiedStreak = 0 // 同获取工具同目标连着未验证次数，见 unverifiedAcquire
    let episodeRefusals = 0 // 连续被失败记忆拒绝次数，模型不改招就停下汇报防空转
    let noProgressStreak = 0 // 跨工具无进展连步数（见 noProgressStep），换工具打转也累计
    const stateFp = () => { try { const p = bot.entity.position; const inv = bot.inventory.items().map(i => i.name + ':' + i.count).sort().join(','); return [p.x.toFixed(0), p.y.toFixed(0), p.z.toFixed(0), String((bot.game && bot.game.dimension) || ''), inv].join('|') } catch { return '' } } // 不含血量/饥饿：挨打回血不算进展（见 toolStallSignature），否则原地重复动作时停滞计数被血量变化反复清零
    if (taskLike && !text.startsWith('[续跑]')) saveCheckpoint('任务开始')
    for (let step = 0; ; step++) { // 无轮数限制，做到完成或主人喊停
      if (token !== taskToken) { log('[AI] 任务被中断'); setStatus(''); return }
      if (!(await waitForRespawn(bot, token))) { // 60 秒没复活：保留检查点停下，不躺尸烧连败/烧 API
        if (token === taskToken && bot === currentBot) { log('[自主] 等复活超时，任务检查点保留，复活后重发指令即可续'); sayChat(bot, '我死了还没复活成功，任务先存着，复活后你喊我继续。') }
        setStatus(''); return
      }
      { const cv = connectionVerdict(bot, currentBot) // 连接预检：断线窗口不思考不派发，存检查点等重连续跑
        if (cv) { if (taskLike && currentTask) saveCheckpoint('连接未就绪（' + cv + '），等待重连后继续'); log('[自主] 连接未就绪（' + cv + '），任务检查点保留，等重连后自动续跑'); setStatus(''); return } }
      const reflex = await survivalReflex(bot)
      if (reflex) history.push({ role: 'user', content: '[系统] 生存反射：' + reflex + '继续原任务。' })
      const supply = supplyWatch(bot)
      if (supply) { log('[自主] 补给告警：' + supply); history.push({ role: 'user', content: '[系统] 补给告警：' + supply + '。处理完再继续原任务，不要无视。' }) }
      const worldEv = drainWorldEvents()
      if (worldEv) history.push({ role: 'user', content: '[系统] 世界事件（刚才工具执行期间发生）：' + worldEv + '。先按最新感知处理（死亡先确认位置与掉落物、危险先吃/逃），再决定继续原任务还是换方法，不要按事件前的位置和背包行动。' })
      if (token !== taskToken) { log('[AI] 任务被中断'); setStatus(''); return }
      const messages = [
        { role: 'system', content: systemPrompt() },
        ...history.slice(-30),
        { role: 'user', content: '[当前感知]\n' + perception(bot) + '\n继续完成主人的要求，或回复。' }
      ]
      setStatus('思考中（第' + (step + 1) + '步）')
      const snapBefore = snapshotState(bot) // 过期计划守卫：思考前快照
      const raw = await aiChat(cfg.aiModel, messages, 400, suggestedTemperature(loopPressure, formatRetries))
      if (token !== taskToken) { log('[AI] 任务已被中断/断线，旧循环退出'); return } // 防僵尸循环误清检查点或在死连接上发言
      const out = parseModelOutput(raw)
      if (out.formatError) { // 串格式/空输出：原文不外发，喂回让它重出
        if (formatRetries < 2) {
          formatRetries++
          log(C.gray + '[系统] 模型输出格式不对，已让它重新输出（第' + formatRetries + '次）' + C.reset)
          history.push({ role: 'user', content: '[系统] 你刚才的输出格式错误。用 Mindcraft 格式重新输出：一句话想法 + 另起一行 !命令(参数)，或只说话。禁止 JSON/XML。' })
          continue
        }
        const reply = lastToolFailed
          ? '我刚才输出乱了没能继续。刚才那步也没成功：' + lastFailure + '。我先停在这里，你看看要不要换个方法。'
          : '我刚才输出乱了，没能执行，你再说一次我重做。'
        history.push({ role: 'assistant', content: reply })
        log(C.blue + '[回复] ' + reply + C.reset)
        sayChat(bot, reply)
        if (taskLike) recordJournal('未完成', reply); currentTask = ''; clearCheckpoint()
        return
      }
      formatRetries = decayBudget(formatRetries) // 正常输出一步：格式错误预算衰减（见 decayBudget）
      if (out.thought) log(C.magenta + '[AI] ' + out.thought + C.reset)
      if (out.reply !== undefined || out.done || !out.tool) {
        if (taskLike && toolsUsed === 0 && nudges < 2) { nudges++; history.push({ role: 'user', content: '[系统] 这是任务，不要只回复，立刻调用工具执行，完成后才 done。' }); continue }
        if (taskLike && toolsUsed > 0 && nudges < 3 && !/完成|做完|砍完|挖完|到了|停下等待|等你|失败|卡住|没找到|找不到/.test(String(out.reply || ''))) { nudges++; history.push({ role: 'user', content: '[系统] 任务还没确认完成，不要结束。继续调用工具做下一步，全部做完再汇报 done。' }); continue }
        // postcondition 验收：模型说完成不算数，背包增量够数才放行；不够回喂真实进度续做（最多 3 次重规划）
        if (taskLike && taskGoal && toolsUsed > 0 && postReplans < 3 && !/失败|卡住|没找到|找不到|做不到|等你/.test(String(out.reply || ''))) {
          const got = countGoal(bot, taskGoal) - taskGoal.baseline
          const invStaleWhy = inventoryStaleVerdict(inventoryStale, Date.now(), invFingerprint(bot))
          if (!invStaleWhy) inventoryStale = null
          if (got >= taskGoal.target && invStaleWhy) { // 新鲜度门：旧背包假达标不放行，等同步后复验
            log('[验收] 背包过期（' + invStaleWhy + '），达标验收推迟，同步后复验')
            history.push({ role: 'user', content: '[系统验收] 你刚死亡/重生或重连，背包可能还没同步（掉落物可能已不在身上），暂时不能按当前背包确认完成。先感知核对真实背包和位置，确认东西还在再汇报完成；不在了就继续补齐或回去捡。' })
            await new Promise(r => setTimeout(r, 3000))
            continue
          }
          if (got < taskGoal.target) {
            postReplans++
            log('[验收] 未达标：' + taskGoal.label + ' 已新增 ' + got + '/' + taskGoal.target + '，续做（重规划 ' + postReplans + '/3）')
            history.push({ role: 'user', content: '[系统验收] 还没做完：目标新增 ' + taskGoal.target + ' 个「' + taskGoal.label + '」，背包实际只新增了 ' + got + ' 个，还差 ' + (taskGoal.target - got) + ' 个。不要汇报完成，继续调用工具补齐；实在做不到就明确汇报卡点。' })
            continue
          }
          log('[验收] 达标：' + taskGoal.label + ' 已新增 ' + got + '/' + taskGoal.target)
        }
        let reply = String(out.reply || '').trim()
        if (!reply && emptyRetries < 1) { // 空回复：让它补一句有内容的
          emptyRetries++
          history.push({ role: 'user', content: '[系统] 你刚才没有给出回复内容。补一句有内容的回复：任务完成了就汇报结果，没完成就说卡在哪、打算怎么办。只输出 JSON。' })
          continue
        }
        if (lastToolFailed && reply.length < 8 && reportNudges < 1) { // 失败后想短句收工：催它汇报结果
          reportNudges++
          history.push({ role: 'user', content: '[系统] 上一步工具失败了，不许用短句应付。由你自己汇报这次的结果：失败原因、做到了哪一步、建议下一步，汇报完才 done。只输出 JSON。' })
          continue
        }
        if (!reply) reply = lastToolFailed
          ? '刚才那步没成功：' + lastFailure + '。我先停在这里，你看看要不要换个方法。'
          : '我一时没组织好语言，你再说一次？'
        history.push({ role: 'assistant', content: reply })
        log(C.blue + '[回复] ' + reply + C.reset)
        sayChat(bot, reply)
        // self-prompter（Mindcraft 吸收）：长任务没确认完成就结束，自动续跑
        if (taskLike && selfResumeCount < 5 && !/完成|做完|失败|卡住|等你|停下|记住了|记下了|记进/.test(reply)) {
          selfResumeCount++
          log('[自主] 任务未确认完成，自动续跑第' + selfResumeCount + '次')
          setTimeout(() => { if (!agentRunning) agentLoop(bot, from, '[续跑] 继续完成刚才的任务：' + currentTask) }, 1500)
        } else { if (taskLike) recordJournal(/失败|卡住|没找到|找不到|做不到/.test(reply) ? '未完成' : '完成', reply); currentTask = ''; clearCheckpoint() }
        return
      }
      const tool = tools[out.tool]
      // 参数派发前校验：不合格不执行、不计连败，把确切错误喂回改参数（见 validateToolArgs）
      const argError = validateToolArgs(out.tool, out.args, tools)
      if (argError) {
        argRetries++
        if (argRetries <= 3) {
          log(C.gray + '[系统] 工具参数不合格未执行（第' + argRetries + '次）：' + argError + C.reset)
          history.push({ role: 'user', content: '[系统] 刚才的工具调用参数不合格，没有执行，也不算失败：' + argError + '。按 !命令(参数) 格式改正参数后重新输出这一步，坐标/数量必须是纯数字。' })
          continue
        }
        const reply = '我连续几次把工具参数写错了（' + argError + '），先停在这里，你再说一次我重做。'
        history.push({ role: 'assistant', content: reply })
        log(C.blue + '[回复] ' + reply + C.reset)
        sayChat(bot, reply)
        if (taskLike) recordJournal('未完成', reply); currentTask = ''; clearCheckpoint()
        return
      }
      argRetries = 0
      // 过期计划守卫：思考期间世界已大变，这一步作废，看新感知重决策；
      // 连续作废 3 次后放行，防被持续推搡时活锁（生存反射在循环顶先跑）
      if (tool && !STALE_EXEMPT.has(out.tool) && staleRejects < 3) {
        const stale = staleReasons(snapBefore, snapshotState(bot))
        if (stale.length) {
          staleRejects++
          log('[系统] 计划已过期作废（' + staleRejects + '/3）：' + stale.join('；'))
          history.push({ role: 'user', content: '[系统] 你思考期间世界变了：' + stale.join('；') + '。刚才的 ' + out.tool + ' 已作废没执行。看最新感知重新决策，危险先处理（吃/逃/打），别按旧坐标旧状态行动。' })
          continue
        }
      }
      // 任务级失败记忆拒绝（见 episodeBlocked）：同招同情境已失败>=2次不执行、不计连败
      if (!STALE_EXEMPT.has(out.tool) && !isPollingTool(out.tool)) {
        const epEntry = episodeFails.get(episodeKey(out.tool, out.args))
        if (episodeBlocked(epEntry, episodeContext(bot))) {
          // 确定性换位补救（见 episodeRemedyVerdict）：首次被拒先自动走开，
          // 走满 6 格情境解除、模型可在新位置重试同招，不耗拒绝次数
          const epKey = episodeKey(out.tool, out.args)
          if (episodeRemedyVerdict({ tool: out.tool, dim: epEntry.dim, hp: bot.health, inWater: !!(bot.entity && bot.entity.isInWater), now: Date.now(), lastRemedyAt: episodeRemedies.get(epKey) || 0 })) {
            episodeRemedies.set(epKey, Date.now())
            if (episodeRemedies.size > 64) episodeRemedies.delete(episodeRemedies.keys().next().value)
            log('[系统] 失败记忆换位补救：' + out.tool + ' 同地连败 ' + epEntry.count + ' 次，自动走开 12 格换位置再试')
            await runToolWithWatchdog(bot, 'move_away', () => tools.move_away(bot, { distance: 12 }), { distance: 12 }, 60000).catch(e => log('[系统] 换位补救没走成：' + e.message))
            if (token !== taskToken) { log('[AI] 任务被中断'); setStatus(''); return }
            const ctxAfter = episodeContext(bot)
            if (ctxAfter && !episodeBlocked(epEntry, ctxAfter)) {
              history.push({ role: 'user', content: '[系统] ' + out.tool + ' 在原位置已失败 ' + epEntry.count + ' 次（' + epEntry.msg + '），系统已自动带你走开换了位置，限制解除。看最新感知，在新位置重试原步骤或换目标，别走回原地原样重试。' })
              continue
            }
            log('[系统] 换位补救没走开 6 格，按拒绝计数处理')
          }
          episodeRefusals++
          log('[系统] 失败记忆拒绝执行 ' + out.tool + '（同情境已失败 ' + epEntry.count + ' 次，第 ' + episodeRefusals + ' 次拒绝）')
          if (episodeRefusals >= 3) {
            const reply = '我卡住了：' + out.tool + ' 在这个位置和背包状态下已失败 ' + epEntry.count + ' 次（' + epEntry.msg + '），换招也没换成，先停下，你看看要不要换个方法。'
            history.push({ role: 'assistant', content: reply }); log(C.blue + '[回复] ' + reply + C.reset); sayChat(bot, reply)
            recordJournal('卡住停下', reply); currentTask = ''; clearCheckpoint(); return
          }
          history.push({ role: 'user', content: '[系统] ' + out.tool + ' 没有执行：同一动作同一目标在当前位置、当前背包下已经失败 ' + epEntry.count + ' 次（' + epEntry.msg + '），原样重试只会再失败。先改变情境再试：走开 6 格以上换个位置/区域，或先补齐/腾空背包改变库存，或换完全不同的工具；情境变了这条限制自动解除。' })
          continue
        }
      }
      { const cv = connectionVerdict(bot, currentBot) // 派发前再查一次：思考期间断线不把工具发到死连接上计连败
        if (cv) { if (taskLike && currentTask) saveCheckpoint('派发 ' + out.tool + ' 前连接未就绪（' + cv + '），等待重连后继续'); log('[自主] 派发前连接未就绪（' + cv + '），' + out.tool + ' 未执行，检查点保留等重连续跑'); setStatus(''); return } }
      // 思考期间死亡（sessionPreflight 的 dead_or_respawning 一项）：循环顶的
      // waitForRespawn 只挡思考前，aiChat 思考的几秒里被打死时工具会派发给
      // 尸体，挂超时还计连败。派发前再查血量：死了先等复活，刚才那步作废，
      // 复活后看新感知（位置/背包都变了）重新决策；等不到复活存检查点停下。
      if (bot.health != null && bot.health <= 0) {
        log('[自主] 思考期间已死亡，' + out.tool + ' 未派发，等复活后重新决策')
        if (!(await waitForRespawn(bot, token))) {
          if (token === taskToken && bot === currentBot) { if (taskLike && currentTask) saveCheckpoint('死亡未复活，任务保留'); log('[自主] 等复活超时，任务检查点保留，复活后重发指令即可续'); sayChat(bot, '我死了还没复活成功，任务先存着，复活后你喊我继续。') }
          setStatus(''); return
        }
        if (token !== taskToken) { log('[AI] 任务被中断'); setStatus(''); return }
        history.push({ role: 'user', content: '[系统] 你刚才思考期间死亡并已复活，刚才计划的 ' + out.tool + ' 已作废没执行。先看最新感知确认位置和背包（掉落物可能不在身上），再决定继续原任务还是先回去捡东西。' })
        continue
      }
      log(C.yellow + '[AI→工具] ' + out.tool + ' ' + JSON.stringify(out.args || {}) + C.reset)
      let result
      setStatus('调用工具 ' + out.tool)
      toolStartedAt = Date.now()
      const toolStartLocal = toolStartedAt
      const invBefore = invTotal()
      const fpBeforeTool = stateFp() // 跨工具无进展守卫：执行前状态指纹
      const targetCount = () => { try { const n = (out.args || {}).item; return n ? bot.inventory.items().filter(i => i.name === n).reduce((s2, i) => s2 + i.count, 0) : 0 } catch { return 0 } }
      const targetBefore = targetCount()
      try {
        if (!tool) throw new Error('没有这个工具: ' + out.tool)
        toolsUsed++; result = await runToolWithWatchdog(bot, out.tool, () => tool(bot, out.args || {}), out.args)
      } catch (e) { result = '失败: ' + translateError(e) }
      const eventInterrupted = toolInterruptedByEvent(lastEventInterruptAt, toolStartLocal)
      // 未验证成功复验（见 unverifiedAcquire）：被事件打断不算；连着 2 次同目标未验证强制换方法
      const unverifiedNote = eventInterrupted ? '' : unverifiedAcquire(out.tool, out.args, result, invBefore, invTotal(), targetBefore, targetCount())
      const uvKey = out.tool + ':' + ((out.args || {}).item || (out.args || {}).block || '')
      unverifiedStreak = unverifiedNote ? (uvKey === unverifiedKey ? unverifiedStreak + 1 : 1) : 0
      unverifiedKey = unverifiedNote ? uvKey : ''
      if (unverifiedNote) log('[系统] 未验证成功（第' + unverifiedStreak + '次）：' + unverifiedNote)
      if (!eventInterrupted && !STALE_EXEMPT.has(out.tool) && !isPollingTool(out.tool)) {
        recordEpisodeOutcome(out.tool, out.args, !result.startsWith('失败:') && !unverifiedNote, episodeContext(bot), unverifiedNote || result)
        recordSetback(out.tool, out.args, !result.startsWith('失败:') && !unverifiedNote, unverifiedNote || result)
        toolStats = recordToolStat(toolStats, out.tool, !result.startsWith('失败:') && !unverifiedNote, unverifiedNote || result) // 跨重启可靠性账本，随检查点落盘
        episodeRefusals = 0 // 真执行了一步，拒绝计数清零
      }
      lastToolFailed = result.startsWith('失败:') && !eventInterrupted
      if (lastToolFailed) lastFailure = result.slice(3)
      else if (!eventInterrupted) { aiResumeCount = 0; staleRejects = 0; nudges = decayBudget(nudges); emptyRetries = decayBudget(emptyRetries); reportNudges = decayBudget(reportNudges) } // 有一步真成功：接口恢复、世界稳定，续跑/过期作废额度清零；被事件打断的「成功」不算
      // 无进展守卫：同一工具同参数连败 3 次，禁止原样重试，逼模型换方法或汇报
      const sig = out.tool + JSON.stringify(out.args || {})
      // 被世界事件打断不是工具失败：不计连败/同类连败/错误签名/往返/停滞，防误判卡死停任务
      failStreak = eventInterrupted ? 0 : (lastToolFailed && sig === lastToolSig ? failStreak + 1 : (lastToolFailed ? 1 : 0))
      lastToolSig = eventInterrupted ? '' : sig
      coarseFail = eventInterrupted ? 0 : (lastToolFailed && out.tool === coarseTool ? coarseFail + 1 : (lastToolFailed ? 1 : 0))
      coarseTool = eventInterrupted ? '' : out.tool
      const curErrSig = lastToolFailed ? errorSignature(out.tool, result) : ''
      errSigStreak = eventInterrupted ? 0 : (curErrSig && curErrSig === errSig ? errSigStreak + 1 : (curErrSig ? 1 : 0))
      errSig = curErrSig
      const polling = isPollingTool(out.tool)
      pollStreak = polling ? pollStreak + 1 : 0
      if (!eventInterrupted && !polling) recentExec.push({ sig, gained: invTotal() > invBefore, progressed: invTotal() !== invBefore || (!lastToolFailed && !unverifiedNote && PROGRESS_TOOLS.has(out.tool)) })
      if (recentExec.length > 16) recentExec.splice(0, recentExec.length - 16)
      const ppCycles = eventInterrupted || polling ? 0 : pingPongCycles(recentExec)
      const cyc = eventInterrupted || polling ? { len: 0, reps: 0 } : cycleRepetitions(recentExec)
      // 停滞守卫：成功但世界状态（位置/背包/维度）没变地重复同一动作，同样是死循环（如反复 goto 同一点、collect 无掉落）；轮询工具豁免（见 isPollingTool）；
      // attack_nearest 也豁免：原地打怪本就不改位置背包，血量已不入指纹，不豁免会把正常连打 5 只怪误判原地打转停任务（怪打不死有连败/错误签名守卫兜底）
      const stallKey = sig + '@' + stateFp()
      const stallExempt = polling || out.tool === 'attack_nearest'
      const stallCount = eventInterrupted || stallExempt ? 0 : (stallSeen.get(stallKey) || 0) + 1
      if (!eventInterrupted && !stallExempt) stallSeen.set(stallKey, stallCount)
      if (stallSeen.size > 200) stallSeen.clear()
      // 压力取各守卫最严重者（真成功且状态有变化时自然降回低温）；下一步思考据此升温换思路
      if (!eventInterrupted) noProgressStreak = noProgressStep(noProgressStreak, out.tool, fpBeforeTool, stateFp(), !lastToolFailed && !unverifiedNote)
      loopPressure = eventInterrupted ? loopPressure : Math.max(failStreak, coarseFail - 1, errSigStreak, stallCount - 1, ppCycles >= 2 ? 3 : 0, cyc.reps >= 2 ? 3 : 0, noProgressVerdict(noProgressStreak) === 'warn' ? 3 : 0)
      toolStartedAt = 0
      if (taskLike) saveCheckpoint(out.tool + ': ' + result + (eventInterrupted ? '（被世界事件打断，可能未完成，续跑先核实）' : ''))
      if (token !== taskToken) { log('[AI] 任务已被中断/断线，进度已存检查点，旧循环退出'); return }
      log(C.green + '[工具结果] ' + result + C.reset)
      history.push({ role: 'assistant', content: '调用工具 ' + out.tool + ' ' + JSON.stringify(out.args || {}) })
      if (pollingVerdict(pollStreak) === 'stop') { // 连续轮询 20 步没真动作：停下汇报，不无限烧 API
        const reply = '我卡住了：连续 ' + pollStreak + ' 步只在等待/查状态没真动作，先停下，你看看要不要换个方法。'
        history.push({ role: 'assistant', content: reply })
        log(C.blue + '[回复] ' + reply + C.reset)
        sayChat(bot, reply)
        recordJournal('卡住停下', reply); currentTask = ''; clearCheckpoint()
        return
      }
      if (ppCycles >= 3) { // 警告后仍 A-B-A-B 零收益往返：停下汇报，不无限烧 API
        const reply = '我卡住了：两个动作来回往返了 3 轮但背包一点没多（' + out.tool + '），先停下避免死循环，你看看要不要换个方法。'
        history.push({ role: 'assistant', content: reply })
        log(C.blue + '[回复] ' + reply + C.reset)
        sayChat(bot, reply)
        recordJournal('卡住停下', reply); currentTask = ''; clearCheckpoint()
        return
      }
      if (cyc.reps >= 3) { // 警告后仍重复同一组 3~4 步动作且零进展：停下汇报，不无限烧 API
        const reply = '我卡住了：同一组 ' + cyc.len + ' 步动作重复了 ' + cyc.reps + ' 轮但一点进展都没有，先停下避免死循环，你看看要不要换个方法。'
        history.push({ role: 'assistant', content: reply })
        log(C.blue + '[回复] ' + reply + C.reset)
        sayChat(bot, reply)
        recordJournal('卡住停下', reply); currentTask = ''; clearCheckpoint()
        return
      }
      if (stallCount >= 5) { // 警告后仍原地打转：主动停下汇报，不无限烧 API（ollaCraft 步数上限思路）
        const reply = '我卡住了：同一动作重复了 ' + stallCount + ' 次但位置和背包都没变化（' + out.tool + '），先停下避免死循环，你看看要不要换个方法。'
        history.push({ role: 'assistant', content: reply })
        log(C.blue + '[回复] ' + reply + C.reset)
        sayChat(bot, reply)
        recordJournal('卡住停下', reply); currentTask = ''; clearCheckpoint()
        return
      }
      if (noProgressVerdict(noProgressStreak) === 'stop') { // 换着工具做 10 步世界状态纹丝不动：停下汇报，不无限烧 API（见 noProgressStep）
        const reply = '我卡住了：换着方法做了 ' + noProgressStreak + ' 步，但位置和背包一点没变，先停下避免空转，你看看要不要换个方法。'
        history.push({ role: 'assistant', content: reply })
        log(C.blue + '[回复] ' + reply + C.reset)
        sayChat(bot, reply)
        recordJournal('卡住停下', reply); currentTask = ''; clearCheckpoint()
        return
      }
      if (errSigStreak >= 3) { // 同工具同错误连败 3 次（换参数也没用）：停下汇报，不无限重规划烧 API
        const reply = '我卡住了：' + out.tool + ' 换着参数试了 ' + errSigStreak + ' 次都是同一个错误（' + lastFailure + '），先停下，你看看是不是缺工具/前置条件没满足。'
        history.push({ role: 'assistant', content: reply })
        log(C.blue + '[回复] ' + reply + C.reset)
        sayChat(bot, reply)
        recordJournal('卡住停下', reply); currentTask = ''; clearCheckpoint()
        return
      }
      const blockChanges = drainBlockChanges(bot)
      history.push({ role: 'user', content: '[工具结果] ' + result + (blockChanges ? '\n[身边方块变化] ' + blockChanges + '（净变化：放/挖被服务器回滚、门状态、水火蔓延都看这里，与工具结果矛盾时以变化为准）' : '') + (eventInterrupted ? '（执行期间发生世界事件打断：此结果可能未真正完成、状态已变，不要直接当成功，先按下一条事件和最新感知核实再继续；这不算工具本身失败）' : '') + (lastToolFailed ? recoveryHint(out.tool, out.args, result, Math.max(failStreak, coarseFail)) : '') + (unverifiedNote ? '\n[系统未验证] ' + unverifiedNote + (unverifiedStreak >= 2 ? '。同一获取动作已连着 ' + unverifiedStreak + ' 次没真拿到东西，严禁再用同一招：换位置/换目标/先腾背包或补前置，做不到就汇报卡点。' : '。') : '') + (errSigStreak === 2 ? '\n[系统] 同一工具已两次报同一个错误，换坐标/换参数没用：先补前置条件（缺工具就先合成、不可达就换区域）或换完全不同的工具，再失败一次我会停下汇报。' : '') + (failStreak >= 3 ? '\n[系统] 同一操作已连败 ' + failStreak + ' 次，禁止原样重试：换工具/换参数/先感知确认，做不到就汇报卡点。' : '') + (coarseFail >= 4 && failStreak < 3 ? '\n[系统] 同类动作 ' + out.tool + ' 已连败 ' + coarseFail + ' 次，不要只微调坐标/参数继续试：换工具、换区域或先感知确认，做不到就汇报卡点。' : '') + (ppCycles === 2 ? '\n[系统] 你正在两个动作之间来回往返（A-B-A-B）且背包零收益，属于往返死循环：严禁继续这两个动作，立刻换全新方向/目标或完全不同的工具打破循环。' : '') + (cyc.reps === 2 ? '\n[系统] 你正在重复同一组 ' + cyc.len + ' 步动作（已 ' + cyc.reps + ' 轮）且背包毫无进展，属于多步死循环：严禁再按这个顺序做，立刻换全新目标/区域或完全不同的工具打破循环，再重复一轮我会停下汇报。' : '') + (stallCount >= 3 ? '\n[系统] 你已在世界状态不变的情况下重复同一动作 ' + stallCount + ' 次，属于原地打转：立刻换工具/换目标/先感知，做不到就汇报卡点，不要再重复。' : '') + (pollingVerdict(pollStreak) === 'warn' ? '\n[系统] 你已连续 ' + pollStreak + ' 步只等待/查状态：等的东西好了就立刻做下一步真动作，还没好就说明在等什么；再轮询下去我会停下汇报。' : '') + (noProgressVerdict(noProgressStreak) === 'warn' ? '\n[系统] 你已连续 ' + noProgressStreak + ' 步没让位置或背包有任何变化（换工具也不算进展）：立刻做能真正改变状态的动作（走远换区域、先补前置、真挖真捡），做不到就汇报卡点；再这样空转我会停下汇报。' : '') })
      await compressIfNeeded()
    }
    log(C.blue + '[回复] 这事有点复杂，我先做到这，你看看还差啥' + C.reset)
    sayChat(bot, '这事有点复杂，我先做到这，你看看还差啥')
  } catch (e) {
    log('AI 指挥失败:', translateError(e))
    // AI 接口暂时故障不丢长任务（吸收 aiplayer-mc-bot 的 retryable 分类）：
    // aiChat 内已重试 3 次仍失败，多半是断网/限流/服务端抖动。旧逻辑直接
    // 报错结束、任务死在原地等主人重发；现在凭检查点退避自动续跑（20/40/80s，
    // 最多 3 次），主人喊停（token 变）或 4xx 配置错误绝不续跑。
    if (taskLike && currentTask && token === taskToken && e.retryable && aiResumeCount < 3) {
      aiResumeCount++
      const delay = aiResumeDelayMs(aiResumeCount, e.retryAfterMs) // 限流时等够 Retry-After 再续跑，不把额度烧在冷却窗口里
      log('[自主] AI 接口故障，' + delay / 1000 + 's 后自动续跑任务（第' + aiResumeCount + '/3 次）')
      if (aiResumeCount === 1) sayChat(bot, '我这边连接抖了一下，任务没丢，稍后自动继续。')
      const resumeTask = currentTask
      setTimeout(() => {
        if (!agentRunning && token === taskToken && currentTask === resumeTask)
          agentLoop(bot, from, '[续跑] AI 接口恢复后继续未完成任务：' + resumeTask + '。先感知确认现状，已完成的部分不要重复。')
      }, delay)
    } else {
      if (taskLike && token === taskToken) recordJournal('出错停下', translateError(e))
      log(C.blue + '[回复] 我这边出了点问题：' + translateError(e) + C.reset)
      sayChat(bot, '我这边出了点问题：' + translateError(e))
    }
  } finally {
    saveFacts()
    toolStartedAt = 0
    if (token === taskToken) { agentRunning = false; setStatus('') }
  }
}
function stopAll(bot) {
  taskToken++
  markZombieTool(bot)
  bot._toolGen = ++toolGen // 作废当前工具世代：挖矿/捡拾/寻路循环下一轮自退，不再喊停后还继续干
  msgQueue.length = 0
  recordJournal('主人喊停', '主人中途喊停，未做完'); currentTask = ''; selfResumeCount = 99; clearCheckpoint() // 动作管理器：主人喊停，取消续跑并清检查点
  agentRunning = false
  queueGen++ // 作废旧队列世代（吸收 moss-live startTask 的 ctl 身份守卫：旧任务 finally 只清自己）
  queueRunning = false // 停止后队列解锁，新消息不再误判排队
  toolStartedAt = 0
  setStatus('')
  cancelToolSideEffects(bot)
  log('[AI] 已停止当前任务')
  sayChat(bot, '停了')
}

// 非主人喊名字：简单聊天回复
async function aiReply(bot, from, text) {
  if (!cfg.aiKey || !cfg.aiBase) return
  const now = Date.now()
  if (now - lastAiAt < 8000) return
  lastAiAt = now
  try {
    await modelReady
    const reply = await aiChat(cfg.flashModel || cfg.aiModel, [
      { role: 'system', content: '你是 Minecraft 玩家 ' + cfg.username + '，用中文简短自然回复（不超过60字），不要提自己是AI。' + perception(bot) },
      { role: 'user', content: from + ' 说：' + text }
    ], 150)
    if (reply.trim()) { log(C.blue + '[回复] ' + reply.trim() + C.reset); sayChat(bot, reply.trim()) }
  } catch (e) { log('AI 调用失败:', translateError(e)) }
}

// 主人入口：stop 立即中断，其余排队依次处理（连发合并），不打断当前任务
let msgQueue = []
let queueRunning = false
let queueGen = 0 // 队列世代：stop/断线后旧 processQueue 不许清新队列的锁、不许抢新消息，防两个 agentLoop 并行抢工具
async function runDirect(bot, from, text) { // !指令走工具，返回是否已处理
  const m = text.match(/^!(\w+)\s*(.*)$/)
  if (!m) return false
  const [, cmd, rest] = m; const p = rest.split(/\s+/).filter(Boolean)
  const direct = {
    status: () => tools.status(bot, {}),
    come: () => tools.come(bot, { player: from }),
    follow: () => tools.follow(bot, { player: from }),
    goto: () => tools.goto(bot, { x: p[0], y: p[1], z: p[2] }),
    mine: () => tools.mine(bot, { block: p[0], count: p[1] }),
    pure: async () => { bot.chat('/purelist add ' + cfg.owner); setTimeout(() => bot.chat('/pure'), 1000); return '切换纯净模式' }
  }
  if (!direct[cmd]) return false
  const directArgs = { goto: { x: p[0], y: p[1], z: p[2] }, mine: { block: p[0], count: p[1] } }[cmd]
  const directError = directArgs ? validateToolArgs(cmd, directArgs, tools) : null
  if (directError) { sayChat(bot, '参数不对：' + directError + '。用法：!goto x y z / !mine 方块 数量'); return true } // 防 !goto 缺坐标拿 NaN 寻路挂死
  setStatus('调用工具 !' + cmd); toolStartedAt = Date.now()
  const directStart = toolStartedAt
  try { const r = await runToolWithWatchdog(bot, cmd, direct[cmd], { count: p[1] }); if (r) { const msg = toolInterruptedByEvent(lastEventInterruptAt, directStart) ? r + '（但执行期间发生世界事件，可能没真正完成）' : r; log(C.green + '[工具结果] ' + msg + C.reset); sayChat(bot, msg) } }
  catch (e) { log(C.green + '[工具结果] 失败: ' + translateError(e) + C.reset); sayChat(bot, '失败: ' + translateError(e)) }
  toolStartedAt = 0; setStatus('')
  return true
}
async function processQueue() {
  if (queueRunning) return
  queueRunning = true
  const gen = ++queueGen
  try {
    while (msgQueue.length && gen === queueGen) {
      // 短暂等一下，把连发的几条合并成一条再处理
      if (!msgQueue[0].text.startsWith('!')) await new Promise(r => setTimeout(r, 700))
      if (gen !== queueGen || !msgQueue.length) break // 等合并期间被 stop/断线：旧世代不抢新消息、空队列不取 undefined
      const first = msgQueue.shift()
      let text = first.text
      if (!text.startsWith('!')) {
        while (msgQueue.length && !msgQueue[0].text.startsWith('!') && msgQueue[0].bot === first.bot) {
          text += '；' + msgQueue.shift().text
        }
      }
      const liveBot = (currentBot && currentBot.entity) ? currentBot : first.bot // 断线重连后队列改绑新 bot，不拿死连接执行
      if (text.startsWith('!') && await runDirect(liveBot, first.from, text)) continue
      await agentLoop(liveBot, first.from, text)
    }
  } finally { if (gen === queueGen) { queueRunning = false; if (!agentRunning) setStatus('') } } // 旧世代 finally 不清新队列锁
}
async function sideChat(bot, from, text) { // 任务执行中并行闲聊/问进度，不打断任务
  try {
    const reply = await aiChat(cfg.aiModel, [
      { role: 'system', content: '你是 PorterFake01，主人的 Minecraft 伙伴。你正在执行任务的途中，主人插话问你。结合当前状态简短自然地回复一句，不要输出 JSON，不要提工具。' },
      { role: 'user', content: '[当前状态] ' + (statusText || '忙碌中') + '\n[感知]\n' + perception(bot) + '\n主人说：' + text }
    ], 150)
    const r = reply.trim().replace(/\{[\s\S]*\}/, '').trim()
    if (r) { log(C.blue + '[回复] ' + r + C.reset); sayChat(bot, r) }
  } catch (e) { log('并行回复失败:', translateError(e)) }
}
// 重复指令去重（吸收 voxelborne src/brain/tasks/queue.ts add()：open 的同 goal
// 不重复入队）。主人等急了把同一句任务连发两遍，旧逻辑第二遍排队，当前任务
// 做完又整遍重做（量化任务基准重置、再挖一份）；现在正在执行或已排队的同
// 指令直接忽略（只记日志不刷屏），做完后再发同一句仍正常执行。
function normGoalText(s) { return String(s || '').toLowerCase().replace(/[\s，。！？、；：,.!?;:'"“”‘’()（）]/g, '') } // 纯函数
function isDuplicateTask(text, runningTask, queuedTexts) { // 纯函数
  const n = normGoalText(text)
  if (n.length < 2) return false
  if (runningTask && normGoalText(runningTask) === n) return true
  return (queuedTexts || []).some(t => normGoalText(t) === n)
}
function aiCommand(bot, from, text) {
  text = String(text || '').trim()
  if (!text) return
  if (/^(stop|停|停下|别动|!stop|不|不要|别|取消)$/i.test(text)) return stopAll(bot)
  if (isDuplicateTask(text, agentRunning ? currentTask : '', msgQueue.map(m => m.text))) {
    log(C.cyan + '[主人] ' + text + '（与正在执行/已排队的指令相同，已忽略，不会重复做）' + C.reset)
    return
  }
  // 任务中插话：问句/闲聊并行回复；新任务指令才排队
  if (agentRunning && !text.startsWith('!') && !/^(去|来|挖|砍|做|跟|tp|传送|使用|打开|放|建|打|吃|睡)/.test(text)) {
    log(C.cyan + '[主人] ' + text + '（并行回复，任务继续）' + C.reset)
    sideChat(bot, from, text)
    return
  }
  const queued = queueRunning || msgQueue.length > 0
  log(C.cyan + '[主人] ' + text + (queued ? '（已排队）' : '') + C.reset)
  msgQueue.push({ bot, from, text })
  processQueue()
}

function start() {
  startLoopWatch() // 只启动一次（内部防重），重连不叠加采样器
  log('正在进入世界…')
  if (process.env.DEBUG) log('连接 ' + cfg.host + ':' + cfg.port + ' 用户名=' + cfg.username + ' auth=' + cfg.auth)
  const opts = { host: cfg.host, port: cfg.port, username: cfg.username, auth: cfg.auth, version: cfg.version }
  if (cfg.target) { // TCP 连 SRV 目标，握手域名保持 MC_HOST（模拟真实客户端）
    opts.connect = (client) => {
      client.setSocket(net.connect(cfg.targetPort || cfg.port, cfg.target))
      client.emit('connect')
    }
  }
  const bot = mineflayer.createBot(opts)
  currentBot = bot
  bot.loadPlugin(pathfinder)
  trackOwnAir(bot) // 插件监听之后修正氧气，防附近生物的 air_supply 覆盖自己的
  installBreathReflex(bot) // 头入水持续按跳上浮，工具下潜氧气≤8 才抢
  installFallReflex(bot) // 高处坠落投影落点倒水缓冲，落地收回水桶
  installDoorWalk(bot) // 木门/栅栏门自动开门穿行、过后关上，锁门拉黑绕行
  trackDamageCause(bot) // 记录伤害来源，掉血/死亡事件带原因给模型
  installEffectLifecycle(bot) // 效果时长递减+重生清空，防漏移除包时漂浮/疲劳永久挂身
  installPositionGuard(bot) // 坐标 NaN 就地修复，防击退污染后长任务冻结
  wrapMovementTickEnd(bot) // 移动包后补 tick_end，防新版服务端限流踢人
  installPacketGuard(bot) // play 阶段不可解析包跳过，防登录即掉线循环
  trackBlockChanges(bot) // 身边方块净变化摘要，工具结果后喂模型（防静默回滚/蔓延看不见）
  const connectAt = Date.now()
  bot._spawnTimer = setTimeout(() => {
    if (spawnTimeoutDue(connectAt, Date.now(), !!bot.entity, bot === currentBot)) {
      log('连接 60s 未进入世界，主动断开重连（任务检查点保留）')
      try { bot.end() } catch {}
    }
  }, 60000)

  if (firstTry) { // 服务器首连常挂起，主动断开重连一次（实测规律）
    firstTry = false
    setTimeout(() => { if (!bot.entity) { if (process.env.DEBUG) log('首连热身断开，正式重连'); try { bot.end() } catch {} } }, 4000)
  }
  bot._client.on('show_dialog', (p) => handleDialog(bot, p.dialog))
  bot._client.on('code_of_conduct', () => { // 26.1+ 行为准则确认
    log('收到行为准则，自动接受')
    try { bot._client.write('accept_code_of_conduct', {}) } catch (e) { log(e.message) }
  })

  bot.once('spawn', () => {
    clearTimeout(bot._spawnTimer)
    reconnectDelay = 5000
    const mv = new Movements(bot); mv.canDig = false // 防传送后区块未加载时 pathfinder digTime 空指针崩溃
    mv.maxDropDown = SAFE_DROP; mv.allowParkour = false // harness guards：不规划跳崖/跑酷路线，手机延迟下必摔
    doorsAsWays(bot, mv) // 手开门对规划是通路，不再把关着的木门当墙绕远/失败
    installEdgeGuard(bot)
    bot.pathfinder.setMovements(mv)
    bot.pathfinder.thinkTimeout = 5000 // 有界寻路（cxk hiyori.8）：gotoNear 按距离动态调，默认 5s
    bot.pathfinder.searchRadius = 96 // 默认 -1 无限扩展会撑爆手机堆，封顶 96（gotoNear 内按距离 48~128）
    bot.pathfinder.tickTimeout = 20 // 每 tick 算路至多 20ms（默认 40），给 keep-alive/物理留事件循环
    { const p = bot.entity.position; log(C.blue + '进入世界成功，坐标 (' + Math.floor(p.x) + ', ' + Math.floor(p.y) + ', ' + Math.floor(p.z) + ')' + C.reset) }
    if (pendingCommand) { const c = pendingCommand; pendingCommand = ''; setTimeout(() => bot.chat('/' + c), 1000) }
    else if (cfg.loginPassword && !handleDialog.seen) setTimeout(() => bot.chat('/login ' + cfg.loginPassword), 1500)
    // 纯净模式优化：把主人加进假人的纯净列表
    if (cfg.owner) setTimeout(() => bot.chat('/purelist add ' + cfg.owner), 6000)
    // 检查点续跑：等登录/公告/纯净列表都处理完再恢复未完成长任务（30分钟内、最多续3次防死循环）
    const tryResume = (n) => {
      const cp = taskCheckpoint
      if (!cp || !bot.entity || bot !== currentBot) return
      if (Date.now() - cp.at > 30 * 60 * 1000 || (cp.resumes || 0) >= 3) { log('[自主] 未完成任务检查点已过期或续跑次数用完，已清除：' + cp.task); clearCheckpoint(); return }
      if (agentRunning) { if (n < 4) setTimeout(() => tryResume(n + 1), 15000); return }
      cp.resumes = (cp.resumes || 0) + 1; cp.at = Date.now(); saveFacts()
      log('[自主] 恢复未完成任务（第' + cp.resumes + '次续跑）：' + cp.task)
      agentLoop(bot, cfg.owner, '[续跑] 断线或重启后继续未完成任务：' + cp.task + '。上次进度：' + (cp.last || '未知') + '。先感知确认现状，已完成的部分不要重复。')
    }
    setTimeout(() => tryResume(0), 12000)
    // 「单击左键加入」：进服后每 3 秒挥一次手，挥 10 次
    let swings = 0
    const swingTimer = setInterval(() => {
      if (!bot.entity || ++swings > 10) return clearInterval(swingTimer)
      try { bot.swingArm() } catch {}
    }, 3000)
    // 防踢挂机：每 50 秒轻微转头+小跳，只在真空闲时动（afkShouldAct），
    // 任务/寻路/挖矿/睡觉中让路，防抢方向盘和误关 pathfinder 的跳跃
    bot._afk = setInterval(() => {
      if (!afkShouldAct(afkState(bot))) return
      bot.look(bot.entity.yaw + 0.3, 0, false)
      bot.setControlState('jump', true)
      setTimeout(() => { if (!(bot.pathfinder && bot.pathfinder.goal)) bot.setControlState('jump', false) }, 300) // 已开始寻路则跳跃归 pathfinder 管，不误关；否则松手防跳跃键残留按住
    }, 50000)
    // 自主模式：自动吃 / 捡掉落 / 低血逃跑
    let tick = 0
    bot._auto = setInterval(async () => {
      if (!bot.entity) return
      tick++
      try {
        // 防溺水已改 physicsTick 呼吸反射（installBreathReflex），这里不再定时跳跃误关 pathfinder 的跳
        const fireReason = currentFireReason(bot)
        if (fireReason && Date.now() - (bot._fireEscapeAt || 0) > 8000) {
          bot._fireEscapeAt = Date.now()
          if (agentRunning && bot._currentTool && !['flee', 'move_away'].includes(bot._currentTool)) interruptForWorldEvent(bot, 'fire', fireReason + '，先脱离火源/找水灭火再继续原任务')
          else if (!agentRunning) { log('[自主] ' + fireReason + '，逃生灭火'); await runReflexTool(bot, 'flee', () => escapeFire(bot)).catch(() => {}) }
        }
        const attacker = nearestHostile(bot, 4)
        if (attacker && attacker.name === 'creeper' && !agentRunning) await runReflexTool(bot, 'flee', () => tools.flee(bot)).catch(() => {}) // 苦力怕不近战
        else if (attacker && bot.health < 16 && !agentRunning) await runReflexTool(bot, 'attack_nearest', () => tools.attack_nearest(bot)).catch(() => {})
        // unstuck：寻路中位置长时间不变则跳跃脱困
        if (agentRunning && bot.pathfinder?.goal) {
          const pos = bot.entity.position
          if (bot._lastPos && pos.distanceTo(bot._lastPos) < 0.5) { bot._stuckTicks = (bot._stuckTicks||0)+1 } else bot._stuckTicks = 0
          bot._lastPos = pos.clone()
          if (bot._stuckTicks >= 3) { log('[自主] 疑似卡住，跳跃脱困'); bot.setControlState('jump', true); setTimeout(()=>bot.setControlState('jump', false), 600); bot._stuckTicks = 0 }
        }
        // torch_placing：天黑且附近暗自动插火把
        if (!agentRunning && tick % 6 === 0) {
          const light = bot.blockAt(bot.entity.position)?.light ?? 15
          if (light < 7 && bot.inventory.items().some(i=>i.name==='torch')) await runReflexTool(bot, 'place_torch', () => tools.place_torch(bot)).then(r=>{ if (r) log('[自主] '+r) }).catch(()=>{})
        }
        if (bot.food < 14 && !agentRunning) await runReflexTool(bot, 'eat', () => tools.eat(bot)).then(r => { if (r) log('[自主] ' + r) }).catch(() => {})
        const h = nearestHostile(bot, 6)
        if (h && bot.health < 10 && !agentRunning) { log('[自主] 血量低且 ' + h.name + ' 贴近，逃跑'); await runReflexTool(bot, 'flee', () => tools.flee(bot)).catch(() => {}) }
        if (tick % 4 === 0 && !agentRunning) { // 每20秒
          const drop = Object.values(bot.entities).find(e => e && e.name === 'item' && e.position && e.position.distanceTo(bot.entity.position) <= 8)
          if (drop) await runReflexTool(bot, 'collect_items', () => tools.collect_items(bot)).then(r => { if (r) log('[自主] ' + r) }).catch(() => {})
        }
      } catch {}
    }, 5000)
  })

  bot.on('message', (msg) => { const t = msg.toString(); if (t.includes('请求传送') && cfg.owner && t.includes(cfg.owner)) { log('主人请求传送，自动接受'); sayChat(bot, '/tpaccept') } })
  bot.on('chat', (from, text) => {
    if (from === bot.username) return
    if (/发言太快|消息内容过长|发送了过多消息|已在你的纯净列表|总等级已达到|技能等级提升/.test(text)) return
    if (cfg.owner && from === cfg.owner && (text.startsWith('!') || text.toLowerCase().includes(cfg.username.toLowerCase()))) {
      aiCommand(bot, from, text.replace(new RegExp(cfg.username, 'i'), '').trim())
    } else {
      log(C.gray + '<' + from + '> ' + text + C.reset)
      if (text.toLowerCase().includes(cfg.username.toLowerCase())) aiReply(bot, from, text)
    }
  })
  bot.on('whisper', (from, text) => {
    if (from === bot.username) return // 服务器回显自己私聊时不自触发（同 chat 的回声守卫）
    if (cfg.owner && from === cfg.owner) aiCommand(bot, from, text)
    else { log(C.gray + '私聊 <' + from + '> ' + text + C.reset); aiReply(bot, from, text) }
  })
  bot.on('move', () => { // 位置轨迹（节流250ms留2秒），供瞬移判定
    const now = Date.now(), p = bot.entity && bot.entity.position
    if (!p) return
    bot._posTrail = bot._posTrail || []
    if (!bot._posTrail.length || now - bot._posTrail[bot._posTrail.length - 1].at >= 250) {
      bot._posTrail.push({ x: p.x, z: p.z, at: now })
      while (bot._posTrail.length && now - bot._posTrail[0].at > 2000) bot._posTrail.shift()
    }
  })
  bot.on('forcedMove', () => {
    const p = bot.entity && bot.entity.position
    if (p && teleportJump(bot._posTrail || [], p) > 8) {
      bot._posTrail = []
      interruptForWorldEvent(bot, 'teleport', '被传送/强制移动到约 ' + Math.round(p.x) + ',' + Math.round(p.y) + ',' + Math.round(p.z) + '，原目标位置已失效')
    }
  })
  bot.on('health', () => {
    const prev = bot._lastHealth, hp = bot.health
    bot._lastHealth = hp
    if (prev == null || hp <= 0) return // 死亡由 death 事件处理，不重复报
    const drop = prev - hp, now = Date.now()
    if ((drop >= 8 || (hp <= 6 && drop >= 4)) && now - lastHealthInterruptAt > 15000) {
      lastHealthInterruptAt = now
      recordDanger(bot, 0.4, damageCauseLabel(bot._lastDamage && bot._lastDamage.type) || '受到重创')
      interruptForWorldEvent(bot, 'damage', '刚受到重创，血量 ' + Math.round(prev) + '→' + Math.round(hp) + recentDamageText(bot._lastDamage, now) + '，先吃/逃/确认攻击者再继续')
      return
    }
    const emergency = emergencyHealthReason(prev, hp, bot._currentTool || '', toolStartedAt > 0, now, lastHealthInterruptAt)
    if (emergency) {
      lastHealthInterruptAt = now
      interruptForWorldEvent(bot, 'damage', emergency + recentDamageText(bot._lastDamage, now))
      return
    }
    // 受击战斗反射（见 combatReflexVerdict）：任务中被怪打不再硬扛长工具，
    // 作废当前工具、挂待执行反射，下一步生存反射先反击/逃再让模型续任务；
    // 空闲时自主 tick 已有反击/逃跑，不重复挂。
    if (agentRunning && bot.entity) {
      const foes = Object.values(bot.entities).filter(e => e && e.position && HOSTILES.has(e.name) && e.position.distanceTo(bot.entity.position) <= 16)
        .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))
      const near = foes[0]
      const verdict = combatReflexVerdict({ hp, drop, type: bot._lastDamage && now - bot._lastDamage.at < 3000 ? bot._lastDamage.type : null, hostiles: foes.length, nearestDist: near ? near.position.distanceTo(bot.entity.position) : 99, nearestName: near ? near.name : '', currentTool: bot._currentTool || '', now, lastAt: lastCombatReflexAt })
      if (verdict) {
        lastCombatReflexAt = now
        bot._combatReflex = { action: verdict, at: now, name: (bot._lastDamage && bot._lastDamage.by) || (near && near.name) || '' }
        interruptForWorldEvent(bot, 'damage', '被' + (bot._combatReflex.name || '敌对生物') + '攻击，血量 ' + Math.round(prev) + '→' + Math.round(hp) + '，已触发战斗反射先' + (verdict === 'counter' ? '反击' : '逃跑') + '，处理完再继续原任务')
      }
    }
  })
  bot.on('death', () => {
    const p = bot.entity && bot.entity.position
    const where = p ? '约 ' + Math.round(p.x) + ',' + Math.round(p.y) + ',' + Math.round(p.z) : '未知位置'
    log('死亡（' + where + '），自动复活')
    recordDanger(bot, 0.9, damageCauseLabel(bot._lastDamage && bot._lastDamage.type) || '死亡') // 危险格落盘，复活/重启后感知仍警告，防原路再死
    markInventoryStale(bot, '刚死亡，掉落未同步') // 新鲜度门：防旧背包假达标
    interruptForWorldEvent(bot, 'death', '我死了，死亡地点' + where + recentDamageText(bot._lastDamage) + '，掉落物可能在那里；复活后先确认位置和背包，决定回去捡还是继续原任务')
    if (currentTask) saveCheckpoint('死亡于' + where + '，复活后继续')
    startRespawnWatchdog(bot)
  })
  bot.on('spawn', () => { confirmRespawn(bot); if (inventoryStale && invFingerprint(bot) !== inventoryStale.fp) inventoryStale = null; else markInventoryStale(bot, '刚重生/重连，背包待同步') }) // 复活确认+新鲜度门（指纹已变=同步已到，不再标记）
  bot.on('kicked', (r) => {
    const text = kickReasonText(r).replace(/§[0-9a-fk-orx]/gi, '').trim()
    const cd = escalateKickCooldown(lastKickCooldown, classifyKickCooldown(text))
    if (cd) { lastKickCooldown = cd; bot._kickCooldownMs = cd.delayMs; log('被踢（' + cd.label + '）:', text.slice(0, 200) || r, '— 冷却 ' + Math.round(cd.delayMs / 60000) + ' 分钟再重连，防硬撞加重') }
    else log('被踢:', text.slice(0, 200) || r)
  })
  bot.on('error', (e) => log('错误:', e.message))
  bot.on('end', (reason) => {
    clearTimeout(bot._spawnTimer)
    if (endEventStale(bot, currentBot)) return // 旧连接迟到的 end / 重复 end：不杀新任务、不重复排重连
    bot._ended = true
    clearInterval(bot._afk); clearInterval(bot._auto); confirmRespawn(bot) // 断线作废复活计时器，防旧连接乱发
    if (agentRunning && currentTask) { // 长任务被断线打断：检查点已落盘，作废旧循环，重连后自动续跑
      saveCheckpoint('断线中断，等待重连后继续')
      taskToken++; bot._toolGen = ++toolGen; agentRunning = false; queueGen++; queueRunning = false; toolStartedAt = 0; setStatus('')
      try { bot.pathfinder.setGoal(null); bot.clearControlStates() } catch {}
      log('[自主] 断线打断任务，已存检查点，重连后自动继续：' + currentTask)
    }
    const delay = Math.max(reconnectDelay, bot._kickCooldownMs || 0) // 被踢分类冷却优先于普通退避
    log('断开(' + reason + ')，' + (delay >= 60000 ? Math.round(delay / 60000) + ' 分钟' : delay / 1000 + 's') + ' 后重连')
    setTimeout(start, delay)
    reconnectDelay = Math.min(reconnectDelay * 2, 120000) // 退避上限2分钟
  })
}
start()

// ---- Termux 终端指挥：直接在终端打字 ----
const readline = require('readline')
rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: '指挥> ' })
drawStatus() // 状态栏即输入行：空闲显示提示符，忙时转圈+提示符，已输入内容保留
rl.on('line', (line) => {
  const text = line.trim()
  if (text && currentBot?.entity) {
    if (text.startsWith('say ')) { log(C.blue + '[回复] ' + text.slice(4) + C.reset); sayChat(currentBot, text.slice(4)) }
    else if (text.startsWith('/')) { log(C.gray + '[命令] ' + text + C.reset); currentBot.chat(text) }
    else aiCommand(currentBot, cfg.owner, text)
  } else if (text) log('假人还没进服，稍等')
  drawStatus()
})
