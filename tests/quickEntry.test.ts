import assert from 'node:assert/strict'
import test from 'node:test'
import { MAX_ENTRY_YEN, parseYenAmount } from '../src/entries/amount.ts'
import { changeKeypadAmount, hasNewDuplicateSplitMembers, prepareQuickEntry, switchQuickEntryType } from '../src/entries/quickEntry.ts'
import type { ExpenseDraft } from '../src/entries/draft.ts'

test('テンキーで数字・00を追加し、末尾を1桁ずつ削除する', () => {
  const amount = changeKeypadAmount(changeKeypadAmount('', '4'), '00')
  assert.equal(amount, '400')
  assert.equal(changeKeypadAmount(amount, 'backspace'), '40')
  assert.equal(changeKeypadAmount('1', 'backspace'), '')
  assert.equal(changeKeypadAmount('', 'backspace'), '')
})

test('全角と桁区切りを正規化し、連続する先頭の0をまとめる', () => {
  assert.equal(changeKeypadAmount('１，２３４', '00'), '123400')
  assert.equal(changeKeypadAmount('', '00'), '0')
  assert.equal(changeKeypadAmount('0', '7'), '7')
})

test('テンキー入力にも既存の負数と金額上限の検証が適用される', () => {
  assert.deepEqual(parseYenAmount(changeKeypadAmount('-4', '0'), MAX_ENTRY_YEN), { error: 'negative' })
  assert.deepEqual(parseYenAmount(changeKeypadAmount('20000000', '00'), MAX_ENTRY_YEN), { amount: MAX_ENTRY_YEN })
  assert.deepEqual(parseYenAmount(changeKeypadAmount('200000000', '00'), MAX_ENTRY_YEN), { error: 'limit' })
})

const split = (memberId: string, amount = '100') => ({ memberId, amount })

test('保存済みの重複行はそのまま明細を更新でき、金額変更と行数の削減もできる', () => {
  const saved = [split('a'), split('a', '200')]
  assert.equal(hasNewDuplicateSplitMembers(saved, saved), false)
  assert.equal(hasNewDuplicateSplitMembers([split('a', '150'), saved[1], split('b')], saved), false)
  assert.equal(hasNewDuplicateSplitMembers([saved[1]], saved), false)
})

test('新規と編集中の明細で、新たに増えた同じメンバーの行を検出する', () => {
  const saved = [split('a'), split('a')]
  assert.equal(hasNewDuplicateSplitMembers(saved, []), true)
  assert.equal(hasNewDuplicateSplitMembers([...saved, split('a')], saved), true)
  assert.equal(hasNewDuplicateSplitMembers([split('b'), split('b')], saved), true)
  assert.equal(hasNewDuplicateSplitMembers([split('a'), split('b')], []), false)
})

const expense: ExpenseDraft = {
  editingId: null,
  type: 'expense',
  title: '買い物',
  amountYen: '1200',
  category: '食費',
  purchasedAtMillis: 1_800_000_000_000,
  source: 'manual',
  paymentMethodId: 'debit',
  cashAccountId: 'payment-account',
  splits: [split('a')],
}

test('支出と収入で口座の選択を別々に保持し、切替時は金額・日時・割り勘を変えない', () => {
  const toIncome = switchQuickEntryType(expense, 'income', {})
  assert.ok(toIncome)
  assert.deepEqual(toIncome.changes, { type: 'income', cashAccountId: '' })
  const income = { ...expense, ...toIncome.changes, cashAccountId: 'deposit-account' }
  const toExpense = switchQuickEntryType(income, 'expense', toIncome.accounts)
  assert.ok(toExpense)
  assert.deepEqual({ ...income, ...toExpense.changes }, expense)
  assert.deepEqual(switchQuickEntryType(expense, 'income', toExpense.accounts)?.changes, {
    type: 'income', cashAccountId: 'deposit-account',
  })
})

test('Gmail・Android通知・カード決済の取り込みは支出として復元し、収入への切替を許可しない', () => {
  const financialSource = `financial-message:v1:${'a'.repeat(64)}`
  const imported = { ...expense, source: financialSource }
  for (const importKey of ['gmail:message', 'native:message', undefined]) {
    assert.equal(switchQuickEntryType(imported, 'income', {}, importKey), undefined)
    assert.equal(prepareQuickEntry({ ...imported, type: 'income' }, importKey).type, 'expense')
  }
  assert.equal(switchQuickEntryType(expense, 'income', {}, 'gmail:message'), undefined)
  assert.equal(switchQuickEntryType(expense, 'income', {}, 'native:message'), undefined)
})

test('既存の収入明細を編集しても元の種類と入金先を保持する', () => {
  const saved = { ...expense, editingId: 'saved', type: 'income', cashAccountId: 'saved-account', splits: [] }
  assert.deepEqual(prepareQuickEntry(saved), saved)
  assert.equal(switchQuickEntryType(saved, 'expense', {}), undefined)
})
