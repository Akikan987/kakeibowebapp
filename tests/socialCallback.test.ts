import assert from 'node:assert/strict'
import test from 'node:test'
import { socialFailureMessage, socialOutcome } from '../src/socialCallback.ts'

test('外部認証の戻り先は既知の結果だけを受け付ける', () => {
  for (const outcome of ['complete', 'cancelled', 'error'] as const) assert.equal(socialOutcome(`?social=${outcome}`), outcome)
  for (const search of ['', '?social=', '?social=other', '?code=x']) assert.equal(socialOutcome(search), null)
})

test('キャンセルと失敗を別の文面で知らせ、完了時は出さない', () => {
  assert.match(socialFailureMessage('cancelled'), /キャンセルしました/)
  assert.match(socialFailureMessage('error'), /もう一度お試しください/)
  assert.equal(socialFailureMessage('complete'), '')
})
