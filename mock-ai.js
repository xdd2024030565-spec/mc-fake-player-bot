// Scripted OpenAI-compatible mock AI for simulating the normal owner->AI->tools flow.
// Not a real LLM: replies follow a fixed plan, adapting only to "not found" results.
const http = require('http')
let step = 0
let explored = false
function reply (text) {
  return { id: 'mock', object: 'chat.completion', model: 'mock', choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }
}
function nextReply (messages) {
  const last = messages.filter(m => m.role === 'user').pop()
  const lastText = last ? String(last.content || '') : ''
  console.log('[mock-ai] step', step, 'last user tail:', lastText.slice(-160).replace(/\n/g, ' '))
  const logMatch = lastText.match(/([a-z]+_log)x\d+/)
  const logType = logMatch ? logMatch[1] : 'oak_log'
  if (/没找到|not found|附近没有/i.test(lastText) && !explored) {
    explored = true
    return '附近没原木，先绕一圈找找。\n!explore("' + logType + '")'
  }
  const plan = [
    '好，我先看看现在在哪、背包里有什么。\n!status()',
    '先找树。\n!explore("oak_log")',
    '去砍3个原木。\n!mine("' + logType + '", 3)',
    '原木到手，合成木板。\n!craft("' + logType.replace('_log','_planks') + '", 2)',
    '把掉落物捡干净。\n!collect_items()',
    'Done: chopped the logs, crafted planks, collected the drops.'
  ]
  const text = plan[Math.min(step, plan.length - 1)]
  step++
  return text
}
const server = http.createServer((req, res) => {
  let body = ''
  req.on('data', c => { body += c })
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json')
    if (req.url.endsWith('/models')) {
      res.end(JSON.stringify({ object: 'list', data: [{ id: 'mock', object: 'model' }] }))
      return
    }
    if (req.url.endsWith('/chat/completions')) {
      let messages = []
      try { messages = JSON.parse(body).messages || [] } catch (e) {}
      res.end(JSON.stringify(reply(nextReply(messages))))
      return
    }
    res.statusCode = 404
    res.end('{}')
  })
})
server.listen(18080, '127.0.0.1', () => console.log('[mock-ai] listening 18080'))
