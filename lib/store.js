import fs from 'node:fs'
import path from 'node:path'

const DATA_DIR = process.env.DATA_DIR || './data'
const CHATS_FILE = path.join(DATA_DIR, 'chats.json')
const STATS_FILE = path.join(DATA_DIR, 'stats.json')
const EVENTS_FILE = path.join(DATA_DIR, 'events.jsonl')
const LEADS_FILE = path.join(DATA_DIR, 'leads.jsonl')
const MAX_EVENT_BYTES = 2 * 1024 * 1024

fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 })
fs.chmodSync(DATA_DIR, 0o700)
for (const file of [CHATS_FILE, STATS_FILE, EVENTS_FILE, LEADS_FILE]) {
  if (fs.existsSync(file)) fs.chmodSync(file, 0o600)
}

function loadJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

let chats = loadJson(CHATS_FILE, {})
if (!chats || typeof chats !== 'object' || Array.isArray(chats)) chats = {}

let stats = loadJson(STATS_FILE, {})
if (!stats || typeof stats !== 'object' || Array.isArray(stats)) stats = {}
stats.startedAt = stats.startedAt || new Date().toISOString()
for (const key of ['received', 'sent', 'errors', 'linksSent', 'humanRequests']) {
  if (!Number.isFinite(stats[key])) stats[key] = 0
}
if (!stats.session || typeof stats.session !== 'object') {
  stats.session = { status: 'UNKNOWN', at: 0, name: '', id: '' }
}

let saveTimer = null

function saveSoon() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(saveNow, 300)
}

function saveNow() {
  clearTimeout(saveTimer)
  saveTimer = null
  const writes = [
    [CHATS_FILE, chats],
    [STATS_FILE, stats],
  ]
  for (const [file, data] of writes) {
    try {
      const tmp = `${file}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 })
      fs.renameSync(tmp, file)
    } catch (err) { console.error('Persistence failed:', err.code) }
  }
}

export function flush() {
  saveNow()
}

function ensureChat(chatId) {
  let chat = chats[chatId]
  if (!chat || typeof chat !== 'object') {
    if (Object.keys(chats).length >= 10000) throw new Error('conversation_capacity_reached')
    chat = chats[chatId] = {
      chatId,
      name: '',
      msgs: [],
      lastAt: 0,
      lastText: '',
      profile: '',
      summary: '',
    }
  }
  if (!Array.isArray(chat.msgs)) chat.msgs = []
  return chat
}

function pushMessage(chatId, role, text) {
  const clean = String(text || '').trim().slice(0, 2000)
  if (!clean) return
  const chat = ensureChat(chatId)
  chat.msgs.push({ role, text: clean, ts: Date.now() })
  chat.msgs = chat.msgs.slice(-50)
  chat.lastAt = Date.now()
  chat.lastText = clean.slice(0, 160)
  saveSoon()
}

export function recordIncoming(chatId, text, name) {
  const chat = ensureChat(chatId)
  if (name && !chat.name) {
    chat.name = String(name).trim().slice(0, 80)
    saveSoon()
  }
  pushMessage(chatId, 'user', text)
  stats.received++
  saveSoon()
}

export function recordOutgoing(chatId, text) {
  pushMessage(chatId, 'assistant', text)
  stats.sent++
  saveSoon()
}

export function recordOwner(chatId, text) {
  pushMessage(chatId, 'owner', text)
}

export function setProfile(chatId, profile, summary) {
  if (!profile) return
  const chat = ensureChat(chatId)
  chat.profile = String(profile).slice(0, 40)
  if (summary) chat.summary = String(summary).slice(0, 600)
  saveSoon()
}

export function setName(chatId, name) {
  if (!name) return
  const chat = ensureChat(chatId)
  if (chat.name) return
  chat.name = String(name).trim().slice(0, 80)
  saveSoon()
}

export function getHistory(chatId) {
  return ensureChat(chatId)
    .msgs.filter((item) => item.role === 'user' || item.role === 'assistant')
    .slice(-16)
    .map((item) => ({ role: item.role, content: item.text }))
}

export function getAutomation(chatId) {
  return structuredClone(ensureChat(chatId).automation || {})
}

export function setAutomation(chatId, patch) {
  const chat = ensureChat(chatId)
  chat.automation = { ...(chat.automation || {}), ...patch }
  saveSoon()
}

export function getConversations() {
  return Object.values(chats)
    .filter((chat) => chat.lastAt > 0)
    .map((chat) => ({
      chatId: chat.chatId,
      name: chat.name || '',
      profile: chat.profile || '',
      summary: chat.summary || '',
      lastAt: chat.lastAt,
      lastText: chat.lastText || '',
    }))
    .sort((a, b) => b.lastAt - a.lastAt)
}

export function getChat(chatId) {
  if (!chatId || typeof chatId !== 'string' || chatId.length > 200) return null
  const chat = chats[chatId]
  if (!chat) return null
  return {
    chatId: chat.chatId,
    name: chat.name || '',
    profile: chat.profile || '',
    summary: chat.summary || '',
    lastAt: chat.lastAt || 0,
    lastText: chat.lastText || '',
    msgs: Array.isArray(chat.msgs) ? chat.msgs.slice(-60) : [],
  }
}

export function getFunnel() {
  const counts = {
    quer_ser_expert: 0,
    esta_comecando: 0,
    ja_vende_bem: 0,
    nao_qualificado: 0,
    sem_perfil: 0,
  }
  for (const chat of Object.values(chats)) {
    if (chat.profile && Object.hasOwn(counts, chat.profile)) counts[chat.profile]++
    else counts.sem_perfil++
  }
  return counts
}

export function getStats() {
  return { ...stats, session: { ...stats.session } }
}

export function increment(key, by = 1) {
  if (!key) return
  stats[key] = (Number(stats[key]) || 0) + Math.max(1, Number(by) || 1)
  saveSoon()
}

export function setSession(status, me) {
  const nextStatus = String(status || 'UNKNOWN')
  const nextName = me?.pushName || stats.session.name || ''
  const nextId = me?.id || stats.session.id || ''
  if (stats.session.status === nextStatus && stats.session.name === nextName && stats.session.id === nextId) {
    return
  }
  stats.session = { status: nextStatus, at: Date.now(), name: nextName, id: nextId }
  saveSoon()
}

export function getSession() {
  return { ...stats.session }
}

export function saveLead(lead) {
  const entry = { ts: new Date().toISOString(), ...lead }
  if (entry.jid) {
    if (entry.profile) setProfile(entry.jid, entry.profile, entry.summary)
    if (entry.name) setName(entry.jid, entry.name)
  }
  if (lead?.type === 'booking_link') stats.linksSent++
  if (lead?.type === 'question') stats.humanRequests++
  saveSoon()
  try {
    if (fs.existsSync(LEADS_FILE) && fs.statSync(LEADS_FILE).size > MAX_EVENT_BYTES) fs.renameSync(LEADS_FILE, `${LEADS_FILE}.old`)
    fs.appendFileSync(LEADS_FILE, `${JSON.stringify(entry)}\n`, { mode: 0o600 })
  } catch (err) { console.error('Lead persistence failed:', err.code) }
}

function readTail(file, limit) {
  try {
    const content = fs.readFileSync(file, 'utf8').trim()
    if (!content) return []
    return content
      .split('\n')
      .slice(-limit)
      .map((line) => {
        try {
          return JSON.parse(line)
        } catch {
          return null
        }
      })
      .filter(Boolean)
      .sort((a, b) => {
        const left = Date.parse(a.ts) || 0
        const right = Date.parse(b.ts) || 0
        return right - left
      })
  } catch {
    return []
  }
}

export function getLeads(limit = 100) {
  return readTail(LEADS_FILE, Math.min(500, Math.max(1, limit)))
}

export function logEvent(type, level, message, meta) {
  const entry = {
    ts: new Date().toISOString(),
    type: String(type || 'event'),
    level: ['info', 'warn', 'error'].includes(level) ? level : 'info',
    message: String(message || '').slice(0, 300),
  }
  if (meta) entry.meta = meta
  try {
    try {
      if (fs.statSync(EVENTS_FILE).size > MAX_EVENT_BYTES) {
        fs.renameSync(EVENTS_FILE, `${EVENTS_FILE}.old`)
      }
    } catch {}
    fs.appendFileSync(EVENTS_FILE, `${JSON.stringify(entry)}\n`, { mode: 0o600 })
  } catch {}
}

export function getEvents(limit = 100) {
  return readTail(EVENTS_FILE, Math.min(500, Math.max(1, limit)))
}
