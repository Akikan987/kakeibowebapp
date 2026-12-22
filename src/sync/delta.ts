import Dexie, { type Table } from 'dexie'
import type { SyncBase } from '../types.ts'
import { SYNC_TABLE_NAMES, type SyncTables } from './types.ts'

/**
 * Remembers which version of each record the server has, so that a sync carries
 * only the differences. Kept apart from the ledger: losing it costs one full
 * comparison and never a record.
 */
interface SyncedRecord { key: string; hash: string }
interface SyncState { id: 'state'; owner: string; cursor: string; comparedAt: number }

/** Compare everything once a day, in case either side ever loses track. */
export const FULL_COMPARE_INTERVAL_MS = 24 * 60 * 60 * 1000

export class SyncProgressDB extends Dexie {
  records!: Table<SyncedRecord, string>
  state!: Table<SyncState, string>

  constructor(ledgerName: string) {
    super(`${ledgerName}:sync`)
    this.version(1).stores({ records: 'key', state: 'id' })
  }
}

/** 53-bit content hash (cyrb53), independent of property order. */
export function recordHash(row: object): string {
  const text = JSON.stringify(row, Object.keys(row).sort())
  let a = 0xdeadbeef, b = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    a = Math.imul(a ^ code, 2654435761)
    b = Math.imul(b ^ code, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36)
}

function hashes(tables: SyncTables) {
  const all = new Map<string, string>()
  for (const name of SYNC_TABLE_NAMES) {
    for (const row of tables[name] as SyncBase[]) all.set(`${name}/${row.id}`, recordHash(row))
  }
  return all
}

export interface SyncPlan {
  /** '' asks the server for every record. */
  cursor: string
  /** Records the server does not have in this version. */
  changes: SyncTables
}

export async function planSync(progress: SyncProgressDB, owner: string, local: SyncTables, now = Date.now()): Promise<SyncPlan> {
  const [state, rows] = await progress.transaction('r', progress.state, progress.records, () =>
    Promise.all([progress.state.get('state'), progress.records.toArray()]))
  const known = new Map(state?.owner === owner ? rows.map((row) => [row.key, row.hash]) : [])
  const current = hashes(local)
  const changes = Object.fromEntries(SYNC_TABLE_NAMES.map((name) => [name,
    (local[name] as SyncBase[]).filter((row) => known.get(`${name}/${row.id}`) !== current.get(`${name}/${row.id}`)),
  ])) as unknown as SyncTables
  // A record that disappeared from this device is only sent again in a full answer.
  const complete = [...known.keys()].every((key) => current.has(key))
  const age = now - (state?.comparedAt ?? 0)
  const resume = known.size > 0 && complete && age >= 0 && age < FULL_COMPARE_INTERVAL_MS
  return { cursor: resume ? state?.cursor ?? '' : '', changes }
}

/** Call after the answer was written to the ledger. A crash in between only repeats this sync. */
export async function finishSync(
  progress: SyncProgressDB, owner: string, sent: SyncTables, answer: { changes: SyncTables; cursor: string; full: boolean }, now = Date.now(),
) {
  // An answer omits sent records it stored unchanged; anything it returns is the server's version.
  const known = new Map([...hashes(sent), ...hashes(answer.changes)])
  await progress.transaction('rw', progress.state, progress.records, async () => {
    const state = await progress.state.get('state')
    if (answer.full || state?.owner !== owner) await progress.records.clear()
    await progress.records.bulkPut([...known].map(([key, hash]) => ({ key, hash })))
    await progress.state.put({
      id: 'state', owner, cursor: answer.cursor,
      comparedAt: answer.full ? now : state?.comparedAt ?? 0,
    })
  })
}

const isEmpty = (tables: SyncTables) => SYNC_TABLE_NAMES.every((name) => tables[name].length === 0)

/**
 * Send what changed here, store what changed elsewhere, then remember the position.
 * Returns null when the page no longer belongs to the account that started it.
 */
export async function exchangeChanges<Result extends { changes: SyncTables; cursor: string; full: boolean }>(
  progress: SyncProgressDB, owner: string, ledger: {
    read: () => Promise<SyncTables>
    apply: (changes: SyncTables) => Promise<unknown>
    send: (plan: SyncPlan) => Promise<Result>
    isCurrent: () => boolean
  },
): Promise<{ answer: Result; unsent: boolean } | null> {
  const local = await ledger.read()
  if (!ledger.isCurrent()) return null
  // Private browsing or a full disk may refuse the progress database: send everything then.
  const plan = await planSync(progress, owner, local).catch((): SyncPlan => ({ cursor: '', changes: local }))
  let answer: Result
  try {
    answer = await ledger.send(plan)
  } catch (error) {
    // A partial upload can be refused when the server lacks what it refers to (for
    // example after restoring a backup). The next attempt then carries everything.
    if ((error as { status?: number }).status === 422) await forgetProgress(progress)
    throw error
  }
  if (!ledger.isCurrent()) return null
  await ledger.apply(answer.changes)
  if (!ledger.isCurrent()) return null
  try {
    await finishSync(progress, owner, plan.changes, answer)
    // A full answer also reveals records the server should have had but does not.
    const unsent = answer.full && answer.cursor !== '' && !isEmpty((await planSync(progress, owner, await ledger.read())).changes)
    return { answer, unsent }
  } catch {
    return { answer, unsent: false }
  }
}

export const forgetProgress = (progress: SyncProgressDB) => progress.transaction('rw', progress.state, progress.records, () =>
  Promise.all([progress.state.clear(), progress.records.clear()])).then(() => undefined, () => undefined)
