import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-agent-bot-'))
process.env.DATA_DIR = dir
process.env.DEBOUNCE_MS = '1'
process.env.LLM_API_KEY = 'test-key'
const sent = []
let modelCalls = 0
globalThis.fetch = async (url, options) => {
  if (String(url).endsWith('/chat/completions')) {
    modelCalls++
    return { ok: true, json: async () => ({ choices: [{ message: { content: 'Resposta curta' } }] }) }
  }
  if (String(url).endsWith('/api/sendText')) sent.push(JSON.parse(options.body))
  return { ok: true, text: async () => JSON.stringify({ id: `out-${sent.length}` }) }
}
const { handleEvent } = await import('../lib/bot.js')
const store = await import('../lib/store.js')
let seq = 0
const incoming = body => handleEvent({ event: 'message', payload: { id: `in-${++seq}`, from: '123456789@c.us', body } })
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

test('pause and human commands bypass model; resume and serialized qualification reply', async () => {
  try {
    await incoming('parar')
    await incoming('Uma pergunta ignorada')
    assert.equal(modelCalls, 0)
    assert.equal(store.getAutomation('123456789@c.us').stopped, true)
    await incoming('retomar')
    await incoming('consultoria')
    await delay(800)
    assert.match(sent.at(-1).text, /O que você ensina/)
    assert.match(sent.at(-1).text, /assistente virtual/)
    await incoming('Ensino vendas para empresas')
    const before = sent.length
    await incoming('parar')
    await delay(800)
    assert.equal(store.getAutomation('123456789@c.us').stopped, true)
    assert.equal(sent.length, before + 1)
    assert.match(sent.at(-1).text, /pausado/)
    await incoming('humano')
    assert.equal(store.getLeads().length, 1)
    assert.equal(modelCalls, 0)
  } finally {
    store.flush()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
