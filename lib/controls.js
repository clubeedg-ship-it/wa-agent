import crypto from 'node:crypto'

export function positiveInt(value, fallback) {
  const n = Number(value)
  return Number.isSafeInteger(n) && n > 0 ? n : fallback
}

// Bounded, expiring counters. Reject new identities when full instead of evicting limits.
export class AbuseGuard {
  constructor({ maxUsers = 10000, minute = 10, hour = 100, daily = 100 } = {}) {
    Object.assign(this, { maxUsers, minute, hour, daily })
    this.users = new Map()
  }
  entry(id, now) {
    for (const [key, state] of this.users) {
      if (now - state.at >= 86400000) this.users.delete(key)
    }
    if (!this.users.has(id)) {
      if (this.users.size >= this.maxUsers) return null
      this.users.set(id, { at: now, minuteAt: now, hourAt: now, dayAt: now, minute: 0, hour: 0, daily: 0, texts: new Map() })
    }
    return this.users.get(id)
  }
  accept(id, text, now = Date.now(), { allowDuplicate = false } = {}) {
    const s = this.entry(id, now)
    if (!s) return false
    s.at = now
    if (now - s.minuteAt >= 60000) { s.minute = 0; s.minuteAt = now }
    if (now - s.hourAt >= 3600000) { s.hour = 0; s.hourAt = now }
    if (s.minute >= this.minute || s.hour >= this.hour) return false
    if (!allowDuplicate) {
      const hash = crypto.createHash('sha256').update(text).digest('hex')
      if (now - (s.texts.get(hash) ?? -Infinity) < 15000) return false
      s.texts.set(hash, now)
      if (s.texts.size > 20) s.texts.delete(s.texts.keys().next().value)
    }
    s.minute++; s.hour++
    return true
  }
  modelCall(id, now = Date.now()) {
    const s = this.entry(id, now)
    if (!s) return false
    if (now - s.dayAt >= 86400000) { s.daily = 0; s.dayAt = now }
    if (s.daily >= this.daily) return false
    s.daily++
    return true
  }
}

export const guard = new AbuseGuard({
  minute: positiveInt(process.env.MESSAGES_PER_MINUTE, 10),
  hour: positiveInt(process.env.MESSAGES_PER_HOUR, 100),
  daily: positiveInt(process.env.LLM_CALLS_PER_DAY, 100),
})
