const NOTICE_KEY = 'kakeibo:deleted-account:gmail-revocation-pending'

export interface AccountDeletionResult { ok: boolean; gmailRevoked?: boolean | null }

export function rememberAccountDeletion(result: AccountDeletionResult) {
  setGmailRevocationNotice(result.ok && result.gmailRevoked === false)
}

export function needsGmailRevocationNotice(): boolean {
  try { return sessionStorage.getItem(NOTICE_KEY) === '1' } catch { return false }
}

export function setGmailRevocationNotice(pending: boolean) {
  try {
    if (pending) sessionStorage.setItem(NOTICE_KEY, '1')
    else sessionStorage.removeItem(NOTICE_KEY)
  } catch { /* A blocked tab store must not interrupt account deletion. */ }
}
