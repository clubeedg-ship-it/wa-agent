export function calendarMode() {
  return process.env.BOOKING_LINK ? 'link' : 'none'
}

export function bookingUrl(name) {
  const raw = (process.env.BOOKING_LINK || '').trim()
  if (!raw) return null
  try {
    const url = new URL(raw)
    if (name) url.searchParams.set('name', String(name).slice(0, 120))
    return url.toString()
  } catch {
    return raw
  }
}
