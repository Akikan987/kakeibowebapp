import assert from 'node:assert/strict'
import test from 'node:test'
import { PULL_THRESHOLD_PX, pullIsVertical, pullOffset } from '../src/pullToRefresh.ts'
import { syncRetryDelay } from '../src/sync/retry.ts'

test('a pull is a clearly downward movement', () => {
  assert.equal(pullIsVertical(0, 5), false)
  assert.equal(pullIsVertical(0, 20), true)
  assert.equal(pullIsVertical(30, 20), false)
  assert.equal(pullIsVertical(0, -40), false)
})

test('the indicator stays at rest for a tap and is limited for a long pull', () => {
  assert.equal(pullOffset(0), 0)
  assert.equal(pullOffset(8), 0)
  assert.ok(pullOffset(40) > pullOffset(20))
  assert.equal(pullOffset(1000), PULL_THRESHOLD_PX)
})

test('a failed sync is retried every five minutes, unsent changes every minute', () => {
  assert.equal(syncRetryDelay(false, false), null)
  assert.equal(syncRetryDelay(false, true), 5 * 60 * 1000)
  assert.equal(syncRetryDelay(true, false), 60 * 1000)
  assert.equal(syncRetryDelay(true, true), 60 * 1000)
})
