export function calendarMode() {
  return bookingUrl() ? 'link' : 'none'
}

export function bookingUrl() {
  const raw = (process.env.BOOKING_LINK || '').trim()
  if (!raw) return null
  try {
    const url = new URL(raw)
    const hosts = (process.env.BOOKING_ALLOWED_HOSTS || 'calendly.com').split(',').map(host => host.trim().toLowerCase())
    if (url.protocol !== 'https:' || url.username || url.password || !hosts.includes(url.hostname)) return null
    url.searchParams.delete('name')
    return url.toString()
  } catch {
    return null
  }
}
