import { MAX_ENTRY_YEN, parseYenAmount } from '../entries/amount.ts'
import { financialMessageSource } from './source.ts'
import { apiFetch } from '../native/http.ts'
import type { FinancialMessageCandidate } from './smbc.ts'
import type { Account, PaymentMethod } from '../types.ts'

/** AI mode limits automatic matching, never the user's available corrections. */
export function gmailPaymentOptions(methods: PaymentMethod[]): PaymentMethod[] {
  return methods.filter((method) => !method.deleted && ['credit', 'debit', 'prepaid'].includes(method.type))
}
export function gmailPaymentTypeMismatch(candidate: FinancialMessageCandidate, method: PaymentMethod | undefined): boolean {
  return candidate.kind === 'card_usage' && !!method && candidate.paymentType !== 'unknown' && candidate.paymentType !== method.type
}

export interface GmailStatus {
  configured: boolean; connected: boolean; email: string; enabled: boolean; aiEnabled: boolean; restricted?: boolean
  pendingCount: number; lastCheckedAt: number | null; lastError: string; intervalSeconds: number; aiAvailable?: boolean
  discoveryEnabled?: boolean; discoveryAvailable?: boolean; discoveryConsentedAt?: number | null; discoverySince?: number | null
  aiDailyLimit?: number; aiUsedToday?: number; discoveryFailedCount?: number
  trashEnabled?: boolean; trashCapable?: boolean; trashPendingCount?: number; trashFailedCount?: number
}

export function gmailCheckRecovery(lastError: string | undefined): 'reconnect' | 'retry' | 'review' | null {
  // The status API returns display messages. Only known messages authorize a recovery action.
  switch (lastError) {
    case '再接続が必要です': return 'reconnect'
    case 'Gmailの確認に失敗しました。時間をおいて再試行してください': return 'retry'
    case '候補が上限です。確認・保存または破棄してください': return 'review'
    default: return null
  }
}

export type GmailAiStatusKind = 'not-connected' | 'server-setup' | 'consent-required' | 'discovery-enabled'
export interface GmailAiStatusSummary {
  kind: GmailAiStatusKind
  label: string
  description: string
  severity: 'info' | 'warning' | 'success'
}
export function gmailAiStatusSummary(status: GmailStatus | null): GmailAiStatusSummary {
  if (!status?.connected) return {
    kind: 'not-connected', label: 'Gmail未接続', severity: 'info',
    description: 'Gmailを接続した後、明細メールのAI検出に同意すると新着メールから候補を作ります。',
  }
  if (status.discoveryEnabled && status.discoveryAvailable === true && status.aiEnabled) return {
    kind: 'discovery-enabled', label: 'AI明細検出ON', severity: 'success',
    description: 'カード・銀行・電子マネーの明細メールをAIで確認します。件名と取引に関する本文を加工してOpenAIへ送信し、有効化後に届いた新着メールだけを対象にします。過去メールの一括解析はしません。',
  }
  if (status.discoveryAvailable !== true) return {
    kind: 'server-setup', label: 'AI明細検出の設定待ち', severity: 'warning',
    description: 'AI明細検出はサーバー設定待ちです。設定が完了してから、内容を確認して有効化できます。',
  }
  return {
    kind: 'consent-required', label: 'AI明細検出の同意待ち', severity: 'info',
    description: 'AI明細検出は同意待ち・自動確認待機中です。以前のAI設定がONでも、新しい同意をいただくまでメールをAI処理しません。',
  }
}
export interface GmailCandidate { id: string; candidate: FinancialMessageCandidate; createdAt: number }
export interface ReviewedGmailCandidate extends GmailCandidate { source: string }
export const GMAIL_MERCHANT_LIMIT = 160
const JST_OFFSET = 9 * 60 * 60 * 1000
export function gmailDateToInput(millis: number | null): string {
  if (millis === null || !Number.isFinite(millis) || !Number.isFinite(new Date(millis + JST_OFFSET).getTime())) return ''
  return new Date(millis + JST_OFFSET).toISOString().slice(0, 16)
}
export function gmailReviewTimestamp(original: number | null, input: string): number {
  if (original !== null && input === gmailDateToInput(original)) return original
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/u.test(input)) return Number.NaN
  const millis = Date.parse(`${input}+09:00`)
  const expanded = input.length === 16 ? `${input}:00` : input
  if (!Number.isFinite(millis) || new Date(millis + JST_OFFSET).toISOString().slice(0, 19) !== expanded) return Number.NaN
  return millis
}
export function gmailCardReviewDetails(candidate: FinancialMessageCandidate, merchantInput: string, amountInput: string, dateInput: string) {
  const merchant = merchantInput.trim()
  const { amount } = parseYenAmount(amountInput, MAX_ENTRY_YEN)
  const purchasedAtMillis = gmailReviewTimestamp(candidate.purchasedAtMillis, dateInput)
  if (candidate.kind !== 'card_usage' || !merchant || merchant.length > GMAIL_MERCHANT_LIMIT || /\p{Cc}/u.test(merchant) || amount === undefined ||
      !Number.isSafeInteger(purchasedAtMillis) || purchasedAtMillis <= 0 || !Number.isFinite(new Date(purchasedAtMillis).getTime())) return null
  return { merchant, amountYen: amount, purchasedAtMillis }
}
export const GMAIL_CONNECTIONS_URL = 'https://myaccount.google.com/connections'
export interface GmailDisconnectOutcome { disconnected: boolean; revoked: boolean; message: string }
export function gmailDisconnectOutcome(value: unknown): GmailDisconnectOutcome {
  const response = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
  const disconnected = response?.ok === true
  const revoked = disconnected && response?.revoked === true
  if (!disconnected) {
    return { disconnected: false, revoked: false, message: '家計簿側のGmail連携解除を確認できませんでした。保存済みの家計簿データは残っています。' }
  }
  return revoked
    ? { disconnected: true, revoked: true, message: '家計簿側のGmail連携とGoogle側のアクセスを解除しました。保存済みの家計簿データは残っています。' }
    : { disconnected: true, revoked: false, message: '家計簿側のGmail連携は解除しましたが、Google側のアクセスを取り消せたことを確認できませんでした。保存済みの家計簿データは残っています。' }
}
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Gmailの応答を確認できませんでした')
  return value as Record<string, unknown>
}
export function gmailCandidates(value: unknown): GmailCandidate[] {
  const items = record(value).items
  if (!Array.isArray(items) || items.length > 200) throw new Error('Gmailの候補一覧を確認できませんでした')
  const ids = new Set<string>()
  return items.map((item) => {
    const row = record(item), candidate = record(row.candidate)
    if (typeof row.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(row.id) || ids.has(row.id) ||
        !['card_usage', 'bank_notice', 'card_bill', 'prepaid_charge', 'refund', 'unsupported'].includes(String(candidate.kind)) ||
        !['smbc_card', 'smbc_bank', 'unknown'].includes(String(candidate.provider)) ||
        !['prepaid', 'debit', 'credit', 'unknown'].includes(String(candidate.paymentType)) ||
        typeof candidate.merchant !== 'string' || candidate.merchant.length > 300 ||
        (candidate.amountYen !== null && (!Number.isSafeInteger(candidate.amountYen) || Number(candidate.amountYen) < 1 || Number(candidate.amountYen) > 2_000_000_000)) ||
        (candidate.purchasedAtMillis !== null && (typeof candidate.purchasedAtMillis !== 'number' || !Number.isFinite(candidate.purchasedAtMillis) || candidate.purchasedAtMillis <= 0 || !Number.isFinite(new Date(candidate.purchasedAtMillis).getTime()))) ||
        typeof candidate.cardLastFour !== 'string' || !/^(?:[0-9]{4})?$/.test(candidate.cardLastFour) ||
        (candidate.cardNameHint !== undefined && (typeof candidate.cardNameHint !== 'string' || candidate.cardNameHint.length > 100)) ||
        (candidate.subjectHint !== undefined && (typeof candidate.subjectHint !== 'string' || candidate.subjectHint.length > 300)) ||
        !Array.isArray(candidate.warnings) || candidate.warnings.length > 20 || !candidate.warnings.every((warning) => typeof warning === 'string' && warning.length <= 500) ||
        typeof row.createdAt !== 'number' || !Number.isFinite(row.createdAt)) throw new Error('Gmailの入力候補を確認できませんでした')
    ids.add(row.id)
    return { id: row.id, createdAt: row.createdAt, candidate: candidate as unknown as FinancialMessageCandidate }
  })
}
type GmailSession = Pick<Account, 'uid' | 'token'> | null
export class GmailAccountChangedError extends Error {}
export async function gmailRequest<T>(account: GmailSession, path: string, body?: unknown): Promise<T> {
  if (!account?.uid || !account.token) throw new GmailAccountChangedError('アカウントを確認して画面を開き直してください')
  const { token, uid } = account
  const headers: Record<string, string> = { 'X-Kakeibo-Session': 'cookie', 'X-Kakeibo-Expected-Uid': uid }
  if (token !== 'cookie') headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await apiFetch(`/integrations/${path}`, {
    credentials: 'same-origin', cache: 'no-store', headers,
    method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) {
    const detail: unknown = await response.json().then(value => value?.detail).catch(() => undefined)
    if (response.status === 409 && response.headers.get('X-Kakeibo-Account-Changed') === '1') {
      throw new GmailAccountChangedError('アカウントが切り替わりました。画面を開き直してください')
    }
    let message = 'Gmail連携の操作に失敗しました'
    if (path === 'push/test' && response.status === 409) message = 'この端末の通知登録を確認できません。現在のアカウントで通知を登録・再登録してください'
    else if (/^gmail\/candidates\/[^/]+\/review$/u.test(path) && response.status === 409) message = 'この候補は別の画面で更新されました。候補一覧を更新して、もう一度確認してください'
    else if (path === 'push/test' && response.status === 502) message = '通知サービスがテスト通知を送信できませんでした。時間をおいて再試行してください'
    else if (typeof detail === 'string') message = detail.slice(0, 500)
    throw new Error(message)
  }
  return response.json() as Promise<T>
}
export const gmailCandidateAction = (account: GmailSession, id: string, action: 'dismiss' | 'imported', expenseId?: string) =>
  gmailRequest(account, `gmail/candidates/${encodeURIComponent(id)}/action`, { action, ...(action === 'imported' && expenseId ? { expenseId } : {}) })

export async function reviewGmailCandidate(account: GmailSession, id: string, purchasedAtMillis: number, expectedSource: string, corrections: { merchant?: string; amountYen?: number } = {}): Promise<ReviewedGmailCandidate> {
  if (!Number.isSafeInteger(purchasedAtMillis) || purchasedAtMillis <= 0 || !Number.isFinite(new Date(purchasedAtMillis).getTime()) || !/^financial-message:v1:[a-f0-9]{64}$/u.test(expectedSource)) {
    throw new Error('日時を確認してください')
  }
  const { merchant, amountYen } = corrections
  if (merchant !== undefined && (!merchant.trim() || merchant !== merchant.trim() || merchant.length > GMAIL_MERCHANT_LIMIT || /\p{Cc}/u.test(merchant))) throw new Error('利用先を確認してください')
  if (amountYen !== undefined && (!Number.isSafeInteger(amountYen) || amountYen < 1 || amountYen > MAX_ENTRY_YEN)) throw new Error('金額を確認してください')
  const value = record(await gmailRequest<unknown>(account, `gmail/candidates/${encodeURIComponent(id)}/review`, { purchasedAtMillis, expectedSource, merchant, amountYen }))
  if (value.id !== id || typeof value.source !== 'string' || !/^financial-message:v1:[a-f0-9]{64}$/u.test(value.source) || typeof value.createdAt !== 'number' || !Number.isFinite(value.createdAt)) {
    throw new Error('更新後のGmail候補を確認できませんでした。候補一覧を更新してください')
  }
  const [validated] = gmailCandidates({ items: [{ id: value.id, createdAt: value.createdAt, candidate: value.candidate }] })
  if (!validated || validated.candidate.kind !== 'card_usage' || validated.candidate.purchasedAtMillis !== purchasedAtMillis ||
      (merchant !== undefined && validated.candidate.merchant !== merchant) ||
      (amountYen !== undefined && validated.candidate.amountYen !== amountYen) ||
      await financialMessageSource(validated.candidate) !== value.source) {
    throw new Error('更新後のGmail候補を確認できませんでした。候補一覧を更新してください')
  }
  return { ...validated, source: value.source }
}

export async function sendPushTest(account: GmailSession, endpoint: string, deviceId: string): Promise<void> {
  const value = await gmailRequest<unknown>(account, 'push/test', { endpoint, deviceId })
  if (!value || typeof value !== 'object' || (value as { ok?: unknown }).ok !== true || (value as { accepted?: unknown }).accepted !== true) {
    throw new Error('テスト通知の受付を確認できませんでした')
  }
}

export type GmailOpenReason = 'candidates' | 'connected' | 'error' | 'complete'
export function gmailOpenReason(search: string): GmailOpenReason | null {
  const value = new URLSearchParams(search).get('gmail')
  return value === 'candidates' || value === 'connected' || value === 'error' || value === 'complete' ? value : null
}
/** Share the same completion promise during StrictMode effect replay; retries must be explicit. */
export function createGmailCompletion() {
  const attempts = new Map<string, Promise<unknown>>()
  return (owner: string, token: string, attempt = 0) => {
    if (!owner || !token) return Promise.reject(new Error('連携を開始した家計簿アカウントでログインしてください'))
    const key = `${owner}:${attempt}`
    const existing = attempts.get(key)
    if (existing) return existing
    const pending = gmailRequest({ token, uid: owner }, 'gmail/complete', {})
    attempts.set(key, pending)
    return pending
  }
}
export const GMAIL_COMPLETION_KEY = 'kakeibo:gmail-completion-pending'
export function gmailCompletionPending(search: string, storage: Pick<Storage, 'getItem' | 'setItem'>): boolean {
  const pending = gmailOpenReason(search) === 'complete'
  try {
    if (pending) storage.setItem(GMAIL_COMPLETION_KEY, '1')
    return pending || storage.getItem(GMAIL_COMPLETION_KEY) === '1'
  } catch { return pending }
}
export function googleAuthorizationUrl(raw: string): string {
  const url = new URL(raw)
  if (url.origin !== 'https://accounts.google.com' || url.username || url.password || !url.pathname.startsWith('/o/oauth2/')) throw new Error('Googleの認証URLを確認できませんでした')
  return url.href
}
export function pushApplicationKey(encoded: string): Uint8Array<ArrayBuffer> {
  if (!/^[a-zA-Z0-9_-]{87}$/.test(encoded)) throw new Error('通知の公開鍵を確認できませんでした')
  const decoded = atob(encoded.replace(/-/g, '+').replace(/_/g, '/') + '=')
  const bytes = Uint8Array.from(decoded, (value) => value.charCodeAt(0))
  if (bytes.length !== 65 || bytes[0] !== 4) throw new Error('通知の公開鍵を確認できませんでした')
  return bytes
}
export const PUSH_DEVICE_KEY = 'kakeibo:push-device-v1'
export function pushDeviceId(storage: Pick<Storage, 'getItem' | 'setItem'>): string {
  const old = storage.getItem(PUSH_DEVICE_KEY)
  if (old && /^[a-zA-Z0-9_-]{16,80}$/.test(old)) return old
  const id = crypto.randomUUID()
  storage.setItem(PUSH_DEVICE_KEY, id)
  return id
}
