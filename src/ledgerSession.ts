import { bindPageDatabase, KakeiboDB, seedNewAccountCategories } from './db.ts'
import { LedgerDirectory, ledgerScope, ledgerSetting, type LedgerBinding } from './ledgerDirectory.ts'
import { SyncProgressDB } from './sync/delta.ts'
import type { Account } from './types.ts'

export const ACCOUNT_KEY = 'kakeibo.account'
const GUEST_SIGN_IN = 'kakeibo.guestSignIn'
const directory = new LedgerDirectory()
let page: LedgerBinding
let expired = false
let progress: SyncProgressDB

export function readAccount(): Account | null {
  try {
    const account = JSON.parse(localStorage.getItem(ACCOUNT_KEY) ?? 'null') as Account | null
    if (!account?.uid || !account.token) return null
    return { ...account, avatarDataUrl: account.avatarDataUrl ?? '' }
  } catch { return null }
}

export const pageMatches = (uid: string | null) => !expired && page?.scope === ledgerScope(uid)
export const pageIsCurrent = () => pageMatches(readAccount()?.uid ?? null)
export const pageSetting = (key: Parameters<typeof ledgerSetting>[1]) => ledgerSetting(page.name, key)
export const pageSyncProgress = () => progress
export const requestGuestSignIn = () => sessionStorage.setItem(GUEST_SIGN_IN, page.name)

/** Called before any React view, initial sync, or native owner snapshot. */
export async function openPageLedger() {
  const uid = readAccount()?.uid ?? null
  page = await directory.resolve(uid, localStorage)
  const disk = new KakeiboDB(page.name)
  try {
    if (uid && await directory.transfers.where('target').equals(page.name).count()) {
      localStorage.setItem(ledgerSetting(page.name, 'syncPending'), '1')
      await directory.finishTransfers(disk)
    }
  } finally { disk.close() }
  if (!pageIsCurrent()) { restartLedgerPage(); return false }
  bindPageDatabase(page.name, pageIsCurrent)
  progress = new SyncProgressDB(page.name)
  return true
}

export function restartLedgerPage() {
  if (expired) return
  expired = true
  // Rendered rows and outstanding callbacks belong to the previous identity.
  document.getElementById('root')?.setAttribute('hidden', '')
  location.reload()
}

export async function prepareAccountLedger(account: Account, newAccount: boolean) {
  if (!pageIsCurrent()) throw new Error('アカウントが切り替わりました。画面を開き直してください')
  const target = await directory.resolve(account.uid, localStorage)
  if (page.scope === ledgerScope(null) && sessionStorage.getItem(GUEST_SIGN_IN) === page.name) {
    await directory.claimGuest(page, account.uid, newAccount, localStorage)
    sessionStorage.removeItem(GUEST_SIGN_IN)
  }
  const disk = new KakeiboDB(target.name)
  try {
    if (await directory.transfers.where('target').equals(target.name).count()) {
      localStorage.setItem(ledgerSetting(target.name, 'syncPending'), '1')
      await directory.finishTransfers(disk)
    }
    if (newAccount) await seedNewAccountCategories(disk)
  } finally { disk.close() }
}
