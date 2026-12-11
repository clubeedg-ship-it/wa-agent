import { bookingUrl } from './booking.js'
import { logEvent, saveLead } from './store.js'

const PROFILES = ['quer_ser_expert', 'esta_comecando', 'ja_vende_bem', 'nao_qualificado']
const QUALIFIED = new Set(['quer_ser_expert', 'esta_comecando', 'ja_vende_bem'])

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
  if (name === 'get_booking_link') {
    if (!args?.profile) return { error: 'profile_required' }
    if (!QUALIFIED.has(args.profile)) return { error: 'not_qualified' }
    const url = bookingUrl(args.name)
    if (!url) return { error: 'no_booking_link' }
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
    notifyOwner(args || {})
    return { ok: true }
  }
  return { error: 'unknown_tool' }
}

function notifyOwner(args) {
  const url = process.env.OWNER_NOTIFY_URL
  if (!url) return
  const lines = [
    'WhatsApp: nova mensagem',
    args.name ? `Nome: ${args.name}` : '',
    args.profile ? `Perfil: ${args.profile}` : '',
    args.summary ? `Resumo: ${args.summary}` : '',
    args.question || '',
  ].filter(Boolean)
  fetch(url, { method: 'POST', headers: { title: 'wa-agent' }, body: lines.join('\n') }).catch(() => {})
}
