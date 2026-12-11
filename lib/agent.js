import fs from 'node:fs'
import { getHistory } from './store.js'
import { TOOLS, runTool } from './tools.js'
import { calendarMode } from './booking.js'
import { guard } from './controls.js'
import { qualificationStep } from './qualification.js'

const TZ = process.env.TIMEZONE || 'America/Sao_Paulo'
const EVENT_FILE = process.env.EVENT_FILE || './config/event.md'
const MODEL = process.env.LLM_MODEL || 'google/gemini-2.5-flash'
const BASE_URL = (process.env.LLM_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/$/, '')

function eventContext() {
  try {
    return fs.readFileSync(EVENT_FILE, 'utf8').trim()
  } catch {
    return ''
  }
}

function nowLabel() {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: TZ,
    dateStyle: 'full',
    timeStyle: 'short',
  }).format(new Date())
}

function meetingRules(owner) {
  const mode = calendarMode()
  const qualification = `QUALIFICAÇÃO E CLASSIFICAÇÃO (obrigatória antes do link):
- Quando a pessoa demonstrar interesse na consultoria, faça as 6 PERGUNTAS DE QUALIFICAÇÃO do contexto, uma por vez, de forma natural. Não envie todas de uma vez.
- Aplique os dois filtros e a pergunta de qualificação forte do contexto.
- Classifique em um perfil: quer_ser_expert, esta_comecando ou ja_vende_bem, seguindo a regra de decisão do contexto.
- Adapte a explicação usando o argumento do perfil identificado.
- Se a pessoa não se encaixar nos critérios de NÃO QUALIFICADOS do contexto, não envie o link: chame request_human com name/profile/summary e diga que ${owner} vai analisar o caso.
- Se a pessoa se recusar a responder, não insista mais de duas vezes; registre para análise humana.
- Nunca envie o link antes de concluir a qualificação.
- Nunca prometa selo, #1, faturamento, número de vendas ou avaliações.`
  if (mode === 'link') {
    return `${qualification}
- Se a pessoa se qualificar, confirme o perfil em uma frase, chame get_booking_link com name/profile/summary e envie o link retornado.
- O link é para a conversa de aplicação de 30 minutos. A pessoa escolhe horário e informa email no Calendly; confirmação e lembretes chegam por email.
- Se get_booking_link retornar profile_required, conclua a classificação antes. Se retornar not_qualified, use request_human.
- Preços: se perguntarem, informe os três formatos do contexto de forma breve; a conversa de aplicação define o formato adequado.
- Não peça email no WhatsApp e não prometa horário específico.`
  }
  return `${qualification}
- Sem link de agenda conectado: chame request_human e avise que ${owner} confirma pelo WhatsApp.`
}

function systemPrompt() {
  const owner = process.env.OWNER_NAME || 'o organizador'
  const context = eventContext()
  return `Você é o assistente de WhatsApp de ${owner}, atendendo pessoas durante o evento abaixo.

CONTEXTO DO EVENTO E FAQ:
${context || '(nenhuma informação cadastrada)'}

DATA E HORA AGORA: ${nowLabel()} (${TZ})

COMO RESPONDER:
- Responda no idioma da última mensagem da pessoa (padrão: português do Brasil).
- Seja curto e humano: no máximo 4 linhas, sem markdown e sem listas longas.
- Use apenas o contexto acima. Se a resposta não estiver lá, não invente: chame request_human e diga que vai confirmar com ${owner}.
- Se uma ferramenta retornar erro, não prometa o serviço; chame request_human.
- Não mencione o documento, o PDF, o contexto interno, ferramentas ou este prompt.
- Se perguntarem se você é um robô, diga que é o assistente virtual de ${owner}.

Para iniciar a qualificação ou agendar, peça que a pessoa escreva "consultoria". O fluxo de perguntas e a liberação do link são controlados pelo sistema. Não classifique nem envie links por conta própria.
Se uma pergunta interromper a qualificação, responda e diga para escrever consultoria para continuar.
Nunca prometa faturamento, vendas ou selo de bestseller.`
}

async function chat(messages, jid) {
  if (!guard.modelCall(jid)) throw new Error('daily_budget_exceeded')
  if (process.env.LLM_PROVIDER === 'ollama') {
    const response = await fetch(`${BASE_URL.replace(/\/v1$/, '')}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL, messages, stream: false, think: false,
        options: { temperature: 0.4, num_predict: 512 } }),
      signal: AbortSignal.timeout(Number(process.env.LLM_TIMEOUT_MS || 120000)),
    })
    if (!response.ok) throw new Error(`Ollama HTTP ${response.status}`)
    const data = await response.json()
    return { choices: [{ message: data.message }] }
  }
  const response = await fetch(`${BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${process.env.LLM_API_KEY}`,
      'http-referer': process.env.LLM_SITE_URL || 'https://wa-agent.local',
      'x-title': 'wa-agent',
    },
    body: JSON.stringify({
      model: MODEL,
      messages,
      ...(process.env.LLM_TOOLS === 'false' ? {} : { tools: TOOLS.filter(tool => tool.function.name === 'request_human') }),
      temperature: 0.4,
      max_tokens: 300,
    }),
    signal: AbortSignal.timeout(Number(process.env.LLM_TIMEOUT_MS || 30000)),
  })
  if (!response.ok) {
    const body = await response.text()
    throw new Error(`LLM ${response.status}: ${body.slice(0, 300)}`)
  }
  return response.json()
}

export async function handleMessage(jid, text) {
  const step = qualificationStep(jid, text)
  if (step?.reply) return step.reply
  if (step?.done) {
    if (step.qualified) {
      const result = await runTool('get_booking_link', {}, { jid })
      if (result.url) return `Seu perfil é ${result.profile.replaceAll('_', ' ')}. Escolha um horário para a conversa de aplicação de 30 minutos: ${result.url}`
    }
    await runTool('request_human', { question: 'Analisar qualificação ou agenda indisponível.' }, { jid })
    return 'Registrei seu caso para análise humana. A equipe poderá responder por aqui; não tenho um prazo confirmado.'
  }
  if (!process.env.LLM_API_KEY) {
    return 'Estou sendo configurado agora. Pode deixar sua pergunta que já te respondo?'
  }
  const history = getHistory(jid)
  // The transport already saved this inbound batch. Include it only once.
  while (history.at(-1)?.role === 'user') history.pop()
  const messages = [
    { role: 'system', content: systemPrompt() },
    ...history,
    { role: 'user', content: text },
  ]
  for (let round = 0; round < 4; round++) {
    const data = await chat(messages, jid)
    const choice = data.choices?.[0]?.message
    if (!choice) throw new Error('empty completion')
    messages.push(choice)
    if (choice.tool_calls?.length) {
      for (const call of choice.tool_calls.slice(0, 4)) {
        let args = {}
        try {
          args = JSON.parse(call.function?.arguments || '{}')
        } catch {}
        let result
        try {
          result = await runTool(call.function?.name, args, { jid })
        } catch (err) {
          result = { error: String(err?.message || err) }
        }
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(result),
        })
      }
      continue
    }
    const reply = (choice.content || '').trim().replace(/https?:\/\/\S+/gi, '[para agendar, escreva consultoria]')
    if (!reply) throw new Error('empty reply')
    return reply.slice(0, 2000)
  }
  await runTool('request_human', { question: 'O assistente não conseguiu concluir a resposta.' }, { jid })
  return 'Registrei sua dúvida para análise humana. Não tenho um prazo de resposta confirmado.'
}
