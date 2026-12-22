import Dexie, { type Table } from 'dexie'
import { KakeiboDB, removeUnusedGuestPresets } from './db.ts'
import { applySyncChanges, readSyncSnapshot } from './sync/local.ts'
import { SYNC_TABLE_NAMES } from './sync/types.ts'

const GUEST = 'guest'
const LEGACY = 'legacy-assignment'
export const ledgerScope = (uid: string | null) => uid ? 'account:' + uid : GUEST

export interface LedgerBinding { scope: string; name: string }
interface GuestTransfer { source: string; target: string; presetTime: number; newAccount: boolean }
type LocalMetadata = Pick<Storage, 'getItem' | 'setItem'>

/** Old metadata belongs only to the ledger it described, including any unsynced changes. */
export function ledgerSetting(name: string, setting: 'syncPending' | 'lastSync' | 'guestCategoryPresets' | 'defaultMethodsReleased') {
  return 'kakeibo.ledger:' + name + '.' + setting
}

export class LedgerDirectory extends Dexie {
  bindings!: Table<LedgerBinding, string>
  transfers!: Table<GuestTransfer, string>

  constructor(name = 'kakeibo-ledger-directory-v1') {
    super(name)
    this.version(1).stores({ bindings: 'scope', transfers: 'source,target' })
  }

  private async resolveBinding(scope: string): Promise<LedgerBinding> {
    const found = await this.bindings.get(scope)
    if (found) return found
    const binding = { scope, name: 'kakeibo-ledger-' + crypto.randomUUID() }
    await this.bindings.add(binding)
    return binding
  }

  async resolve(uid: string | null, storage: LocalMetadata): Promise<LedgerBinding> {
    return this.transaction('rw', this.bindings, async () => {
      if (!await this.bindings.get(LEGACY)) {
        const owner = storage.getItem('kakeibo.dataOwner')
        const knownGuest = !storage.getItem('kakeibo.account') &&
          (storage.getItem('kakeibo.offline') === '1' || Boolean(storage.getItem('kakeibo.guestCategoryPresets')))
        const scope = owner ? ledgerScope(owner) : knownGuest ? GUEST : null
        // A missing or conflicting account marker never promotes unknown records to a new user.
        await this.bindings.add({ scope: LEGACY, name: scope ?? 'unassigned' })
        if (scope) {
          await this.bindings.add({ scope, name: 'kakeibo' })
          for (const setting of ['syncPending', 'lastSync', 'guestCategoryPresets'] as const) {
            const oldValue = storage.getItem('kakeibo.' + setting)
            const newKey = ledgerSetting('kakeibo', setting)
            if (oldValue !== null && storage.getItem(newKey) === null) storage.setItem(newKey, oldValue)
          }
        }
      }
      return this.resolveBinding(ledgerScope(uid))
    })
  }

  /** Only the exact guest ledger selected in the signing-in tab may be transferred. */
  async claimGuest(source: LedgerBinding, uid: string, newAccount: boolean, storage: LocalMetadata): Promise<void> {
    if (!uid || source.scope !== GUEST) throw new Error('ゲストの家計簿を確認できません')
    await this.transaction('rw', this.bindings, this.transfers, async () => {
      const current = await this.bindings.get(GUEST)
      if (current?.name !== source.name) throw new Error('ゲストの家計簿が切り替わりました。画面を開き直してください')
      const target = await this.resolveBinding(ledgerScope(uid))
      await this.transfers.add({ source: source.name, target: target.name, newAccount,
        presetTime: Number(storage.getItem(ledgerSetting(source.name, 'guestCategoryPresets'))) })
      // Future guests can never reopen this snapshot or the account's live database.
      await this.bindings.put({ scope: GUEST, name: 'kakeibo-ledger-' + crypto.randomUUID() })
    })
  }

  /** A crash before the target commits leaves the source intact. After commit the receipt prevents replay. */
  async finishTransfers(target: KakeiboDB): Promise<void> {
    for (const job of await this.transfers.where('target').equals(target.name).toArray()) {
      const source = new KakeiboDB(job.source)
      try {
        if (!await target.ledgerImports.get(job.source)) {
          const records = await source.transaction('rw', source.tables, async () => {
            await source.ledgerImports.put({ source: 'sealed-guest' })
            if (!job.newAccount && job.presetTime > 0) {
              await removeUnusedGuestPresets(source, job.presetTime > 1 ? job.presetTime : undefined)
            }
            return readSyncSnapshot(source)
          })
          await target.transaction('rw', [...SYNC_TABLE_NAMES.map(name => target.table(name)), target.ledgerImports], async () => {
            if (await target.ledgerImports.get(job.source)) return
            await applySyncChanges(records, target)
            await target.ledgerImports.add({ source: job.source })
          })
        }
        // Keep the seal after erasure, so stale handles cannot recreate a writable guest database.
        await source.transaction('rw', source.tables, async () => {
          for (const name of SYNC_TABLE_NAMES) await source.table(name).clear()
        })
        await this.transfers.delete(job.source)
      } finally { source.close() }
    }
  }
}
