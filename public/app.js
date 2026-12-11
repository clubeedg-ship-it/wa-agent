const REFRESH_MS = 5000

const PROFILE_META = {
  quer_ser_expert: { label: 'Quer ser expert', cls: 'expert' },
  esta_comecando: { label: 'Está começando', cls: 'start' },
  ja_vende_bem: { label: 'Já vende bem', cls: 'seller' },
  nao_qualificado: { label: 'Não qualificado', cls: 'nope' },
}

const STATUS_META = {
  WORKING: { label: 'Conectado', cls: 'ok' },
  SCAN_QR_CODE: { label: 'Aguardando QR', cls: 'warn' },
  STARTING: { label: 'Iniciando', cls: 'warn' },
  PASSKEY_REQUIRED: { label: 'Passkey pendente', cls: 'warn' },
  PASSKEY_CONFIRMATION_REQUIRED: { label: 'Confirme a passkey', cls: 'warn' },
  FAILED: { label: 'Falhou', cls: 'bad' },
  STOPPED: { label: 'Parado', cls: 'idle' },
  UNKNOWN: { label: 'Sem status', cls: 'idle' },
}

const LEAD_TYPE = {
  booking_link: 'Link Calendly',
  question: 'Análise humana',
}

const state = {
  data: null,
  activeTab: 'overview',
  chatId: null,
  chat: null,
  query: '',
  loading: false,
  lastLoaded: 0,
  lastErrorAt: 0,
}

const els = {}
const numberFmt = new Intl.NumberFormat('pt-BR')
const timeFmt = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' })
const shortDateFmt = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short' })
const fullDateFmt = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})

function $(id) {
  return document.getElementById(id)
}

function h(tag, attrs, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === undefined || value === null) continue
    if (key === 'class') node.className = value
    else if (key === 'text') node.textContent = value
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2), value)
    } else node.setAttribute(key, String(value))
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue
    node.append(child instanceof Node ? child : document.createTextNode(String(child)))
  }
  return node
}

function initials(label) {
  const parts = String(label || '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (!parts.length) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2)
  return `${parts[0][0]}${parts[1][0]}`
}

function chatLabel(chat) {
  if (chat?.name) return chat.name
  const chatId = String(chat?.chatId || '')
  const digits = chatId.split('@')[0].replace(/\D/g, '')
  const domain = chatId.split('@')[1] || ''
  if (domain === 'lid' && digits) return `Contato ${digits.slice(-6)}`
  if (digits) return `+${digits}`
  return 'Contato'
}

function chatLabelById(chatId) {
  const found = state.data?.conversations?.find((item) => item.chatId === chatId)
  return found ? chatLabel(found) : chatLabel({ chatId })
}

function timeAgo(ts) {
  const value = Number(ts)
  if (!value) return '—'
  const diff = Date.now() - value
  if (diff < 0) return 'agora'
  if (diff < 60000) return 'agora'
  if (diff < 3600000) return `há ${Math.floor(diff / 60000)} min`
  if (diff < 86400000) return `há ${Math.floor(diff / 3600000)} h`
  return shortDateFmt.format(value)
}

function fmtTime(ts) {
  const value = Number(ts)
  return value ? timeFmt.format(value) : '—'
}

function fmtDateTime(ts) {
  const value = Number(ts) > 1e12 ? Number(ts) : Date.parse(ts)
  return Number.isFinite(value) ? fullDateFmt.format(value) : '—'
}

function sameDay(a, b) {
  const left = new Date(a)
  const right = new Date(b)
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  )
}

function dayLabel(ts) {
  const value = Number(ts)
  if (!value) return ''
  if (sameDay(value, Date.now())) return 'Hoje'
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  if (sameDay(value, yesterday.getTime())) return 'Ontem'
  return shortDateFmt.format(value)
}

function duration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0))
  const days = Math.floor(total / 86400)
  const hours = Math.floor((total % 86400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  if (days) return `${days}d ${hours}h`
  if (hours) return `${hours}h ${minutes}min`
  if (minutes) return `${minutes}min`
  return `${total}s`
}

function badge(profile) {
  const meta = PROFILE_META[profile]
  if (!meta) return null
  return h('span', { class: `badge ${meta.cls}`, text: meta.label })
}

function avatar(label, large = false) {
  return h('span', { class: large ? 'avatar lg' : 'avatar', 'aria-hidden': 'true', text: initials(label) })
}

function showToast(message) {
  const toast = els.toast
  toast.textContent = message
  toast.classList.remove('hidden')
  clearTimeout(showToast.timer)
  showToast.timer = setTimeout(() => toast.classList.add('hidden'), 4000)
}

function hideToast() {
  els.toast.classList.add('hidden')
}

function setText(node, value) {
  node.textContent = value
}

function renderSession() {
  const session = state.data?.session || {}
  const pill = els.statusPill
  let meta = STATUS_META[session.status] || STATUS_META.UNKNOWN
  if (state.data && !session.reachable) meta = { label: 'WAHA indisponível', cls: 'bad' }
  pill.className = `pill ${meta.cls}`
  setText(els.statusText, meta.label)
  if (session.error) pill.title = session.error
  else pill.removeAttribute('title')

  const owner = state.data?.config?.owner
  setText(els.ownerLine, owner ? `Atendimento de ${owner}` : 'Painel de atendimento')

  const wahaUrl = state.data?.config?.wahaUrl
  if (wahaUrl) {
    els.wahaLink.href = wahaUrl
    els.wahaLink.classList.remove('hidden')
  } else {
    els.wahaLink.classList.add('hidden')
  }
}

function renderStats() {
  const stats = state.data?.stats || {}
  const conversations = state.data?.conversations || []
  const leads = state.data?.leads || []
  setText(els.statConversations, numberFmt.format(stats.conversations || conversations.length || 0))
  setText(els.statReceived, numberFmt.format(stats.received || 0))
  setText(els.statSent, numberFmt.format(stats.sent || 0))
  setText(els.statLinks, numberFmt.format(stats.linksSent || 0))
  setText(els.statHumans, numberFmt.format(stats.humanRequests || 0))
  setText(els.statErrors, numberFmt.format(stats.errors || 0))
  setText(els.tabChatCount, numberFmt.format(conversations.length))
  setText(els.tabLeadCount, numberFmt.format(leads.length))
}

function renderFunnel() {
  const funnel = state.data?.funnel || {}
  const rows = [
    ['quer_ser_expert', 'Quer ser expert', 'expert'],
    ['esta_comecando', 'Está começando', 'start'],
    ['ja_vende_bem', 'Já vende bem', 'seller'],
    ['nao_qualificado', 'Não qualificado', 'nope'],
    ['sem_perfil', 'Sem perfil', 'none'],
  ]
  const max = Math.max(1, ...rows.map(([key]) => Number(funnel[key]) || 0))
  const container = els.funnel
  container.replaceChildren()
  for (const [key, label, cls] of rows) {
    const count = Number(funnel[key]) || 0
    container.append(
      h(
        'div',
        { class: 'funnel-row' },
        h('span', { class: 'funnel-label', text: label }),
        h('progress', {
          class: `funnel-progress ${cls}`,
          max: String(max),
          value: String(count),
          'aria-label': label,
        }),
        h('span', { class: 'funnel-value', text: numberFmt.format(count) }),
      ),
    )
  }
}

function factRow(label, value) {
  return [h('dt', { text: label }), h('dd', {}, value)]
}

function renderFacts() {
  const config = state.data?.config || {}
  const session = state.data?.session || {}
  const facts = []
  facts.push(...factRow('Proprietário', config.owner || '—'))
  facts.push(...factRow('Modelo', h('code', { text: config.model || '—' })))
  facts.push(...factRow('Sessão WAHA', h('code', { text: config.session || 'default' })))
  facts.push(...factRow('Calendly', config.bookingConfigured ? 'Configurado' : 'Pendente'))
  facts.push(...factRow('API WAHA', session.reachable ? 'Conectada' : 'Indisponível'))
  els.botFacts.replaceChildren(...facts)
}

function recentRow(chat) {
  return h(
    'button',
    { class: 'recent-row', type: 'button', onclick: () => openChat(chat.chatId) },
    avatar(chatLabel(chat)),
    h(
      'span',
      { class: 'recent-main' },
      h(
        'span',
        { class: 'recent-name' },
        h('span', { class: 'chat-item-name', text: chatLabel(chat) }),
        badge(chat.profile),
      ),
      h('span', { class: 'recent-preview', text: chat.lastText || 'Sem mensagens' }),
    ),
    h('span', { class: 'recent-time', text: timeAgo(chat.lastAt) }),
  )
}

function renderRecent() {
  const conversations = state.data?.conversations || []
  const container = els.recentChats
  container.replaceChildren()
  if (!conversations.length) {
    container.append(h('div', { class: 'empty', text: 'Nenhuma conversa registrada ainda.' }))
    return
  }
  for (const chat of conversations.slice(0, 8)) container.append(recentRow(chat))
}

function filteredChats() {
  const conversations = state.data?.conversations || []
  const query = state.query.trim().toLowerCase()
  if (!query) return conversations
  return conversations.filter((chat) =>
    [chat.name, chat.chatId, chat.lastText, chat.profile].join(' ').toLowerCase().includes(query),
  )
}

function chatItem(chat) {
  return h(
    'button',
    {
      class: `chat-item${state.chatId === chat.chatId ? ' active' : ''}`,
      type: 'button',
      title: chat.chatId,
      onclick: () => openChat(chat.chatId),
    },
    avatar(chatLabel(chat)),
    h(
      'span',
      { class: 'chat-item-main' },
      h(
        'span',
        { class: 'chat-item-top' },
        h('span', { class: 'chat-item-name', text: chatLabel(chat) }),
        h('span', { class: 'chat-item-time', text: timeAgo(chat.lastAt) }),
      ),
      h(
        'span',
        { class: 'chat-item-bottom' },
        h('span', { class: 'chat-item-preview', text: chat.lastText || 'Sem mensagens' }),
        badge(chat.profile),
      ),
    ),
  )
}

function renderChatList() {
  const container = els.chatList
  const scroll = container.scrollTop
  const chats = filteredChats()
  container.replaceChildren()
  if (!chats.length) {
    const text = state.query ? 'Nenhuma conversa encontrada.' : 'Nenhuma conversa registrada ainda.'
    container.append(h('div', { class: 'empty', text }))
    return
  }
  for (const chat of chats) container.append(chatItem(chat))
  container.scrollTop = scroll
}

function renderChatHeader(chat) {
  const header = els.chatHeader
  header.replaceChildren()
  if (!chat) {
    header.append(h('div', { class: 'empty', text: 'Selecione uma conversa para ver o histórico.' }))
    return
  }
  const label = chatLabel(chat)
  header.append(
    h(
      'div',
      { class: 'chat-head-row' },
      avatar(label, true),
      h(
        'div',
        { class: 'chat-head-copy' },
        h('div', { class: 'chat-head-name' }, h('span', { text: label }), badge(chat.profile)),
        h('div', { class: 'chat-head-id', text: chat.chatId }),
      ),
    ),
  )
  if (chat.summary) header.append(h('p', { class: 'chat-summary', text: chat.summary }))
}

function renderChatBody(chat) {
  const body = els.chatBody
  const previousTop = body.scrollTop
  const wasNearBottom = body.scrollHeight - previousTop - body.clientHeight < 90
  body.replaceChildren()
  if (!chat) return
  if (!chat.msgs?.length) {
    body.append(h('div', { class: 'empty', text: 'Nenhuma mensagem registrada nesta conversa.' }))
    return
  }
  let lastDay = ''
  for (const msg of chat.msgs) {
    const label = dayLabel(msg.ts)
    if (label && label !== lastDay) {
      body.append(h('div', { class: 'msg-date', text: label }))
      lastDay = label
    }
    const role = msg.role === 'assistant' ? 'out' : msg.role === 'owner' ? 'owner' : 'in'
    const meta = [h('span', { class: 'msg-meta', text: fmtTime(msg.ts) })]
    if (msg.role === 'owner') {
      meta.unshift(h('span', { class: 'msg-role', text: 'Você' }))
    }
    body.append(
      h(
        'div',
        { class: `msg ${role}` },
        h('div', { class: 'msg-bubble', text: msg.text }),
        h('div', { class: 'msg-meta' }, ...meta),
      ),
    )
  }
  if (wasNearBottom) body.scrollTop = body.scrollHeight
  else body.scrollTop = previousTop
}

function renderChat() {
  renderChatHeader(state.chat)
  renderChatBody(state.chat)
}

async function loadChat(chatId, silent = false) {
  try {
    const response = await fetch(`/api/chat?chatId=${encodeURIComponent(chatId)}`, {
      cache: 'no-store',
      headers: { accept: 'application/json' },
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const chat = await response.json()
    if (state.chatId !== chatId) return
    state.chat = chat
    renderChat()
  } catch {
    if (!silent) showToast('Não foi possível carregar a conversa.')
  }
}

function openChat(chatId) {
  switchTab('chats')
  state.chatId = chatId
  state.chat = null
  renderChat()
  renderChatList()
  loadChat(chatId)
}

function renderLeads() {
  const leads = state.data?.leads || []
  const body = els.leadsBody
  body.replaceChildren()
  els.leadsEmpty.classList.toggle('hidden', leads.length > 0)
  for (const lead of leads) {
    const name = lead.name || chatLabelById(lead.jid)
    const profile = badge(lead.profile)
    const detail = lead.summary || lead.question || '—'
    body.append(
      h(
        'tr',
        {},
        h('td', { class: 'td-time', text: fmtDateTime(lead.ts) }),
        h('td', { class: 'td-name', text: name }),
        h('td', {}, profile || h('span', { class: 'muted', text: '—' })),
        h('td', { text: LEAD_TYPE[lead.type] || lead.type || '—' }),
        h('td', { class: 'td-summary', text: detail }),
      ),
    )
  }
}

function renderEvents() {
  const events = state.data?.events || []
  const container = els.eventsList
  container.replaceChildren()
  els.eventsEmpty.classList.toggle('hidden', events.length > 0)
  for (const event of events) {
    const ts = Number.isFinite(Number(event.ts)) ? Number(event.ts) : Date.parse(event.ts)
    container.append(
      h(
        'div',
        { class: `event-row ${event.level || 'info'}` },
        h('span', { class: 'event-time', text: fmtDateTime(ts) }),
        h('span', { class: 'event-dot', 'aria-hidden': 'true' }),
        h(
          'span',
          { class: 'event-body' },
          h(
            'span',
            { class: 'event-message' },
            event.message || '—',
            h('span', { class: 'event-type', text: event.type || '' }),
          ),
        ),
      ),
    )
  }
}

function renderFooter() {
  const data = state.data
  setText(els.updatedAt, state.lastLoaded ? timeAgo(state.lastLoaded) : '—')
  const parts = []
  if (data?.uptime) parts.push(`No ar há ${duration(data.uptime)}`)
  if (data?.config?.session) parts.push(`Sessão ${data.config.session}`)
  setText(els.footerMeta, parts.join(' · '))
}

function render() {
  if (!state.data) return
  renderSession()
  renderStats()
  renderFunnel()
  renderFacts()
  renderRecent()
  renderChatList()
  renderLeads()
  renderEvents()
  renderFooter()
}

async function loadState() {
  if (state.loading) return
  state.loading = true
  try {
    const response = await fetch('/api/state', {
      cache: 'no-store',
      headers: { accept: 'application/json' },
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    state.data = await response.json()
    state.lastLoaded = Date.now()
    hideToast()
    render()
    if (state.activeTab === 'chats' && state.chatId) await loadChat(state.chatId, true)
  } catch {
    if (Date.now() - state.lastErrorAt > 20000) {
      state.lastErrorAt = Date.now()
      showToast('Não foi possível atualizar o painel. Verifique a conexão com o servidor.')
    }
  } finally {
    state.loading = false
  }
}

function switchTab(tab) {
  state.activeTab = tab
  for (const button of els.tabButtons) {
    const active = button.dataset.tab === tab
    button.classList.toggle('active', active)
    if (active) button.setAttribute('aria-current', 'page')
    else button.removeAttribute('aria-current')
  }
  for (const panel of els.panels) {
    panel.classList.toggle('active', panel.id === `panel-${tab}`)
  }
  if (tab === 'chats' && state.chatId) loadChat(state.chatId, true)
  renderFooter()
}

function setup() {
  els.statusPill = $('statusPill')
  els.statusText = $('statusText')
  els.ownerLine = $('ownerLine')
  els.wahaLink = $('wahaLink')
  els.statConversations = $('statConversations')
  els.statReceived = $('statReceived')
  els.statSent = $('statSent')
  els.statLinks = $('statLinks')
  els.statHumans = $('statHumans')
  els.statErrors = $('statErrors')
  els.tabChatCount = $('tabChatCount')
  els.tabLeadCount = $('tabLeadCount')
  els.funnel = $('funnel')
  els.botFacts = $('botFacts')
  els.recentChats = $('recentChats')
  els.chatSearch = $('chatSearch')
  els.chatList = $('chatList')
  els.chatHeader = $('chatHeader')
  els.chatBody = $('chatBody')
  els.leadsBody = $('leadsBody')
  els.leadsEmpty = $('leadsEmpty')
  els.eventsList = $('eventsList')
  els.eventsEmpty = $('eventsEmpty')
  els.updatedAt = $('updatedAt')
  els.footerMeta = $('footerMeta')
  els.toast = $('toast')
  els.tabButtons = Array.from(document.querySelectorAll('.tab-button'))
  els.panels = Array.from(document.querySelectorAll('.tab-panel'))

  for (const button of els.tabButtons) {
    button.addEventListener('click', () => switchTab(button.dataset.tab))
  }
  els.chatSearch.addEventListener('input', () => {
    state.query = els.chatSearch.value
    renderChatList()
  })

  switchTab('overview')
  loadState()
  setInterval(() => {
    if (!document.hidden) loadState()
  }, REFRESH_MS)
  setInterval(() => {
    if (state.lastLoaded) setText(els.updatedAt, timeAgo(state.lastLoaded))
  }, 1000)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) loadState()
  })
}

setup()
