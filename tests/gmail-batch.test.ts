import assert from 'node:assert/strict'
import test from 'node:test'
import type { GmailCandidate, GmailStatus } from '../src/imports/gmail.ts'
import {
  gmailBatchConnectionMatches, gmailBatchDraft, gmailBatchDuplicateIds, gmailBatchMethod, gmailCandidateSources,
  readGmailBatchReceipts, sameGmailCandidate, saveGmailBatchRows, writeGmailBatchReceipt,
} from '../src/imports/gmailBatch.ts'
import { TYPE_EXPENSE, type Expense, type PaymentMethod } from '../src/types.ts'

const date = new Date(2026, 11, 13, 12, 4).getTime()
const item: GmailCandidate = {
  id: 'mail-1', createdAt: date + 1000,
  candidate: { kind: 'card_usage', provider: 'smbc_card', paymentType: 'credit', merchant: 'テスト書店', amountYen: 1200,
    purchasedAtMillis: date, cardLastFour: '4321', warnings: [
      'カード利用通知は速報です。保存前に内容を確認してください。', 'メールヘッダーの確認は送信元の真正性を完全には保証しません。',
    ] },
}
const card: PaymentMethod = { id: 'card-1', name: 'テストカード', type: 'credit', cardLastFour: '4321', closingDay: 15, paymentDay: 10, updatedAt: 1, deleted: false }
const source = `financial-message:v1:${'a'.repeat(64)}`
const status: GmailStatus = {
  configured: true, connected: true, email: 't***@example.com', enabled: true, restricted: false, aiEnabled: true,
  pendingCount: 2, lastCheckedAt: null, lastError: '', intervalSeconds: 900, trashCapable: true, trashEnabled: true,
}

test('complete card usage with exact evidence supports batch review despite common source cautions', async () => {
  assert.equal(gmailBatchMethod(item, [card])?.id, card.id)
  const ai = { ...item, candidate: { ...item.candidate, provider: 'unknown' as const, warnings: [
    'AIが抽出した未確認候補です。匿名化・判定は完全ではありません。元メールと照合してください。',
    '差出人認証は、カード会社・銀行からの正規通知や取引の真正性まで保証するものではありません。',
  ] } }
  assert.equal(gmailBatchMethod(ai, [card])?.id, card.id)
  const hashes = await gmailCandidateSources([item, ai])
  assert.match(hashes.get(item.id) ?? '', /^financial-message:v1:[a-f0-9]{64}$/u)
  assert.equal(gmailBatchDraft(item, source, card, '娯楽').category, '娯楽')
})

test('batch review requires exact specific card evidence and no item warnings', () => {
  const variations: Partial<GmailCandidate['candidate']>[] = [
    { kind: 'card_bill' }, { kind: 'refund' }, { amountYen: null }, { merchant: '  ' }, { purchasedAtMillis: null },
    { paymentType: 'unknown' }, { paymentType: 'debit' }, { paymentType: 'prepaid' },
    { cardLastFour: '' }, { cardLastFour: '7777' }, { warnings: ['時刻の記載がないため、日本時間の午前0時として扱っています。'] },
  ]
  for (const patch of variations) assert.equal(gmailBatchMethod({ ...item, candidate: { ...item.candidate, ...patch } }, [card]), undefined)
  assert.equal(gmailBatchMethod(item, [{ ...card, deleted: true }]), undefined)
  assert.equal(gmailBatchMethod(item, [card, { ...card, id: 'card-2' }]), undefined)
  const conflictingName = { ...item, candidate: { ...item.candidate, cardNameHint: '実物と違うカード' } }
  assert.equal(gmailBatchMethod(conflictingName, [card, { ...card, id: 'card-2', name: '実物と違うカード', cardLastFour: '7777' }]), undefined)
})

test('duplicate review finds saved fingerprints, manual records and duplicates within the selection', () => {
  const draft = gmailBatchDraft(item, source, card, '食費')
  const secondSource = `financial-message:v1:${'b'.repeat(64)}`
  const pending = [{ id: 'one', draft }, { id: 'two', draft: { ...draft, source: secondSource, purchasedAtMillis: date + 5000 } }]
  const saved: Expense = { id: 'saved', type: TYPE_EXPENSE, title: '手入力', amountYen: 1200, purchasedAtMillis: date, category: 'その他',
    paymentMethodId: card.id, source: 'manual', updatedAt: 1, deleted: false }
  assert.deepEqual([...gmailBatchDuplicateIds(pending, [])], ['one', 'two'])
  assert.deepEqual([...gmailBatchDuplicateIds(pending.slice(0, 1), [saved])], ['one'])
  assert.deepEqual([...gmailBatchDuplicateIds(pending.slice(0, 1), [{ ...saved, source, paymentMethodId: 'other-card' }])], ['one'])
  assert.equal(gmailBatchDuplicateIds(pending.slice(0, 1), [{ ...saved, deleted: true }]).size, 0)
})

test('preflight detects candidate edits and trash or account changes', () => {
  assert.equal(sameGmailCandidate(item, { ...item, candidate: { ...item.candidate } }), true)
  assert.equal(sameGmailCandidate(item, { ...item, candidate: { ...item.candidate, warnings: ['warning'] } }), false)
  assert.equal(sameGmailCandidate(item, { ...item, candidate: { ...item.candidate, amountYen: 1 } }), false)
  assert.equal(sameGmailCandidate(item, undefined), false)
  assert.equal(gmailBatchConnectionMatches(status, { ...status, pendingCount: 1 }), true)
  for (const patch of [{ trashEnabled: false }, { trashCapable: false }, { restricted: true }, { connected: false }, { email: 'other' }, { lastError: '再接続が必要です' }]) {
    assert.equal(gmailBatchConnectionMatches(status, { ...status, ...patch }), false)
  }
})

test('a Gmail acknowledgement failure keeps the saved receipt and stops before recording later rows', async () => {
  const draft = gmailBatchDraft(item, source, card, '食費')
  const rows = [item, { ...item, id: 'mail-2' }, { ...item, id: 'mail-3' }].map((row) => ({ item: row, draft }))
  const events: string[] = []
  const error = new Error('mock connection error')
  const result = await saveGmailBatchRows(rows, {
    save: async ({ id }) => { events.push(`save:${id}`); return `expense-${id}` },
    record: ({ id }, receipt) => { events.push(`record:${id}:${receipt.expenseId}`) },
    acknowledge: async ({ id }, receipt) => {
      events.push(`ack:${id}:${receipt.expenseId}`)
      if (id === 'mail-2') throw error
    },
  })
  assert.deepEqual(result, { ok: false, saved: 2, acknowledged: 1, error })
  assert.deepEqual(events, [
    'save:mail-1', 'record:mail-1:expense-mail-1', 'ack:mail-1:expense-mail-1',
    'save:mail-2', 'record:mail-2:expense-mail-2', 'ack:mail-2:expense-mail-2',
  ])
})

test('failed local save never produces a receipt or an acknowledgement', async () => {
  const result = await saveGmailBatchRows([{ item, draft: gmailBatchDraft(item, source, card, '食費') }], {
    save: async () => false,
    record: () => assert.fail('recorded a failed save'),
    acknowledge: async () => assert.fail('acknowledged a failed save'),
  })
  assert.equal(result.ok, false)
  assert.equal(result.saved, 0)
  assert.equal(result.acknowledged, 0)
})

test('saved receipt can be retried after reopening and is scoped to the local account', () => {
  const records = new Map<string, string>()
  const storage = { getItem: (key: string) => records.get(key) ?? null, setItem: (key: string, value: string) => { records.set(key, value) } }
  const savedAt = Date.now()
  const receipt = { expenseId: 'record-one', source, savedAt }
  writeGmailBatchReceipt(storage, 'first', item.id, receipt)
  assert.deepEqual(readGmailBatchReceipts(storage, 'first').get(item.id), receipt)
  assert.equal(readGmailBatchReceipts(storage, 'second').size, 0)
  assert.equal(readGmailBatchReceipts(storage, 'first', savedAt + 31 * 86_400_000).size, 0)
  writeGmailBatchReceipt(storage, 'first', item.id, null)
  assert.equal(readGmailBatchReceipts(storage, 'first').size, 0)
})
