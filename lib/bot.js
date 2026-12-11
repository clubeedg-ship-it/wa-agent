import { handleMessage } from './agent.js'
import * as store from './store.js'
import * as waha from './waha.js'
import { guard, positiveInt } from './controls.js'
import { runTool } from './tools.js'

const DEBOUNCE_MS = positiveInt(process.env.DEBOUNCE_MS, 800)
const MAX_WAIT_MS = positiveInt(process.env.MAX_WAIT_MS, 3000)
const IGNORE_OLDER_MS = Number(process.env.IGNORE_OLDER_SECONDS || 120) * 1000
const HUMAN_COOLDOWN_MS = Number(process.env.HUMAN_COOLDOWN_MINUTES || 360) * 60 * 1000
const MAX_CONCURRENT = positiveInt(process.env.MAX_CONCURRENT, 6)
const MAX_QUEUE = positiveInt(process.env.MAX_QUEUE, 50)
const TYPING_MIN_MS = 0
const TYPING_MAX_MS = 500
const busy = new Set()
const epochs = new Map()
const MAX_TEXT = 2000

const humanUntil = new Map()
const pending = new Map()
const sentIds = new Set()
const seen = new Set()
const waiting = []
let active = 0

// Browser transport waits before navigating to another conversation.
export async function waitForIdle() {
  while (active || waiting.length || busy.size || pending.size) await sleep(100)
}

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
    else if (waiting.length < MAX_QUEUE) waiting.push(run)
    else reject(new Error('queue_full'))
  })
}

function isDirect(chatId) {
  return typeof chatId === 'string' && /^\d{5,30}@(c\.us|s\.whatsapp\.net|lid)$/.test(chatId)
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
    if (pending.size >= MAX_QUEUE) return
    state = { texts: [], firstAt: now, timer: null, messageId: null }
    pending.set(chatId, state)
  }
  if (state.texts.length >= 10 || state.texts.join('\n').length + text.length > 4000) return
  state.texts.push(text)
  if (messageId) state.messageId = messageId
  clearTimeout(state.timer)
  const elapsed = now - state.firstAt
  const wait = Math.max(0, Math.min(DEBOUNCE_MS, MAX_WAIT_MS - elapsed))
  state.timer = setTimeout(() => flush(chatId), wait)
}

async function sendReply(chatId, text, epoch) {
  if (!store.getAutomation(chatId).introduced) {
    text = 'Sou o assistente virtual. Suas mensagens podem ser processadas por um serviço externo de IA. Escreva humano para atendimento ou parar para pausar.\n\n' + text
  }
  const delay = Math.min(TYPING_MAX_MS, Math.max(TYPING_MIN_MS, text.length * 25))
  await sleep(delay)
  if ((epochs.get(chatId) || 0) !== epoch || store.getAutomation(chatId).stopped) return null
  if (Date.now() < (humanUntil.get(chatId) || 0)) return null
  const sent = await waha.sendText(chatId, text)
  const id = waha.idOf(sent)
  remember(sentIds, id, 5000)
  remember(seen, id, 5000)
  store.recordOutgoing(chatId, text)
  store.setAutomation(chatId, { introduced: true })
  return sent
}

async function flush(chatId) {
  if (busy.has(chatId)) return
  const state = pending.get(chatId)
  pending.delete(chatId)
  if (!state) return
  if (Date.now() < (humanUntil.get(chatId) || 0)) return
  const text = state.texts.join('\n').trim()
  if (!text) return
  busy.add(chatId)
  const epoch = epochs.get(chatId) || 0
  await waha.sendSeen(chatId, state.messageId ? [state.messageId] : []).catch(() => {})
  await waha.startTyping(chatId).catch(() => {})
  try {
    const reply = await withLimit(() => {
      if ((epochs.get(chatId) || 0) !== epoch) return null
      return handleMessage(chatId, text)
    })
    if (!reply || (epochs.get(chatId) || 0) !== epoch || store.getAutomation(chatId).stopped) return
    if (Date.now() < (humanUntil.get(chatId) || 0)) return
    await sendReply(chatId, reply, epoch)
  } catch (err) {
    store.increment('errors')
    store.logEvent('reply.error', 'error', String(err?.message || err))
    try {
      if ((epochs.get(chatId) || 0) !== epoch) return
      const message = err.message === 'daily_budget_exceeded'
        ? 'Atingimos o limite de respostas automáticas por hoje. Escreva humano para pedir atendimento.'
        : 'Tive um problema técnico. Tente novamente em instantes ou escreva humano para pedir atendimento.'
      await waha.sendText(chatId, message)
      store.recordOutgoing(chatId, message)
    } catch {}
  } finally {
    busy.delete(chatId)
    await waha.stopTyping(chatId).catch(() => {})
    if (pending.has(chatId)) pending.get(chatId).timer = setTimeout(() => flush(chatId), DEBOUNCE_MS)
    else epochs.delete(chatId)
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
    epochs.set(chatId, (epochs.get(chatId) || 0) + 1)
    if (payload.body) store.recordOwner(chatId, payload.body)
    store.logEvent('human.takeover', 'warn', `Resposta manual em ${chatId}`)
    return
  }

  const ts = timestampMs(payload.timestamp)
  if (ts && Date.now() - ts > IGNORE_OLDER_MS) return

  const text = String(payload.body || '').trim()
  const qualification = store.getAutomation(chatId).qualification
  const answering = Boolean(qualification && !qualification.complete)
  const accepted = guard.accept(chatId, text || '[media]', Date.now(), { allowDuplicate: answering })
  const command = text.toLowerCase().replace(/^\//, '')
  if (['parar', 'sair', 'stop', 'humano', 'human', 'resetar', 'retomar'].includes(command)) {
    const state = pending.get(chatId)
    if (state) clearTimeout(state.timer)
    pending.delete(chatId)
    if (busy.has(chatId)) epochs.set(chatId, (epochs.get(chatId) || 0) + 1)
    const human = ['humano', 'human'].includes(command)
    const stopped = human || ['parar', 'sair', 'stop'].includes(command)
    store.setAutomation(chatId, { stopped, ...(command === 'resetar' ? { qualification: null } : {}) })
    if (!stopped) humanUntil.delete(chatId)
    if (!accepted) return
    if (human) await runTool('request_human', { question: 'Atendimento humano solicitado.' }, { jid: chatId })
    await waha.sendText(chatId, human ? 'Pedido registrado. A equipe poderá responder por aqui; não tenho um prazo confirmado. Para voltar ao assistente, escreva retomar.' : stopped ? 'Assistente pausado. Para voltar, escreva retomar.' : 'Assistente retomado. Como posso ajudar?')
    return
  }
  if (!accepted) return
  if (store.getAutomation(chatId).stopped || Date.now() < (humanUntil.get(chatId) || 0)) return
  if (text.length > MAX_TEXT) {
    await waha.sendText(chatId, 'Sua mensagem é longa. Pode dividir em trechos de até 2.000 caracteres?')
    return
  }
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
