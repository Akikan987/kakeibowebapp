import { findDuplicateExpenses, type ExpenseDraft } from '../entries/draft.ts'
import { TYPE_EXPENSE, type Expense, type PaymentMethod } from '../types.ts'
import { gmailCardReviewDetails, gmailDateToInput, type GmailCandidate, type GmailStatus } from './gmail.ts'
import { matchSmbcPayment } from './smbc.ts'
import { financialMessageSource } from './source.ts'

// These are the common cautions displayed for all results of the respective Gmail parsers.
// Any additional caution about the content of a candidate requires individual review.
const generalCautions = {
  smbc_card: new Set(['カード利用通知は速報です。保存前に内容を確認してください。', 'メールヘッダーの確認は送信元の真正性を完全には保証しません。']),
  unknown: new Set(['AIが抽出した未確認候補です。匿名化・判定は完全ではありません。元メールと照合してください。', '差出人認証は、カード会社・銀行からの正規通知や取引の真正性まで保証するものではありません。']),
}

export const GMAIL_BATCH_LIMIT = 10

export async function gmailCandidateSources(items: GmailCandidate[]): Promise<Map<string, string>> {
  const rows = items.filter((item) => item.candidate.kind === 'card_usage')
  return new Map(await Promise.all(rows.map(async (item) => [item.id, await financialMessageSource(item.candidate)] as const)))
}

export function gmailBatchMethod(item: GmailCandidate, methods: PaymentMethod[]): PaymentMethod | undefined {
  const candidate = item.candidate
  const { provider } = candidate
  if (candidate.kind !== 'card_usage' || provider === 'smbc_bank' || !['credit', 'debit'].includes(candidate.paymentType) || !/^\d{4}$/u.test(candidate.cardLastFour) ||
      candidate.warnings.some((warning) => !generalCautions[provider].has(warning))) return undefined
  const details = gmailCardReviewDetails(candidate, candidate.merchant, String(candidate.amountYen), gmailDateToInput(candidate.purchasedAtMillis))
  if (!details || details.merchant !== candidate.merchant || details.amountYen !== candidate.amountYen || details.purchasedAtMillis !== candidate.purchasedAtMillis) return undefined
  const active = methods.filter((method) => !method.deleted)
  const recommended = matchSmbcPayment(candidate, active)
  return active.find((method) => method.id === recommended.id && method.type === candidate.paymentType && method.cardLastFour === candidate.cardLastFour)
}

export function gmailBatchDraft(item: GmailCandidate, source: string, method: PaymentMethod, category: string): ExpenseDraft {
  const { merchant, amountYen, purchasedAtMillis } = item.candidate
  if (amountYen === null || purchasedAtMillis === null) throw new Error('利用先・金額・日時を確認してください')
  return {
    editingId: null, type: TYPE_EXPENSE, title: merchant, amountYen: String(amountYen), category,
    purchasedAtMillis, paymentMethodId: method.id, cashAccountId: method.cashAccountId ?? '', source, splits: [],
  }
}

export function gmailBatchDuplicate(draft: ExpenseDraft, expenses: Expense[]): boolean {
  return expenses.some((row) => !row.deleted && row.source === draft.source) || findDuplicateExpenses(draft, expenses).length > 0
}

export function gmailBatchDuplicateIds(rows: { id: string; draft: ExpenseDraft }[], expenses: Expense[]): Set<string> {
  const pending: Expense[] = rows.map(({ id, draft }) => ({
    id, amountYen: Number(draft.amountYen), purchasedAtMillis: draft.purchasedAtMillis, paymentMethodId: draft.paymentMethodId,
    title: draft.title, category: draft.category, source: draft.source, type: draft.type, updatedAt: 0, deleted: false,
  }))
  return new Set(rows.filter(({ id, draft }) => gmailBatchDuplicate(draft, expenses) ||
    gmailBatchDuplicate(draft, pending.filter((row) => row.id !== id))).map(({ id }) => id))
}

export function sameGmailCandidate(first: GmailCandidate, second: GmailCandidate | undefined): boolean {
  if (!second || first.id !== second.id || first.createdAt !== second.createdAt) return false
  const fields = ({ candidate }: GmailCandidate) => [candidate.kind, candidate.provider, candidate.paymentType, candidate.merchant, candidate.amountYen,
    candidate.purchasedAtMillis, candidate.cardLastFour, candidate.cardNameHint, candidate.subjectHint, candidate.warnings]
  return JSON.stringify(fields(first)) === JSON.stringify(fields(second))
}

export function gmailBatchConnectionMatches(first: GmailStatus, second: GmailStatus): boolean {
  return first.connected === true && second.connected === true && !first.restricted && !second.restricted &&
    first.email === second.email && (first.trashCapable === true) === (second.trashCapable === true) &&
    (first.trashEnabled === true) === (second.trashEnabled === true) && second.lastError !== '再接続が必要です'
}

export interface GmailBatchReceipt { expenseId: string; source: string; savedAt: number }

const receiptKey = (owner: string) => `kakeibo:gmail-batch-receipts:v1:${encodeURIComponent(owner)}`

export function readGmailBatchReceipts(storage: Pick<Storage, 'getItem'>, owner: string, now = Date.now()): Map<string, GmailBatchReceipt> {
  try {
    const raw = JSON.parse(storage.getItem(receiptKey(owner)) ?? '{}') as Record<string, GmailBatchReceipt>
    return new Map(Object.entries(raw).filter(([id, receipt]) => /^[a-zA-Z0-9_-]{1,128}$/u.test(id) &&
      typeof receipt?.expenseId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/u.test(receipt.expenseId) &&
      typeof receipt.source === 'string' && /^financial-message:v1:[a-f0-9]{64}$/u.test(receipt.source) &&
      Number.isSafeInteger(receipt.savedAt) && receipt.savedAt <= now && receipt.savedAt > now - 30 * 86_400_000))
  } catch { return new Map() }
}

export function writeGmailBatchReceipt(storage: Pick<Storage, 'getItem' | 'setItem'>, owner: string, id: string, receipt: GmailBatchReceipt | null): void {
  try {
    const receipts = readGmailBatchReceipts(storage, owner)
    if (receipt) receipts.set(id, receipt)
    else receipts.delete(id)
    storage.setItem(receiptKey(owner), JSON.stringify(Object.fromEntries(receipts)))
  } catch { /* In-memory receipts remain available if browser storage is disabled. */ }
}

export async function saveGmailBatchRows(rows: { item: GmailCandidate; draft: ExpenseDraft }[], operations: {
  save: (item: GmailCandidate, draft: ExpenseDraft) => Promise<string | false>
  record: (item: GmailCandidate, receipt: GmailBatchReceipt) => void
  acknowledge: (item: GmailCandidate, receipt: GmailBatchReceipt) => Promise<void>
}) {
  let saved = 0
  let acknowledged = 0
  try {
    for (const { item, draft } of rows) {
      const expenseId = await operations.save(item, draft)
      if (!expenseId) throw new Error('保存できなかった候補があります。履歴と候補の内容を確認してください。')
      saved += 1
      const receipt = { expenseId, source: draft.source, savedAt: Date.now() }
      operations.record(item, receipt)
      await operations.acknowledge(item, receipt)
      acknowledged += 1
    }
    return { saved, acknowledged, ok: true } as const
  } catch (error) {
    return { saved, acknowledged, ok: false, error } as const
  }
}
