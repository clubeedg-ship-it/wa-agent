import { handleMessage } from './agent.js'
import * as store from './store.js'
import * as waha from './waha.js'

const DEBOUNCE_MS = Number(process.env.DEBOUNCE_MS || 2500)
const MAX_WAIT_MS = Number(process.env.MAX_WAIT_MS || 12000)
const IGNORE_OLDER_MS = Number(process.env.IGNORE_OLDER_SECONDS || 120) * 1000
const HUMAN_COOLDOWN_MS = Number(process.env.HUMAN_COOLDOWN_MINUTES || 360) * 60 * 1000
const MAX_CONCURRENT = Number(process.env.MAX_CONCURRENT || 6)
const TYPING_MIN_MS = Number(process.env.TYPING_MIN_MS || 1200)
const TYPING_MAX_MS = Number(process.env.TYPING_MAX_MS || 7000)

const humanUntil = new Map()
const pending = new Map()
const sentIds = new Set()
const seen = new Set()
const waiting = []
let active = 0

function remember(set, id, max) {
  if (!id) return
  set.add(id)
  if (set.size > max) set.delete(set.values().next().value)
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function withLimit(fn) {
  return new Promise((resolve, reject) => {
    const run = async () => {
      active++
      try {
        resolve(await fn())
      } catch (err) {
        reject(err)
      } finally {
        active--
        const next = waiting.shift()
        if (next) next()
      }
    }
    if (active < MAX_CONCURRENT) run()
    else waiting.push(run)
  })
}

function isDirect(chatId) {
  if (!chatId) return false
  return !/@g\.us$|@newsletter$|@broadcast$|status@broadcast$/.test(chatId)
}

function timestampMs(value) {
  const ts = Number(value)
  if (!Number.isFinite(ts) || ts <= 0) return 0
  return ts > 1e12 ? ts : ts * 1000
}

function senderName(payload) {
  return payload?._data?.notifyName || payload?._data?.pushName || ''
}

function enqueue(chatId, text, messageId) {
  const now = Date.now()
  let state = pending.get(chatId)
  if (!state) {
    state = { texts: [], firstAt: now, timer: null, messageId: null }
    pending.set(chatId, state)
  }
  state.texts.push(text)
  if (messageId) state.messageId = messageId
  clearTimeout(state.timer)
  const elapsed = now - state.firstAt
  const wait = Math.max(0, Math.min(DEBOUNCE_MS, MAX_WAIT_MS - elapsed))
  state.timer = setTimeout(() => flush(chatId), wait)
}

async function sendReply(chatId, text) {
  const delay = Math.min(TYPING_MAX_MS, Math.max(TYPING_MIN_MS, text.length * 25))
  await sleep(delay)
  if (Date.now() < (humanUntil.get(chatId) || 0)) return null
  const sent = await waha.sendText(chatId, text)
  const id = waha.idOf(sent)
  remember(sentIds, id, 5000)
  remember(seen, id, 5000)
  store.recordOutgoing(chatId, text)
  return sent
}

async function flush(chatId) {
  const state = pending.get(chatId)
  pending.delete(chatId)
  if (!state) return
  if (Date.now() < (humanUntil.get(chatId) || 0)) return
  const text = state.texts.join('\n').trim()
  if (!text) return
  await waha.sendSeen(chatId, state.messageId ? [state.messageId] : []).catch(() => {})
  await waha.startTyping(chatId).catch(() => {})
  try {
    const reply = await withLimit(() => handleMessage(chatId, text))
    if (Date.now() < (humanUntil.get(chatId) || 0)) return
    await sendReply(chatId, reply)
  } catch (err) {
    store.increment('errors')
    store.logEvent('reply.error', 'error', String(err?.message || err))
    try {
      await waha.sendText(chatId, 'Tive um problema técnico agora. Pode repetir em instantes?')
      store.recordOutgoing(chatId, 'Tive um problema técnico agora. Pode repetir em instantes?')
    } catch {}
  } finally {
    await waha.stopTyping(chatId).catch(() => {})
  }
}

async function onMessage(payload) {
  const chatId = payload.fromMe ? payload.to : payload.from
  if (!isDirect(chatId)) return

  const messageId = waha.idOf(payload)
  if (messageId) {
    if (seen.has(messageId)) return
    remember(seen, messageId, 5000)
  }

  if (payload.fromMe) {
    if (payload.source === 'api' || (messageId && sentIds.has(messageId))) return
    const state = pending.get(chatId)
    if (state) {
      clearTimeout(state.timer)
      pending.delete(chatId)
    }
    humanUntil.set(chatId, Date.now() + HUMAN_COOLDOWN_MS)
    if (payload.body) store.recordOwner(chatId, payload.body)
    store.logEvent('human.takeover', 'warn', `Resposta manual em ${chatId}`)
    return
  }

  const ts = timestampMs(payload.timestamp)
  if (ts && Date.now() - ts > IGNORE_OLDER_MS) return

  const text = String(payload.body || '').trim()
  if (!text) {
    if (payload.hasMedia || payload.mediaUrl) {
      store.logEvent('message.media', 'info', `Mídia recebida de ${chatId}`)
      if (Date.now() >= (humanUntil.get(chatId) || 0)) {
        try {
          await waha.sendText(chatId, 'Por aqui respondo melhor por texto. Pode escrever sua pergunta?')
          store.recordOutgoing(chatId, 'Por aqui respondo melhor por texto. Pode escrever sua pergunta?')
        } catch (err) {
          store.increment('errors')
          store.logEvent('send.error', 'error', String(err?.message || err))
        }
      }
    }
    return
  }

  store.recordIncoming(chatId, text, senderName(payload))
  enqueue(chatId, text, messageId)
}

export async function handleEvent(event) {
  try {
    const expected = waha.sessionName()
    if (event?.session && expected && event.session !== expected) return
    const type = event?.event
    if (type === 'session.status') {
      const payload = event.payload || {}
      const status = payload.status || 'UNKNOWN'
      const before = store.getSession()
      store.setSession(status, payload.me)
      if (before.status !== status) store.logEvent('session.status', 'info', `Sessão: ${status}`)
      return
    }
    if ((type === 'message.any' || type === 'message') && event.payload) {
      await onMessage(event.payload)
    }
  } catch (err) {
    store.increment('errors')
    store.logEvent('event.error', 'error', String(err?.message || err))
  }
}

export async function refreshSession() {
  try {
    const session = await waha.getSession()
    if (session) store.setSession(session.status, session.me)
    return session
  } catch (err) {
    store.logEvent('waha.error', 'warn', String(err?.message || err))
    return null
  }
}
