const BASE_URL = (process.env.WAHA_BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '')
const SESSION = process.env.WAHA_SESSION || 'default'
const API_KEY = process.env.WAHA_API_KEY || ''
const TIMEOUT_MS = Number(process.env.WAHA_TIMEOUT_MS || 15000)
const local = process.env.WA_AGENT_TRANSPORT === 'browser'

export function baseUrl() {
  return BASE_URL
}

export function sessionName() {
  return SESSION
}

export async function getQr() {
  const response = await fetch(`${BASE_URL}/api/${encodeURIComponent(SESSION)}/auth/qr`, {
    headers: { accept: 'image/png', 'x-api-key': API_KEY },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`QR unavailable (${response.status}); check session status`)
  const type = response.headers.get('content-type') || ''
  if (!type.startsWith('image/png')) throw new Error('WAHA returned an unexpected QR format')
  return `data:image/png;base64,${Buffer.from(await response.arrayBuffer()).toString('base64')}`
}

async function request(pathname, { method = 'GET', body, timeout = TIMEOUT_MS } = {}) {
  const headers = { accept: 'application/json' }
  if (API_KEY) headers['x-api-key'] = API_KEY
  if (body !== undefined) headers['content-type'] = 'application/json'
  const response = await fetch(`${BASE_URL}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  })
  const text = await response.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {}
  if (!response.ok) {
    throw new Error(`WAHA ${response.status} ${pathname}: ${String(text).slice(0, 200)}`)
  }
  return data
}

export function idOf(message) {
  if (!message) return null
  if (typeof message.id === 'string') return message.id
  if (message.id?._serialized) return message.id._serialized
  if (message.key?.id) return message.key.id
  return null
}

export async function sendText(chatId, text) {
  if (local) return (await import('./browser.js')).sendText(chatId, text)
  return request('/api/sendText', {
    method: 'POST',
    body: { session: SESSION, chatId, text, linkPreview: true },
  })
}

export async function sendSeen(chatId, messageIds) {
  if (local) return
  const body = { session: SESSION, chatId }
  const ids = (messageIds || []).filter(Boolean)
  if (ids.length) body.messageIds = ids
  return request('/api/sendSeen', { method: 'POST', body })
}

export async function startTyping(chatId) {
  if (local) return
  return request('/api/startTyping', {
    method: 'POST',
    body: { session: SESSION, chatId },
  })
}

export async function stopTyping(chatId) {
  if (local) return
  return request('/api/stopTyping', {
    method: 'POST',
    body: { session: SESSION, chatId },
  })
}

export async function getSession() {
  if (local) return (await import('./browser.js')).getSession()
  const sessions = await request('/api/sessions', { timeout: 4000 })
  if (!Array.isArray(sessions)) return null
  return sessions.find((item) => item?.name === SESSION) || null
}
