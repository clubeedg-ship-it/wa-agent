import path from 'node:path'

let context, page, timer, sink
let sending = false
let uncertain = false
let current = null
const seen = new Set()
const target = process.env.LOCAL_CHAT ?? '*'
const opened = new Set()
let inboxInitialized = false
let unreadBefore = new Map()

export function readUnread() {
  const sidebar = document.querySelector('#pane-side')
  if (!sidebar) return null
  const result = []
  for (const badge of sidebar.querySelectorAll('[aria-label]')) {
    const label = badge.getAttribute('aria-label') || ''
    if (!/unread message|mensage[mn]s? não lida/i.test(label)) continue
    const row = badge.closest('[role="row"], [role="listitem"]')
    const name = row?.querySelector('span[title]')?.getAttribute('title')
    if (!name || result.some(item => item.name === name)) continue
    const count = Number(label.match(/\d+/)?.[0] || 1)
    result.push({ name, count, signature: row.textContent })
  }
  return result
}

function remember(id) {
  seen.add(id)
  if (seen.size > 5000) seen.delete(seen.values().next().value)
}

// Read the visible conversation only. No WhatsApp internal APIs are injected.
export function readConversation() {
  const main = document.querySelector('#main')
  if (!main) return null
  const title = main.querySelector('header span[title]')?.getAttribute('title')
  const messages = []
  for (const node of main.querySelectorAll('[data-id]')) {
    const id = node.getAttribute('data-id')
    const match = /^(true|false)_([^_]+)_/.exec(id || '')
    if (!match) continue
    const text = node.querySelector('[data-pre-plain-text] .selectable-text')?.textContent?.trim()
    if (!text) continue
    messages.push({ id, chatId: match[2], fromMe: match[1] === 'true', body: text })
  }
  // Fail closed on groups and unknown identifiers.
  const chatId = messages.at(-1)?.chatId
  if (!chatId || !/^\d{5,30}@(c\.us|s\.whatsapp\.net|lid)$/.test(chatId)) return null
  if (messages.some(message => message.chatId !== chatId)) return null
  return { title, chatId, messages }
}

async function pollConversation(unreadCount = 0) {
  if (sending || uncertain || page.isClosed()) return
  const conversation = await page.evaluate(readConversation)
  if (!conversation || target !== '*' && conversation.title !== target) {
    current = null
    return
  }
  current = conversation
  if (!opened.has(conversation.chatId)) {
    const fresh = new Set(conversation.messages.filter(item => !item.fromMe).slice(-unreadCount).map(item => item.id))
    for (const message of conversation.messages) {
      if (!unreadCount || !fresh.has(message.id)) remember(message.id)
    }
    opened.add(conversation.chatId)
    console.log(`Tracking contact ${conversation.chatId}; history isolated by contact ID.`)
  }
  for (const message of conversation.messages) {
    if (seen.has(message.id)) continue
    remember(message.id)
    await sink({ event: 'message.any', session: 'default', payload: {
      ...message,
      from: message.chatId,
      to: message.chatId,
      timestamp: Date.now() / 1000,
      source: 'app',
    } })
  }
}

async function poll() {
  if (target !== '*') return pollConversation()
  const rows = await page.evaluate(readUnread)
  if (!rows) return
  if (!inboxInitialized) {
    unreadBefore = new Map(rows.map(row => [row.name, row.signature]))
    inboxInitialized = true
    await pollConversation()
    console.log('Watching for new direct messages. Existing unread backlog was skipped.')
    return
  }
  const queued = rows.filter(row => row.signature !== unreadBefore.get(row.name))
  unreadBefore = new Map(rows.map(row => [row.name, row.signature]))
  await pollConversation()
  for (const row of queued.slice(0, 25)) {
    if (uncertain) return
    const link = page.locator('#pane-side').getByTitle(row.name, { exact: true })
    // Duplicate display names must not choose an arbitrary contact.
    if (await link.count() !== 1) continue
    await link.click()
    await page.waitForFunction(name => document.querySelector('#main header span[title]')?.getAttribute('title') === name, row.name, { timeout: 5000 })
    await pollConversation(row.count)
  }
}

export async function startBrowser(onEvent) {
  const { chromium } = await import('playwright')
  sink = onEvent
  const response = await fetch(`${process.env.LLM_BASE_URL}/models`, {
    headers: { authorization: `Bearer ${process.env.LLM_API_KEY}` },
    signal: AbortSignal.timeout(5000),
  }).catch(() => null)
  if (!response?.ok) throw new Error('Local model server unavailable. Start Ollama with: ollama serve')
  context = await chromium.launchPersistentContext(path.resolve(process.env.BROWSER_PROFILE || './browser-profile'), {
    headless: false,
    viewport: null,
    args: ['--start-maximized'],
  })
  page = context.pages()[0] || await context.newPage()
  await page.goto(process.env.LOCAL_WEB_URL || 'https://web.whatsapp.com/')
  console.log(`Local model: ${process.env.LLM_MODEL}`)
  console.log(target
    ? target === '*' ? 'Watching incoming direct chats. Each contact has its own history. Ctrl+C stops the agent.' : `Open the direct conversation named "${target}". Only that chat receives automatic replies. Ctrl+C stops the agent.`
    : 'Observe-only mode. Set LOCAL_CHAT in .env.local to the exact chat name and restart to enable replies.')
  if (target) {
    const tick = async () => {
      try { await poll() } catch (err) { console.error('Browser read failed:', err.message) }
      if (!page.isClosed()) timer = setTimeout(tick, 1000)
    }
    timer = setTimeout(tick, 1000)
  }
  context.on('close', () => { clearTimeout(timer); process.emit('SIGTERM') })
}

export async function sendText(chatId, text) {
  if (!target || uncertain || sending) throw new Error('Browser sending is not available')
  sending = true
  let submitted = false
  try {
    const before = await page.evaluate(readConversation)
    if (!before || before.chatId !== chatId || target !== '*' && before.title !== target) {
      throw new Error('Target chat is no longer open; reply cancelled')
    }
    if (before.messages.some(message => message.fromMe && !seen.has(message.id))) {
      throw new Error('Manual reply detected; automatic reply cancelled')
    }
    const input = page.locator('#main footer [contenteditable="true"][role="textbox"]')
    if (await input.count() !== 1) throw new Error('Message composer not found')
    if ((await input.innerText()).trim()) throw new Error('Manual draft detected; reply cancelled')
    const previousIds = new Set(before.messages.map(message => message.id))
    await input.fill(text)
    const check = await page.evaluate(readConversation)
    if (check?.chatId !== chatId || target !== '*' && check?.title !== target) throw new Error('Chat changed; reply cancelled')
    await input.press('Enter')
    submitted = true
    for (let attempt = 0; attempt < 30; attempt++) {
      const after = await page.evaluate(readConversation)
      const message = after?.messages.find(item => item.fromMe && !previousIds.has(item.id) && item.body === text)
      if (message) {
        remember(message.id)
        return { id: message.id }
      }
      await new Promise(resolve => setTimeout(resolve, 200))
    }
    throw new Error('Send could not be confirmed; automation stopped to prevent duplicates. Check WhatsApp before restarting.')
  } catch (err) {
    if (submitted) uncertain = true
    throw err
  } finally {
    sending = false
  }
}

export async function closeBrowser() {
  clearTimeout(timer)
  await context?.close()
}

export async function getSession() {
  return { name: 'default', status: current && !uncertain ? 'WORKING' : 'WAITING_FOR_CHAT' }
}

export async function noop() {}
