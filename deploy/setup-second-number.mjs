// Run inside agent2 so secrets and Docker addresses stay on the server.
const base = process.env.WAHA_BASE_URL
const key = process.env.WAHA_API_KEY
const token = process.env.WAHA_WEBHOOK_TOKEN
if (!base || !key || !token) throw new Error('WAHA URL, API key and webhook token are required')
const session = process.env.WAHA_SESSION || 'default'
const headers = { 'x-api-key': key, 'content-type': 'application/json' }
async function request(path, method = 'GET', body) {
  const response = await fetch(`${base}${path}`, {
    method, headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) {
    const error = new Error(`WAHA returned HTTP ${response.status}`)
    error.status = response.status
    throw error
  }
  return response.status === 204 ? null : response.json()
}
let ready = false
for (let attempt = 0; attempt < 60; attempt++) {
  try { await request('/api/sessions'); ready = true; break } catch (err) {
    if (err.status === 401 || err.status === 403) throw err
    await new Promise(resolve => setTimeout(resolve, 2000))
  }
}
if (!ready) throw new Error('Second WhatsApp service did not become ready; run sudo wa-agent status')
let existing
try { existing = await request(`/api/sessions/${encodeURIComponent(session)}`) } catch (err) {
  if (err.status !== 404) throw err
}
if (!existing) {
  await request('/api/sessions/', 'POST', {
    name: session,
    config: { webhooks: [{
      url: 'http://agent2:8080/waha/webhook',
      events: ['message.any', 'session.status'],
      customHeaders: [{ name: 'X-WA-Webhook-Token', value: token }],
      retries: { policy: 'exponential', delaySeconds: 2, attempts: 8 },
    }] },
  })
}
await request(`/api/sessions/${encodeURIComponent(session)}/start`, 'POST')
console.log('Second number ready for pairing at http://127.0.0.1:8081/connect.html')
