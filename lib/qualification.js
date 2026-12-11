import { getAutomation, setAutomation } from './store.js'

export const QUESTIONS = [
  'O que você ensina ou vende hoje, e para quem?',
  'Sobre cursos, mentorias ou treinamentos, qual opção descreve você? 1 = ainda não vendo; 2 = vendo pouco ou irregularmente; 3 = vendo com consistência.',
  'Como seus clientes chegam até você hoje?',
  'Quantas vendas você costuma fazer e com que frequência?',
  'Qual é hoje seu principal problema no negócio?',
  'Você tem método, experiência ou resultados comprovados para sustentar o livro? Responda sim ou não.',
  'Você consegue dedicar de 2 a 4 horas por semana ao projeto? Responda sim ou não.',
  'Seu objetivo com o livro é fortalecer um negócio de conhecimento, como cursos ou mentorias? Responda sim ou não.',
  'Se o livro trouxesse 10 alunos a mais por mês para seu curso, o que isso representaria para o negócio?',
]
const PROFILES = { 1: 'quer_ser_expert', 2: 'esta_comecando', 3: 'ja_vende_bem' }

export function eligible(q) {
  return Boolean(q?.complete && q.answers?.length === QUESTIONS.length &&
    PROFILES[q.answers[1]] && [5, 6, 7].every(i => q.answers[i] === 'sim'))
}

export function qualifiedProfile(jid) {
  const q = getAutomation(jid).qualification
  return eligible(q) ? PROFILES[q.answers[1]] : null
}

// Only this inbound-message flow can advance answers; no LLM tool writes eligibility.
export function qualificationStep(jid, text) {
  let q = getAutomation(jid).qualification
  const normalized = text.trim().toLowerCase().replace(/^\//, '')
  if (['consultoria', 'agendar', 'qualificar'].includes(normalized)) {
    if (q?.complete) return { done: true, qualified: eligible(q) }
    if (!q) q = { answers: [], complete: false }
    setAutomation(jid, { qualification: q })
    return { reply: `Vamos ver se a consultoria faz sentido para você. Pode escrever humano a qualquer momento. Para uma dúvida sem perder seu progresso, use "pergunta: sua dúvida".\n${QUESTIONS[q.answers.length]}` }
  }
  if (!q || q.complete) return null
  if (/^pergunta:/i.test(text)) return null
  const index = q.answers.length
  let answer = text.trim().slice(0, 1000)
  if (index === 1) {
    if (!/^[123]$/.test(answer)) return { reply: QUESTIONS[index] }
  } else if ([5, 6, 7].includes(index)) {
    answer = normalized === 'não' ? 'nao' : normalized
    if (!['sim', 'nao'].includes(answer)) return { reply: QUESTIONS[index] }
  } else if (answer.length < 3 || answer.endsWith('?')) {
    return { reply: `Para tirar uma dúvida, use "pergunta: sua dúvida".\n${QUESTIONS[index]}` }
  }
  q.answers.push(answer)
  q.complete = q.answers.length === QUESTIONS.length || answer === 'nao' && [5, 6, 7].includes(index)
  setAutomation(jid, { qualification: q })
  return q.complete ? { done: true, qualified: eligible(q) } : { reply: QUESTIONS[q.answers.length] }
}
