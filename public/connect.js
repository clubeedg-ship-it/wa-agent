let busy = false
async function refresh() {
  if (busy) return
  busy = true
  const status = document.getElementById('status')
  const qr = document.getElementById('qr')
  try {
    const response = await fetch('/api/state')
    if (!response.ok) throw new Error('Sign in to the agent dashboard and reload this page.')
    const data = await response.json()
    const session = data.session
    qr.hidden = true
    if (session.status === 'WORKING') {
      status.textContent = 'WhatsApp is connected. You can close this page.'
    } else if (session.status === 'SCAN_QR_CODE' || session.status === 'SCAN_QR') {
      const result = await fetch('/api/qr')
      const body = await result.json()
      if (!result.ok) throw new Error(body.error || 'QR code unavailable. Retrying…')
      qr.src = body.image
      qr.hidden = false
      status.textContent = 'Scan this code with WhatsApp.'
    } else {
      status.textContent = `WhatsApp status: ${session.status}. Waiting for pairing code…`
    }
  } catch (err) {
    qr.hidden = true
    status.textContent = err.message
  } finally {
    busy = false
  }
}
document.getElementById('refresh').addEventListener('click', refresh)
refresh()
setInterval(refresh, 10000)
