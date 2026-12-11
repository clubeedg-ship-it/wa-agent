import test from 'node:test'
import assert from 'node:assert/strict'
import { AbuseGuard } from '../lib/controls.js'

test('message limits, duplicate suppression, expiry and capacity', () => {
  const guard = new AbuseGuard({ minute: 2, maxUsers: 1 })
  assert.equal(guard.accept('a', 'hello', 0), true)
  assert.equal(guard.accept('a', 'hello', 1), false)
  assert.equal(guard.accept('a', 'next', 2), true)
  assert.equal(guard.accept('a', 'third', 3), false)
  assert.equal(guard.accept('b', 'hello', 4), false)
  assert.equal(guard.accept('a', 'third', 60001), true)
  assert.equal(guard.accept('b', 'hello', 86460002), true)
  assert.equal(guard.accept('b', 'hello', 86460003), false)
  assert.equal(guard.accept('b', 'hello', 86460004, { allowDuplicate: true }), true)
})

test('each model round consumes a daily allowance', () => {
  const guard = new AbuseGuard({ daily: 2 })
  assert.equal(guard.modelCall('a', 0), true)
  assert.equal(guard.modelCall('a', 1), true)
  assert.equal(guard.modelCall('a', 2), false)
  assert.equal(guard.modelCall('a', 86400001), true)
})
