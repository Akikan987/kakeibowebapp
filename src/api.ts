import { apiFetch } from './native/http.ts'
import type { AccountDeletionResult } from './accountDeletionNotice.ts'
import { normalizePaymentNetworks } from './paymentNetworks.ts'
import { readReceiptItems } from './receiptItems.ts'
import type { CreationOptionsJSON, RequestOptionsJSON } from './passkeys.ts'
import type {
  Account,
  CashAccount, AccountTransfer, ExpenseRefund, SplitInvitation,
  Budget,
  CardStatement,
  CardStatementStatus,
  Category,
  Expense,
  ExpenseSplit,
  Member,
  PaymentMethod,
  PaymentType,
  PrepaidCharge,
  RecurringTemplate,
  Settlement,
} from './types'
import { PAYMENT_TYPES } from './types.ts'
import type { SyncResult, SyncTables } from './sync/types'

/** 同一オリジンのサーバー（FastAPI）を使う */
const BASE = ''

export class ApiError extends Error {
  status: number
  detail: string
  constructor(status: number, detail: string) {
    super(detail || `HTTP ${status}`)
    this.status = status
    this.detail = detail
  }
}

async function request<T>(
  path: string,
  options: { method?: string; body?: unknown; token?: string; expectedUid?: string } = {},
): Promise<T> {
  const headers: Record<string, string> = {}
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  headers['X-Kakeibo-Session'] = 'cookie'
  if (options.expectedUid) headers['X-Kakeibo-Expected-Uid'] = options.expectedUid
  headers['X-Kakeibo-Registration'] = 'email-v1'
  if (options.token && options.token !== 'cookie') headers['Authorization'] = `Bearer ${options.token}`

  const res = await apiFetch(BASE + path, {
    method: options.method ?? 'GET',
    headers,
    credentials: 'same-origin',
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  })

  if (!res.ok) {
    let detail = ''
    try {
      const j = await res.json()
      detail = typeof j?.detail === 'string' ? j.detail : JSON.stringify(j)
    } catch {
      detail = await res.text().catch(() => '')
    }
    throw new ApiError(res.status, detail)
  }
  return (await res.json()) as T
}

const nativePushPath = '/integrations/native-push'

export const nativePushStatus = (token: string, uid: string, deviceId: string) => {
  const query = new URLSearchParams({ expectedUid: uid })
  if (deviceId) query.set('deviceId', deviceId)
  return request<{ configured: boolean; allowed: boolean; connected: boolean; discoveryEnabled: boolean; registered: boolean; registrationId: string }>(
    `${nativePushPath}/status?${query}`, { token })
}

export const registerNativePush = (token: string, body: { expectedUid: string; deviceId: string; token: string; expectedRegistrationId?: string }) =>
  request<{ ok: boolean; registrationId: string }>(`${nativePushPath}/subscription`, { method: 'PUT', token, body })

export const unregisterNativePush = (token: string, uid: string, deviceId: string) =>
  request<{ ok: boolean }>(`${nativePushPath}/subscription/${encodeURIComponent(deviceId)}?expectedUid=${encodeURIComponent(uid)}`, { method: 'DELETE', token })

// ---------------- 認証 ----------------

interface AuthRaw {
  token: string
  uid: string
  nickname: string
  email: string
  phone: string
  avatar_data_url?: string
  email_verified?: boolean
}

const toAccount = (r: AuthRaw): Account => ({
  token: r.token,
  uid: r.uid,
  nickname: r.nickname,
  email: r.email,
  phone: r.phone,
  avatarDataUrl: r.avatar_data_url ?? '',
  ...(typeof r.email_verified === 'boolean' ? { emailVerified: r.email_verified } : {}),
})

export interface EmailVerificationChallenge {
  status: 'verification_required'
  verification_id: string
  email: string
  expires_at: number
}

const toProfile = (profile: Omit<AuthRaw, 'token'>) => ({
  nickname: profile.nickname,
  email: profile.email,
  avatarDataUrl: profile.avatar_data_url ?? '',
  ...(typeof profile.email_verified === 'boolean' ? { emailVerified: profile.email_verified } : {}),
})

export type SocialProviderId = 'google' | 'line' | 'kakao' | 'x' | 'tomokabu'
export interface SocialProvider { id: SocialProviderId; name: string; enabled: boolean }
export const apiSocialProviders = () => request<{ providers: SocialProvider[] }>('/auth/social/providers')
export const apiSocialConnections = (token: string) => request<{ linked: SocialProviderId[] }>('/auth/social/connections', { token })
export const apiSocialStart = (provider: SocialProviderId, token?: string, password = '') =>
  request<{ url: string }>(`/auth/social/${provider}/start`, { method: 'POST', token, body: { link: Boolean(token), current_password: password } })
export const apiSocialUnlink = (provider: SocialProviderId, token: string, password: string) =>
  request<{ ok: boolean }>(`/auth/social/${provider}/connection`, { method: 'DELETE', token, body: { current_password: password } })
export const apiSocialCancel = () => request<{ ok: boolean }>('/auth/social/cancel', { method: 'POST', body: {} })
/** Name and verified email the service shared for a first sign-up; either can be empty. */
export interface SocialSignupProfile { nickname: string; email: string }
export interface MfaChallenge { status: 'mfa_required'; challenge: string }

export const apiSocialComplete = async (token?: string, supportsMfa = false) => {
  const response = await request<
    { status: 'authenticated'; account: AuthRaw } | { status: 'signup'; provider: SocialProviderId; profile?: SocialSignupProfile } | { status: 'linked' } | MfaChallenge
  >('/auth/social/complete', { method: 'POST', token, body: supportsMfa ? { supports_mfa: true } : {} })
  return response.status === 'authenticated' ? { status: 'authenticated' as const, account: toAccount(response.account) } : response
}
/** An email address the service already verified creates the account at once; any other needs a mailed code. */
export const apiSocialRegister = async (email: string, nickname: string, password: string) => {
  const response = await request<RegistrationChallenge | { status: 'authenticated'; account: AuthRaw }>(
    '/auth/social/register', { method: 'POST', body: { email, nickname, password } })
  return response.status === 'authenticated' ? { status: 'authenticated' as const, account: toAccount(response.account) } : response
}

export interface RegistrationChallenge {
  status: 'verification_required'
  verification_id: string
}

export const apiRegister = async (
  email: string,
  nickname: string,
  password: string,
): Promise<RegistrationChallenge> =>
  request<RegistrationChallenge>('/auth/register', {
    method: 'POST',
    body: { email, nickname, password },
  })

export const apiConfirmRegistration = async (verificationId: string, code: string): Promise<Account> =>
  toAccount(await request<AuthRaw>('/auth/register/confirm', {
    method: 'POST',
    body: { verification_id: verificationId, code },
  }))

export function apiLogin(identifier: string, password: string): Promise<Account>
export function apiLogin(identifier: string, password: string, supportsMfa: true): Promise<Account | MfaChallenge>
export async function apiLogin(identifier: string, password: string, supportsMfa = false): Promise<Account | MfaChallenge> {
  const result = await request<AuthRaw | MfaChallenge>('/auth/login', {
    method: 'POST',
    body: supportsMfa ? { identifier, password, supports_mfa: true } : { identifier, password },
  })
  return 'status' in result ? result : toAccount(result)
}

export const apiCompleteMfa = async (challenge: string, code: string) =>
  toAccount(await request<AuthRaw>('/auth/mfa/complete', { method: 'POST', body: { challenge, code } }))

export interface SecurityStatus {
  passkeys: { id: string; name: string; created_at: number }[]
  totp_enabled: boolean
  totp_available: boolean
}

export const apiSecurityStatus = (token: string) => request<SecurityStatus>('/auth/security', { token })

export const apiPasskeyOptions = (token: string, password: string, code?: string) =>
  request<{ challenge: string; options: CreationOptionsJSON }>('/auth/security/passkeys/options', { method: 'POST', token, body: { password, code } })

export const apiVerifyPasskey = (token: string, challenge: string, credential: Record<string, unknown>, name: string) =>
  request<{ ok: boolean }>('/auth/security/passkeys/verify', { method: 'POST', token, body: { challenge, credential, name } })

export const apiRemovePasskey = (token: string, id: string, password: string, code?: string) =>
  request<{ ok: boolean }>('/auth/security/passkeys/remove', { method: 'POST', token, body: { id, password, code } })

export const apiPasskeyLoginOptions = () =>
  request<{ challenge: string; options: RequestOptionsJSON }>('/auth/security/passkeys/login/options', { method: 'POST', body: {} })

export const apiCompletePasskeyLogin = async (challenge: string, credential: Record<string, unknown>) =>
  toAccount(await request<AuthRaw>('/auth/security/passkeys/login/verify', { method: 'POST', body: { challenge, credential } }))

export const apiTotpOptions = (token: string, password: string) =>
  request<{ challenge: string; secret: string; qr_data_url: string }>('/auth/security/totp/options', { method: 'POST', token, body: { password } })

export const apiEnableTotp = (token: string, challenge: string, code: string) =>
  request<{ recovery_codes: string[] }>('/auth/security/totp/enable', { method: 'POST', token, body: { challenge, code } })

export const apiDisableTotp = (token: string, password: string, code: string) =>
  request<{ ok: boolean }>('/auth/security/totp/disable', { method: 'POST', token, body: { password, code } })

/** Upgrade a previously saved bearer token to the HttpOnly-cookie session. */
export const apiUpgradeSession = async (legacyToken: string): Promise<Account> =>
  toAccount(await request<AuthRaw>('/auth/session', {
    method: 'POST',
    token: legacyToken,
    body: { mode: 'cookie' },
  }))

export const apiRequestReset = (email: string) =>
  request<{ ok: boolean }>('/auth/request-reset', {
    method: 'POST',
    body: { email },
  })

export const apiResetPassword = (
  email: string,
  code: string,
  newPassword: string,
) =>
  request<{ ok: boolean }>('/auth/reset-password', {
    method: 'POST',
    body: { email, code, new_password: newPassword },
  })

export const apiLogout = (token: string, expectedUid?: string) =>
  request<{ ok: boolean }>('/auth/logout', { method: 'POST', token, expectedUid })

export const apiLogoutAll = (token: string, expectedUid?: string) =>
  request<{ ok: boolean }>('/auth/logout-all', { method: 'POST', token, expectedUid })

export const apiDeleteAccount = (token: string, currentPassword: string, expectedUid?: string, code = '') =>
  request<AccountDeletionResult>('/auth/account', {
    method: 'DELETE',
    token, expectedUid,
    body: { current_password: currentPassword, code },
  })

/** The server answers in Japanese when the second factor is missing or wrong. */
export function identityProblem(err: unknown): string | null {
  if (!(err instanceof ApiError) || (err.status !== 401 && err.status !== 403)) return null
  if (err.detail === 'invalid credentials') return '現在のパスワードが違います'
  return /認証/.test(err.detail) ? err.detail : null
}

export const apiUpdateAvatar = async (token: string, avatarDataUrl: string) => {
  const profile = await request<AuthRaw>('/auth/profile/avatar', {
    method: 'PUT',
    token,
    body: { avatar_data_url: avatarDataUrl },
  })
  return profile.avatar_data_url ?? ''
}

export const apiUpdateNickname = async (token: string, nickname: string) => {
  const profile = await request<AuthRaw>('/auth/profile', {
    method: 'PATCH',
    token,
    body: { nickname },
  })
  return toProfile(profile)
}

/** Read the current profile, including verification state, for a saved cookie session. */
export const apiReadProfile = async (token: string) => {
  const profile = await request<Omit<AuthRaw, 'token'>>('/auth/profile', { token })
  return toProfile(profile)
}

export const apiRequestCurrentEmailVerification = (token: string) =>
  request<EmailVerificationChallenge>('/auth/profile/email/verification/request', {
    method: 'POST', token, body: {},
  })

export const apiConfirmCurrentEmailVerification = async (token: string, verificationId: string, code: string) => {
  const profile = await request<Omit<AuthRaw, 'token'>>('/auth/profile/email/verification/confirm', {
    method: 'POST', token, body: { verification_id: verificationId, code },
  })
  return toProfile(profile)
}

export const apiRequestEmailChange = (
  token: string,
  newEmail: string,
  currentPassword: string,
  code = '',
) =>
  request<{ ok: boolean }>('/auth/profile/email/request', {
    method: 'POST',
    token,
    body: { new_email: newEmail, current_password: currentPassword, code },
  })

export const apiConfirmEmailChange = async (token: string, code: string) => {
  const profile = await request<AuthRaw>('/auth/profile/email/confirm', {
    method: 'POST',
    token,
    body: { code },
  })
  return toProfile(profile)
}

export const apiSearchUser = (token: string, nickname: string) =>
  request<{ found: boolean; uid: string; nickname: string }>(
    `/users/search?nickname=${encodeURIComponent(nickname)}`,
    { token },
  )

// ---------------- 同期（snake_case 変換） ----------------

type Raw = Record<string, unknown>

const baseOut = (r: { id: string; updatedAt: number; deleted: boolean }) => ({
  id: r.id,
  updated_at: r.updatedAt,
  deleted: r.deleted,
})

const baseIn = (r: Raw) => ({
  id: String(r.id),
  updatedAt: Number(r.updated_at ?? 0),
  deleted: Boolean(r.deleted),
})

const expenseOut = (e: Expense): Raw => ({
  cash_account_id: e.cashAccountId ?? '',
  ...baseOut(e),
  title: e.title,
  amount_yen: e.amountYen,
  purchased_at_millis: e.purchasedAtMillis,
  category: e.category,
  source: e.source,
  type: e.type,
  payment_method_id: e.paymentMethodId,
})
const expenseIn = (r: Raw): Expense => ({
  cashAccountId: String(r.cash_account_id ?? ''),
  ...baseIn(r),
  title: String(r.title ?? ''),
  amountYen: Number(r.amount_yen ?? 0),
  purchasedAtMillis: Number(r.purchased_at_millis ?? 0),
  category: String(r.category ?? 'その他'),
  source: String(r.source ?? 'manual'),
  type: String(r.type ?? 'expense'),
  paymentMethodId: String(r.payment_method_id ?? ''),
})

const memberOut = (m: Member): Raw => ({
  ...baseOut(m),
  name: m.name,
  linked_uid: m.linkedUid,
})
const memberIn = (r: Raw): Member => ({
  ...baseIn(r),
  name: String(r.name ?? ''),
  linkedUid: String(r.linked_uid ?? ''),
})

const categoryOut = (c: Category): Raw => ({
  ...baseOut(c),
  name: c.name,
  position: c.position,
})
const categoryIn = (r: Raw): Category => ({
  ...baseIn(r),
  name: String(r.name ?? ''),
  position: Number(r.position ?? 0),
})

const splitOut = (s: ExpenseSplit): Raw => ({
  ...baseOut(s),
  expense_id: s.expenseId,
  member_id: s.memberId,
  amount_yen: s.amountYen,
})
const splitIn = (r: Raw): ExpenseSplit => ({
  ...baseIn(r),
  expenseId: String(r.expense_id ?? ''),
  memberId: String(r.member_id ?? ''),
  amountYen: Number(r.amount_yen ?? 0),
})

const settlementOut = (s: Settlement): Raw => ({
  ...baseOut(s),
  member_id: s.memberId,
  amount_yen: s.amountYen,
  date_millis: s.dateMillis,
  ...(s.cashAccountId !== undefined ? { cash_account_id: s.cashAccountId } : {}),
})
const settlementIn = (r: Raw): Settlement => ({
  ...baseIn(r),
  memberId: String(r.member_id ?? ''),
  amountYen: Number(r.amount_yen ?? 0),
  dateMillis: Number(r.date_millis ?? 0),
  ...(r.cash_account_id !== undefined ? { cashAccountId: String(r.cash_account_id ?? '') } : {}),
})

const paymentTypeIn = (value: unknown): PaymentType => {
  const type = String(value ?? 'other')
  return PAYMENT_TYPES.includes(type as PaymentType)
    ? (type as PaymentType)
    : 'other'
}

const paymentMethodOut = (m: PaymentMethod): Raw => ({
  cash_account_id: m.cashAccountId ?? '',
  ...baseOut(m),
  name: m.name,
  type: m.type,
  closing_day: m.closingDay,
  payment_day: m.paymentDay,
  ...(m.cardLastFour !== undefined ? { card_last_four: m.cardLastFour } : {}),
  ...(m.paymentNetworks !== undefined ? { payment_networks: normalizePaymentNetworks(m.paymentNetworks), payment_networks_complete: m.paymentNetworksKnown === true } : {}),
})
const paymentMethodIn = (r: Raw): PaymentMethod => ({
  cashAccountId: String(r.cash_account_id ?? ''),
  ...baseIn(r),
  name: String(r.name ?? ''),
  type: paymentTypeIn(r.type),
  closingDay: Number(r.closing_day ?? 0),
  paymentDay: Number(r.payment_day ?? 0),
  cardLastFour: String(r.card_last_four ?? ''),
  paymentNetworks: normalizePaymentNetworks(r.payment_networks),
  paymentNetworksKnown: Array.isArray(r.payment_networks),
})

const prepaidChargeOut = (c: PrepaidCharge): Raw => ({
  cash_account_id: c.cashAccountId ?? '',
  ...baseOut(c),
  prepaid_method_id: c.prepaidMethodId,
  funding_method_id: c.fundingMethodId,
  amount_yen: c.amountYen,
  charged_at_millis: c.chargedAtMillis,
  note: c.note,
})
const prepaidChargeIn = (r: Raw): PrepaidCharge => ({
  cashAccountId: String(r.cash_account_id ?? ''),
  ...baseIn(r),
  prepaidMethodId: String(r.prepaid_method_id ?? ''),
  fundingMethodId: String(r.funding_method_id ?? ''),
  amountYen: Number(r.amount_yen ?? 0),
  chargedAtMillis: Number(r.charged_at_millis ?? 0),
  note: String(r.note ?? ''),
})

const recurringTemplateOut = (r: RecurringTemplate): Raw => ({
  ...baseOut(r),
  title: r.title,
  amount_yen: r.amountYen,
  category: r.category,
  type: r.type,
  payment_method_id: r.paymentMethodId,
  day_of_month: r.dayOfMonth,
  active: r.active,
  ...(r.autoPostFromMillis !== undefined ? { auto_post_from_millis: r.autoPostFromMillis } : {}),
})
const recurringTemplateIn = (r: Raw): RecurringTemplate => ({
  ...baseIn(r),
  title: String(r.title ?? ''),
  amountYen: Number(r.amount_yen ?? 0),
  category: String(r.category ?? 'その他'),
  type: String(r.type ?? 'expense'),
  paymentMethodId: String(r.payment_method_id ?? ''),
  dayOfMonth: Number(r.day_of_month ?? 1),
  active: Boolean(r.active),
  autoPostFromMillis: Number(r.auto_post_from_millis ?? 0),
})

const budgetOut = (b: Budget): Raw => ({
  ...baseOut(b),
  month_key: b.monthKey,
  category: b.category,
  amount_yen: b.amountYen,
})
const budgetIn = (r: Raw): Budget => ({
  ...baseIn(r),
  monthKey: String(r.month_key ?? ''),
  category: String(r.category ?? ''),
  amountYen: Number(r.amount_yen ?? 0),
})

const statementStatusIn = (value: unknown): CardStatementStatus =>
  value === 'paid' ? 'paid' : 'confirmed'
const cardStatementOut = (s: CardStatement): Raw => ({
  cash_account_id: s.cashAccountId ?? '', paid_at_millis: s.paidAtMillis ?? 0,
  ...baseOut(s),
  payment_method_id: s.paymentMethodId,
  withdrawal_at_millis: s.withdrawalAtMillis,
  actual_amount_yen: s.actualAmountYen,
  status: s.status,
  note: s.note,
})
const cardStatementIn = (r: Raw): CardStatement => ({
  cashAccountId: String(r.cash_account_id ?? ''), paidAtMillis: Number(r.paid_at_millis ?? 0),
  ...baseIn(r),
  paymentMethodId: String(r.payment_method_id ?? ''),
  withdrawalAtMillis: Number(r.withdrawal_at_millis ?? 0),
  actualAmountYen: Number(r.actual_amount_yen ?? 0),
  status: statementStatusIn(r.status),
  note: String(r.note ?? ''),
})

const cashAccountOut = (r: CashAccount): Raw => ({ ...baseOut(r), name: r.name, kind: r.kind, opening_balance_yen: r.openingBalanceYen, opened_at_millis: r.openedAtMillis })
const cashAccountIn = (r: Raw): CashAccount => ({ ...baseIn(r), name: String(r.name ?? ''), kind: r.kind === 'wallet' ? 'wallet' : r.kind === 'other' ? 'other' : 'bank', openingBalanceYen: Number(r.opening_balance_yen ?? 0), openedAtMillis: Number(r.opened_at_millis ?? 0) })
const transferOut = (r: AccountTransfer): Raw => ({ ...baseOut(r), from_account_id: r.fromAccountId, to_account_id: r.toAccountId, amount_yen: r.amountYen, transferred_at_millis: r.transferredAtMillis, note: r.note })
const transferIn = (r: Raw): AccountTransfer => ({ ...baseIn(r), fromAccountId: String(r.from_account_id ?? ''), toAccountId: String(r.to_account_id ?? ''), amountYen: Number(r.amount_yen ?? 0), transferredAtMillis: Number(r.transferred_at_millis ?? 0), note: String(r.note ?? '') })
const refundOut = (r: ExpenseRefund): Raw => ({ ...baseOut(r), expense_id: r.expenseId, amount_yen: r.amountYen, refunded_at_millis: r.refundedAtMillis, category: r.category, payment_method_id: r.paymentMethodId, cash_account_id: r.cashAccountId, card_withdrawal_at_millis: r.cardWithdrawalAtMillis, note: r.note })
const refundIn = (r: Raw): ExpenseRefund => ({ ...baseIn(r), expenseId: String(r.expense_id ?? ''), amountYen: Number(r.amount_yen ?? 0), refundedAtMillis: Number(r.refunded_at_millis ?? 0), category: String(r.category ?? 'その他'), paymentMethodId: String(r.payment_method_id ?? ''), cashAccountId: String(r.cash_account_id ?? ''), cardWithdrawalAtMillis: Number(r.card_withdrawal_at_millis ?? 0), note: String(r.note ?? '') })

export const apiInviteMember = (token: string, memberId: string, nickname: string) => request('/users/invitations', { token, method: 'POST', body: { member_id: memberId, nickname } })
export const apiInvitationAction = (token: string, id: string, action: 'accept' | 'reject' | 'revoke') => request(`/users/invitations/${encodeURIComponent(id)}`, { token, method: 'POST', body: { action } })

export async function apiSync(
  token: string,
  since: number,
  local: SyncTables,
  expectedUid = '',
  settlementAccountsVerified = false,
  cursor = '',
): Promise<SyncResult> {
  const linked = local.settlements.some(row => !row.deleted && row.cashAccountId)
  const checkSupport = (res: Raw) => {
    if (linked && res.settlement_accounts_version !== 1) {
      throw new ApiError(409, '割り勘の受取口座に対応したサーバーへの更新が必要です。端末の記録は保持しています')
    }
  }
  // A guest ledger may already contain linked receipts on first login.
  // Do not send linked records to an older server that would silently drop the destination.
  if (linked && !settlementAccountsVerified) {
    checkSupport(await request<Raw>('/sync', { method: 'POST', token, body: {
      since: Number.MAX_SAFE_INTEGER, expected_uid: expectedUid, changes: {},
    } }))
  }
  const body = {
    since,
    expected_uid: expectedUid,
    // Do not echo records this request already carries. Servers without these
    // optional fields ignore them and answer in full, which is always safe.
    omit_unchanged: true,
    cursor,
    payment_networks_version: 2,
    changes: {
      cash_accounts: local.cashAccounts.map(cashAccountOut),
      account_transfers: local.accountTransfers.map(transferOut),
      expense_refunds: local.expenseRefunds.map(refundOut),
      expenses: local.expenses.map(expenseOut),
      members: local.members.map(memberOut),
      categories: local.categories.map(categoryOut),
      expense_splits: local.expenseSplits.map(splitOut),
      settlements: local.settlements.map(settlementOut),
      payment_methods: local.paymentMethods.map(paymentMethodOut),
      prepaid_charges: local.prepaidCharges.map(prepaidChargeOut),
      recurring_templates: local.recurringTemplates.map(recurringTemplateOut),
      budgets: local.budgets.map(budgetOut),
      card_statements: local.cardStatements.map(cardStatementOut),
    },
  }
  const res = await request<Raw>('/sync', { method: 'POST', body, token })
  checkSupport(res)
  const ch = (res.changes ?? {}) as Record<string, Raw[]>
  if ((local.cashAccounts.length || local.accountTransfers.length || local.expenseRefunds.length) &&
    ['cash_accounts', 'account_transfers', 'expense_refunds'].some((table) => !Array.isArray(ch[table]))) {
    throw new ApiError(409, '口座・振替・返金に対応したサーバーへの更新が必要です。端末の記録は保持しています')
  }
  const debts = ((res.debts ?? []) as Raw[]).map((d) => ({
    ownerUid: String(d.owner_uid ?? ''),
    ownerNickname: String(d.owner_nickname ?? ''),
    charged: Number(d.charged ?? 0),
    settled: Number(d.settled ?? 0),
    remaining: Number(d.remaining ?? 0),
  }))
  return {
    serverTime: Number(res.server_time ?? 0),
    cursor: typeof res.cursor === 'string' ? res.cursor : '',
    full: res.full !== false,
    settlementAccountsSupported: res.settlement_accounts_version === 1,
    notices: ((res.notices ?? []) as unknown[]).map(String),
    invitations: ((res.invitations ?? []) as Raw[]).map((r): SplitInvitation => ({ id: String(r.id), memberId: String(r.member_id), direction: r.direction === 'incoming' ? 'incoming' : 'outgoing', nickname: String(r.nickname), status: r.status as SplitInvitation['status'], legacy: r.legacy === true, updatedAt: Number(r.updated_at) })),
    changes: {
      cashAccounts: (ch.cash_accounts ?? []).map(cashAccountIn),
      accountTransfers: (ch.account_transfers ?? []).map(transferIn),
      expenseRefunds: (ch.expense_refunds ?? []).map(refundIn),
      expenses: (ch.expenses ?? []).map(expenseIn),
      members: (ch.members ?? []).map(memberIn),
      categories: (ch.categories ?? []).map(categoryIn),
      expenseSplits: (ch.expense_splits ?? []).map(splitIn),
      settlements: (ch.settlements ?? []).map(settlementIn),
      paymentMethods: (ch.payment_methods ?? []).map(paymentMethodIn),
      prepaidCharges: (ch.prepaid_charges ?? []).map(prepaidChargeIn),
      recurringTemplates: (ch.recurring_templates ?? []).map(recurringTemplateIn),
      budgets: (ch.budgets ?? []).map(budgetIn),
      cardStatements: (ch.card_statements ?? []).map(cardStatementIn),
    },
    debts,
  }
}

// ---------------- レシートOCR ----------------

export interface OcrResult {
  items: import('./receiptItems').ReceiptLineItem[]
  title: string
  amountYen: number
  date: string
  lines: string[]
  text: string
  engine: 'openai' | 'local'
  category: string
  paymentType: string
  paymentLabel: string
  cardLastFour: string
  paymentConfidence: string
  warnings: string[]
}

export async function apiReceiptConfig(token: string): Promise<boolean> {
  const headers: Record<string, string> = { 'X-Kakeibo-Session': 'cookie' }
  if (token !== 'cookie') headers.Authorization = `Bearer ${token}`
  const res = await apiFetch('/ocr/config', { headers, credentials: 'same-origin', cache: 'no-store' })
  if (!res.ok) throw new ApiError(res.status, '読み取り設定を取得できませんでした')
  return (await res.json()).ai_available === true
}

/** レシート画像を送って、タイトル・金額・日付の候補を受け取る */
export async function apiReadReceipt(
  token: string,
  file: File,
  mode: 'ai' | 'local' = 'local',
  categories: string[] = [],
  includeItems = false,
): Promise<OcrResult> {
  const maxBytes = 8 * 1024 * 1024
  if (file.size > maxBytes) {
    throw new ApiError(413, '画像は8MB以下にしてください')
  }
  const allowed = new Set(['image/jpeg', 'image/png', 'image/webp'])
  if (!allowed.has(file.type.toLowerCase())) {
    throw new ApiError(415, 'JPEG・PNG・WebP画像を選んでください')
  }
  const form = new FormData()
  form.append('file', file)
  form.append('mode', mode)
  form.append('ai_consent', mode === 'ai' ? 'true' : 'false')
  form.append('categories', JSON.stringify(categories))
  form.append('include_items', mode === 'ai' && includeItems ? 'true' : 'false')
  const headers: Record<string, string> = { 'X-Kakeibo-Session': 'cookie' }
  if (token !== 'cookie') headers.Authorization = `Bearer ${token}`
  const res = await apiFetch('/ocr/receipt', {
    method: 'POST',
    headers,
    credentials: 'same-origin',
    body: form,
  })
  if (!res.ok) {
    let detail = ''
    try {
      detail = (await res.json())?.detail ?? ''
    } catch {
      /* 本文が読めない場合は無視 */
    }
    throw new ApiError(res.status, detail)
  }
  const j = (await res.json()) as Record<string, unknown>
  const items = readReceiptItems(j.items ?? [])
  const warnings = Array.isArray(j.warnings) ? j.warnings.filter((w): w is string => typeof w === 'string') : []
  if (items === null) warnings.push('商品明細を確認できませんでした。商品を手入力するか、もう一度読み取ってください。')
  return {
    items: items ?? [],
    title: String(j.title ?? ''),
    amountYen: Number(j.amount_yen ?? 0),
    date: String(j.date ?? ''),
    lines: (j.lines as string[]) ?? [],
    text: String(j.text ?? ''),
    engine: j.engine === 'openai' ? 'openai' : 'local',
    category: String(j.category ?? ''),
    paymentType: String(j.payment_type ?? 'unknown'),
    paymentLabel: String(j.payment_label ?? ''),
    cardLastFour: typeof j.card_last_four === 'string' && /^[0-9]{4}$/.test(j.card_last_four) ? j.card_last_four : '',
    paymentConfidence: String(j.payment_confidence ?? 'unknown'),
    warnings,
  }
}
