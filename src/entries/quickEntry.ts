import { normalizeYenInput } from './amount.ts'
import type { DraftSplit, ExpenseDraft } from './draft.ts'
import { TYPE_EXPENSE, TYPE_INCOME } from '../types.ts'

export const quickEntryKeys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', 'backspace'] as const
type QuickEntryKey = (typeof quickEntryKeys)[number]

export function changeKeypadAmount(value: string, key: QuickEntryKey) {
  const current = normalizeYenInput(value).trim()
  if (key === 'backspace') return current.slice(0, -1)
  return (current + key).replace(/^0+(?=\d)/, '')
}

type EntryType = typeof TYPE_EXPENSE | typeof TYPE_INCOME
export type QuickEntryAccounts = Partial<Record<EntryType, string>>

export function isPaymentEntry(source: string, importKey = '') {
  return source.startsWith('financial-message:v1:') || importKey.startsWith('gmail:') || importKey.startsWith('native:')
}

export function prepareQuickEntry(entry: ExpenseDraft, importKey?: string): ExpenseDraft {
  if (!entry.type || (!entry.editingId && isPaymentEntry(entry.source, importKey))) {
    return { ...entry, type: TYPE_EXPENSE }
  }
  return entry
}

export function switchQuickEntryType(entry: ExpenseDraft, type: EntryType, accounts: QuickEntryAccounts, importKey?: string) {
  if (entry.editingId || type === entry.type || isPaymentEntry(entry.source, importKey)) return undefined
  return {
    changes: { type, cashAccountId: accounts[type] ?? (type === TYPE_INCOME ? '' : undefined) },
    accounts: { ...accounts, [entry.type]: entry.cashAccountId },
  }
}

type SplitMember = Pick<DraftSplit, 'memberId'>

export function hasNewDuplicateSplitMembers(splits: readonly SplitMember[], savedSplits: readonly SplitMember[]) {
  const remainingRowsPerMember = new Map<string, number>()
  for (const { memberId } of savedSplits) {
    remainingRowsPerMember.set(memberId, (remainingRowsPerMember.get(memberId) ?? 0) + 1)
  }

  // An existing member keeps the number of rows already saved for this expense.
  return splits.some(({ memberId }) => {
    const remaining = remainingRowsPerMember.get(memberId) ?? 1
    remainingRowsPerMember.set(memberId, remaining - 1)
    return remaining === 0
  })
}
