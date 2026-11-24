import { ApiError } from './api.ts'

export type LogoutScope = 'this-device' | 'all-devices'
const KEY = 'kakeibo:logout-unconfirmed'

export function getLogoutNotice(): LogoutScope | null {
  try {
    const scope = sessionStorage.getItem(KEY)
    return scope === 'this-device' || scope === 'all-devices' ? scope : null
  } catch { return null }
}

export function dismissLogoutNotice() {
  try { sessionStorage.removeItem(KEY) } catch { /* Session storage can be disabled. */ }
}

/** Issue one explicit revocation. An interrupted navigation retains only the warning scope. */
export async function lockAndRevoke(scope: LogoutScope, revoke: () => Promise<{ ok: boolean }>,
  lock: () => void, timeoutMs = 8000): Promise<void> {
  try { sessionStorage.setItem(KEY, scope) } catch { /* Always lock the ledger. */ }
  const request = (async () => {
    try { return (await revoke()).ok === true }
    catch (err) { return scope === 'this-device' && err instanceof ApiError && err.status === 401 }
  })()
  lock()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), timeoutMs) })
    if (await Promise.race([request, timeout])) dismissLogoutNotice()
  } finally { clearTimeout(timer) }
}
