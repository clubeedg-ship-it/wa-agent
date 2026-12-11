import 'dotenv/config'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pino from 'pino'
import { handleEvent, refreshSession } from './lib/bot.js'
import * as store from './lib/store.js'
import * as waha from './lib/waha.js'

const logger = pino({ level: process.env.LOG_LEVEL || 'warn' })
const HOST = process.env.HOST || '0.0.0.0'
const PORT = Number(process.env.PORT || 8080)
const WEBHOOK_TOKEN = process.env.WAHA_WEBHOOK_TOKEN || ''
const HMAC_KEY = process.env.WAHA_WEBHOOK_HMAC_KEY || ''
const ALLOW_UNSIGNED = String(process.env.ALLOW_UNSIGNED_WEBHOOKS || '').toLowerCase() === 'true'
const DASHBOARD_USER = process.env.DASHBOARD_USER || process.env.DASHBOARD_USERNAME || 'admin'
const DASHBOARD_PASSWORD = process.env.DASHBOARD_PASSWORD || ''
const PUBLIC_DIR = fileURLToPath(new URL('./public/', import.meta.url))
const MAX_BODY_BYTES = 1024 * 1024

const STATIC_FILES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']],
  ['/connect.html', ['connect.html', 'text/html; charset=utf-8']],
  ['/connect.js', ['connect.js', 'text/javascript; charset=utf-8']],
])

let wahaCache = { at: 0, session: null, error: null }

function securityHeaders() {
  return {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'x-frame-options': 'DENY',
  }
}

function sendJson(res, status, data, extra = {}) {
  const body = JSON.stringify(data)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...securityHeaders(),
    ...extra,
  })
  res.end(body)
}

function sendText(res, status, text, extra = {}) {
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    ...securityHeaders(),
    ...extra,
  })
  res.end(text)
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a))
  const right = Buffer.from(String(b))
  return left.length === right.length && crypto.timingSafeEqual(left, right)
}

function authorized(req) {
  if (!DASHBOARD_PASSWORD) return false
  const header = String(req.headers.authorization || '')
  if (!header.startsWith('Basic ')) return false
  let decoded = ''
  try {
    decoded = Buffer.from(header.slice(6), 'base64').toString('utf8')
  } catch {
    return false
  }
  const index = decoded.indexOf(':')
  if (index < 0) return false
  const user = decoded.slice(0, index)
  const password = decoded.slice(index + 1)
  return safeEqual(user, DASHBOARD_USER) && safeEqual(password, DASHBOARD_PASSWORD)
}

function requireAuth(req, res) {
  if (authorized(req)) return true
  if (!DASHBOARD_PASSWORD) {
    sendText(res, 503, 'Defina DASHBOARD_PASSWORD para acessar o painel.')
    return false
  }
  sendText(res, 401, 'Acesso restrito.', {
    'www-authenticate': 'Basic realm="WA Agent", charset="UTF-8"',
  })
  return false
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body_too_large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
    req.on('aborted', () => reject(new Error('aborted')))
  })
}

function verifyHmac(raw, header, algorithm) {
  if (!HMAC_KEY) return false
  const received = String(Array.isArray(header) ? header[0] : header || '').trim()
  if (!received) return false
  const algo = String(Array.isArray(algorithm) ? algorithm[0] : algorithm || 'sha512')
    .trim()
    .toLowerCase()
  const digest = crypto
    .createHmac(algo === 'sha256' ? 'sha256' : 'sha512', HMAC_KEY)
    .update(raw)
    .digest('hex')
  return safeEqual(digest, received.toLowerCase())
}

function webhookAllowed(req, raw) {
  if (WEBHOOK_TOKEN) {
    const token = String(Array.isArray(req.headers['x-wa-webhook-token'])
      ? req.headers['x-wa-webhook-token'][0]
      : req.headers['x-wa-webhook-token'] || '')
    if (token && safeEqual(token, WEBHOOK_TOKEN)) return true
  }
  if (verifyHmac(raw, req.headers['x-webhook-hmac'], req.headers['x-webhook-hmac-algorithm'])) {
    return true
  }
  return !WEBHOOK_TOKEN && !HMAC_KEY && ALLOW_UNSIGNED
}

async function wahaSession() {
  if (Date.now() - wahaCache.at < 10000) return wahaCache
  try {
    const session = await waha.getSession()
    wahaCache = { at: Date.now(), session, error: null }
    if (session) store.setSession(session.status, session.me)
  } catch (err) {
    wahaCache = { at: Date.now(), session: null, error: String(err?.message || err) }
  }
  return wahaCache
}

async function apiState() {
  const live = await wahaSession()
  const stored = store.getSession()
  const session = live.session
  const conversations = store.getConversations()
  return {
    now: Date.now(),
    uptime: Math.floor(process.uptime()),
    session: {
      status: session?.status || stored.status || 'UNKNOWN',
      at: stored.at || null,
      me: session?.me || (stored.id ? { id: stored.id, pushName: stored.name } : null),
      reachable: Boolean(live.session),
      error: live.error ? 'WAHA indisponível' : null,
    },
    stats: {
      ...store.getStats(),
      conversations: conversations.length,
    },
    funnel: store.getFunnel(),
    conversations,
    leads: store.getLeads(100),
    events: store.getEvents(120),
    config: {
      owner: process.env.OWNER_NAME || '',
      model: process.env.LLM_MODEL || 'google/gemini-2.5-flash',
      session: waha.sessionName(),
      wahaUrl: '/connect.html',
      bookingConfigured: Boolean(process.env.BOOKING_LINK),
    },
  }
}

async function handleWebhook(req, res) {
  let raw
  try {
    raw = await readBody(req)
  } catch (err) {
    sendJson(res, 413, { ok: false, error: String(err?.message || err) })
    return
  }
  if (!webhookAllowed(req, raw)) {
    sendJson(res, 401, { ok: false })
    return
  }
  let event
  try {
    event = JSON.parse(raw.toString('utf8'))
  } catch {
    sendJson(res, 400, { ok: false, error: 'invalid_json' })
    return
  }
  sendJson(res, 200, { ok: true })
  setImmediate(() => {
    handleEvent(event).catch((err) => {
      store.logEvent('event.error', 'error', String(err?.message || err))
      logger.error({ err }, 'webhook event failed')
    })
  })
}

function serveStatic(req, res, pathname) {
  if (!requireAuth(req, res)) return
  const entry = STATIC_FILES.get(pathname)
  if (!entry) {
    sendText(res, 404, 'Not found')
    return
  }
  const [file, type] = entry
  fs.readFile(path.join(PUBLIC_DIR, file), (err, data) => {
    if (err) {
      sendText(res, 500, 'Falha ao ler o painel.')
      return
    }
    const headers = {
      'content-type': type,
      'cache-control': 'no-cache',
      ...securityHeaders(),
    }
    if (type.startsWith('text/html')) {
      headers['content-security-policy'] =
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
    }
    res.writeHead(200, headers)
    res.end(data)
  })
}

async function handler(req, res) {
  const url = new URL(req.url || '/', 'http://localhost')
  const pathname = url.pathname

  if (pathname === '/healthz') {
    sendJson(res, 200, { ok: true, uptime: Math.floor(process.uptime()) })
    return
  }

  if (pathname === '/waha/webhook' || pathname === '/webhook') {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false })
      return
    }
    await handleWebhook(req, res)
    return
  }

  if (pathname === '/api/state') {
    if (!requireAuth(req, res)) return
    if (req.method !== 'GET') {
      sendJson(res, 405, { ok: false })
      return
    }
    sendJson(res, 200, await apiState())
    return
  }

  if (pathname === '/api/qr') {
    if (!requireAuth(req, res)) return
    if (req.method !== 'GET') return sendJson(res, 405, { ok: false })
    try {
      sendJson(res, 200, { image: await waha.getQr() })
    } catch (err) {
      sendJson(res, 503, { error: String(err.message) })
    }
    return
  }

  if (pathname === '/api/chat') {
    if (!requireAuth(req, res)) return
    if (req.method !== 'GET') {
      sendJson(res, 405, { ok: false })
      return
    }
    const chatId = url.searchParams.get('chatId') || ''
    const chat = store.getChat(chatId)
    if (!chat) {
      sendJson(res, 404, { ok: false })
      return
    }
    sendJson(res, 200, chat)
    return
  }

  if (pathname.startsWith('/api/')) {
    sendJson(res, 404, { ok: false })
    return
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendText(res, 405, 'Method not allowed')
    return
  }

  serveStatic(req, res, pathname)
}

const server = http.createServer((req, res) => {
  handler(req, res).catch((err) => {
    store.logEvent('http.error', 'error', String(err?.message || err))
    logger.error({ err }, 'request failed')
    if (!res.headersSent) sendJson(res, 500, { ok: false })
    else res.end()
  })
})

server.listen(PORT, HOST, () => {
  logger.info({ host: HOST, port: PORT, dashboard: Boolean(DASHBOARD_PASSWORD) }, 'agent listening')
  if (!DASHBOARD_PASSWORD) logger.warn('DASHBOARD_PASSWORD não definido: painel bloqueado')
  if (!WEBHOOK_TOKEN && !HMAC_KEY && !ALLOW_UNSIGNED) {
    logger.warn('Nenhum segredo de webhook definido: webhooks bloqueados')
  }
  if (!process.env.LLM_API_KEY) logger.warn('LLM_API_KEY não definido')
  refreshSession().catch(() => {})
  setInterval(() => refreshSession().catch(() => {}), 60000).unref()
})

function shutdown() {
  store.flush()
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 3000).unref()
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
process.on('unhandledRejection', (err) => {
  logger.error({ err }, 'unhandled rejection')
  store.logEvent('unhandled', 'error', String(err?.message || err))
})
