import { bookingUrl } from './booking.js'
import { logEvent, saveLead, getAutomation, setAutomation } from './store.js'
import { qualifiedProfile } from './qualification.js'

const PROFILES = ['quer_ser_expert', 'esta_comecando', 'ja_vende_bem', 'nao_qualificado']

export const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'get_booking_link',
      description:
        'Retorna o link do Calendly da conversa de aplicação. Use somente depois de concluir as 6 perguntas de qualificação, aplicar os filtros e classificar o perfil.',
      parameters: {
        type: 'object',
        properties: {
          name: {
            type: 'string',
            description: 'Nome da pessoa, se já informado, para pré-preencher o Calendly.',
          },
          profile: {
            type: 'string',
            enum: PROFILES,
            description: 'Perfil identificado na qualificação.',
          },
          summary: {
            type: 'string',
            description:
              'Resumo curto das respostas: produto, vendas, clientes, dor, método/resultados, disponibilidade.',
          },
        },
        required: ['profile'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'request_human',
      description:
        'Registra o caso para Adevaldo analisar e responder depois. Use quando a pessoa não se qualifica ou quando a dúvida não está no contexto.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Nome da pessoa, se informado.' },
          question: { type: 'string', description: 'Pergunta ou pedido resumido.' },
          profile: {
            type: 'string',
            enum: PROFILES,
            description: 'Perfil identificado, se houver.',
          },
          summary: {
            type: 'string',
            description: 'Resumo do caso e das respostas de qualificação.',
          },
        },
        required: ['question'],
        additionalProperties: false,
      },
    },
  },
]

export async function runTool(name, args, context) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return { error: 'invalid_arguments' }
  args = Object.fromEntries(Object.entries(args).filter(([key, value]) => ['name', 'profile', 'summary', 'question'].includes(key) && typeof value === 'string').map(([key, value]) => [key, value.slice(0, key === 'name' ? 80 : 600)]))
  if (name === 'get_booking_link') {
    const profile = qualifiedProfile(context.jid)
    if (!profile) return { error: 'qualification_required' }
    args.profile = profile
    const url = bookingUrl(args.name)
    if (!url) return { error: 'no_booking_link' }
    if (getAutomation(context.jid).bookingRecorded) return { url, profile }
    setAutomation(context.jid, { bookingRecorded: true })
    saveLead({
      type: 'booking_link',
      jid: context.jid,
      name: args.name || '',
      profile: args.profile,
      summary: args.summary || '',
    })
    logEvent('lead.booking', 'info', `Link enviado (${args.profile})`, {
      chatId: context.jid,
      name: args.name || '',
    })
    return { url, profile: args.profile }
  }
  if (name === 'request_human') {
    const state = getAutomation(context.jid)
    if (Date.now() - (state.humanRequestedAt || 0) < 3600000) return { ok: true, duplicate: true }
    setAutomation(context.jid, { humanRequestedAt: Date.now() })
    saveLead({
      type: 'question',
      jid: context.jid,
      name: args?.name || '',
      question: args?.question || '',
      profile: args?.profile || '',
      summary: args?.summary || '',
    })
    logEvent('lead.human', 'info', `Análise humana: ${args?.question || 'sem pergunta'}`, {
      chatId: context.jid,
      name: args?.name || '',
    })
    await notifyOwner(args || {}, context.jid)
    return { ok: true }
  }
  return { error: 'unknown_tool' }
}

async function notifyOwner(args, jid) {
  const url = process.env.OWNER_NOTIFY_URL
  if (!url) return
  let parsed
  try { parsed = new URL(url) } catch {
    logEvent('notification.error', 'error', 'URL de notificação inválida; pedido salvo no painel.')
    return
  }
  const allowed = (process.env.OWNER_NOTIFY_ALLOWED_HOSTS || '').split(',').map(host => host.trim().toLowerCase())
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !allowed.includes(parsed.hostname)) {
    logEvent('notification.error', 'error', 'Destino de notificação não autorizado; pedido salvo no painel.')
    return
  }
  const lines = [
    'WhatsApp: nova mensagem',
    `Contato: ${jid}`,
    args.name ? `Nome: ${args.name}` : '',
    args.profile ? `Perfil: ${args.profile}` : '',
    args.summary ? `Resumo: ${args.summary}` : '',
    args.question || '',
  ].filter(Boolean)
  try {
    const response = await fetch(url, { method: 'POST', headers: { title: 'wa-agent' }, body: lines.join('\n'), signal: AbortSignal.timeout(5000), redirect: 'error' })
    if (!response.ok) throw new Error('notification_failed')
  } catch {
    logEvent('notification.error', 'error', 'Pedido salvo; falha ao notificar responsável.')
  }
}
