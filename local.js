import dotenv from 'dotenv'
import fs from 'node:fs'
dotenv.config({ path: '.env.local' })
// Reuse business configuration only; never inherit a remote provider or VPS data path.
if (fs.existsSync('.env')) {
  const business = dotenv.parse(fs.readFileSync('.env'))
  for (const key of ['OWNER_NAME', 'TIMEZONE', 'EVENT_FILE', 'BOOKING_LINK', 'BOOKING_ALLOWED_HOSTS']) {
    process.env[key] ??= business[key]
    if (process.env[key] === 'undefined') delete process.env[key]
  }
}
// Set these before importing modules that read configuration at load time.
process.env.LLM_BASE_URL ||= 'http://127.0.0.1:11434/v1'
process.env.LLM_MODEL ||= 'gemma4:e4b-mlx'
process.env.LLM_API_KEY ||= 'local'
process.env.LLM_TOOLS ||= 'false'
process.env.LLM_PROVIDER ||= 'ollama'
process.env.LLM_TIMEOUT_MS ||= '120000'
process.env.DATA_DIR ||= './local-data'
process.env.MAX_CONCURRENT = '1'
process.env.WA_AGENT_TRANSPORT = 'browser'

const { startBrowser } = await import('./lib/browser.js')
const { handleEvent, waitForIdle } = await import('./lib/bot.js')
const store = await import('./lib/store.js')
await startBrowser(async event => {
  await handleEvent(event)
  await waitForIdle()
})
let stopping = false
async function stop() {
  if (stopping) return
  stopping = true
  store.flush()
  const { closeBrowser } = await import('./lib/browser.js')
  await closeBrowser()
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
