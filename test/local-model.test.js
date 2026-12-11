import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-local-model-'))
Object.assign(process.env, {
  DATA_DIR: dir,
  LLM_PROVIDER: 'ollama',
  LLM_BASE_URL: 'http://127.0.0.1:11434/v1',
  LLM_MODEL: 'gemma4:e4b-mlx',
  LLM_API_KEY: 'local',
})
const requests = []
globalThis.fetch = async (url, options) => {
  requests.push({ url, body: JSON.parse(options.body) })
  return { ok: true, json: async () => ({ message: { role: 'assistant', content: 'Olá! Como posso ajudar?' } }) }
}
const store = await import('../lib/store.js')
const { handleMessage } = await import('../lib/agent.js')
const { qualificationStep } = await import('../lib/qualification.js')

test('local Ollama uses visible output and keeps contact history and qualification isolated', async () => {
  try {
    const alice = '123456789@c.us'
    const bob = '987654321@lid'
    store.recordIncoming(alice, 'ALICE_PRIVATE_CONTEXT')
    store.recordOutgoing(alice, 'Alice reply')
    store.recordIncoming(alice, 'Uma dúvida sobre o preço')
    await handleMessage(alice, 'Uma dúvida sobre o preço')
    store.recordIncoming(bob, 'Olá, pode explicar a oferta?')
    await handleMessage(bob, 'Olá, pode explicar a oferta?')
    assert.equal(requests.length, 2)
    assert.equal(requests[0].url, 'http://127.0.0.1:11434/api/chat')
    assert.equal(requests[0].body.think, false)
    assert.equal(requests[0].body.model, 'gemma4:e4b-mlx')
    assert.equal(requests[0].body.tools, undefined)
    assert.ok(JSON.stringify(requests[0].body).includes('ALICE_PRIVATE_CONTEXT'))
    assert.ok(!JSON.stringify(requests[1].body).includes('ALICE_PRIVATE_CONTEXT'))
    qualificationStep(alice, 'consultoria')
    assert.ok(store.getAutomation(alice).qualification)
    assert.ok(!store.getAutomation(bob).qualification)
    store.setAutomation(alice, { stopped: true })
    assert.ok(!store.getAutomation(bob).stopped)
  } finally {
    store.flush()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
