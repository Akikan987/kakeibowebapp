import type { Account } from './types'

/** A saved account's ledger can only be opened by its owner. An ownerless ledger may be used as a guest. */
export function canOpenLocalLedger(owner: string | null, account: Pick<Account, 'uid' | 'token'> | null): boolean {
  return !owner || Boolean(account?.token && account.uid === owner)
}
