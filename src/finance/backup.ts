import { SYNC_TABLE_NAMES, type SyncTables } from '../sync/types.ts'
import { MAX_ENTRY_YEN } from '../entries/amount.ts'

export const BACKUP_VERSION = 7
type BackupRow = Record<string, unknown>
type Section = keyof SyncTables

export interface BackupPreview {
  version: number
  full: boolean
  replace: boolean
  rows: Partial<Record<Section, BackupRow[]>> & { expenses: BackupRow[] }
}

const isRecord = (row: unknown): row is BackupRow =>
  typeof row === 'object' && row !== null && !Array.isArray(row)

function checkRows(key: Section, value: unknown): BackupRow[] {
  if (!Array.isArray(value) || !value.every(isRecord)) throw new Error('バックアップの明細または設定の形式を確認してください')
  const ids = new Set<string>()
  for (const row of value) {
    if (row.id !== undefined) {
      const id = String(row.id)
      if (row.id === null || !id.trim() || id.length > 128 || ids.has(id)) throw new Error('記録のIDに重複または不備があります')
      ids.add(id)
    }
    if (key === 'expenses' || key === 'settlements') {
      const amount = Number(row.amountYen)
      if (row.amountYen == null || !String(row.amountYen).trim() || !Number.isSafeInteger(amount) || amount < 0 || amount > MAX_ENTRY_YEN) {
        throw new Error('明細・清算の金額が正しくありません')
      }
      const date = key === 'expenses' ? row.purchasedAtMillis : row.dateMillis
      if (date !== undefined && (!Number.isSafeInteger(Number(date)) || !Number.isFinite(new Date(Number(date)).getTime()))) {
        throw new Error('明細・清算の記録日時が正しくありません')
      }
    }
  }
  return value
}

/** Parse exactly once. The confirmation and write consume the same in-memory object. */
export function previewBackup(text: string, replace: boolean): BackupPreview {
  let json: unknown
  try { json = JSON.parse(text.replace(/^\uFEFF/, '')) } catch {
    throw new Error('JSONを読み込めませんでした。バックアップファイルを選んでください')
  }
  const data = Array.isArray(json) ? { expenses: json } as BackupRow : json
  if (!isRecord(data) || (data.app !== undefined && data.app !== 'kakeibo') || !Array.isArray(data.expenses)) {
    throw new Error('家計簿のバックアップファイルを選んでください')
  }
  const version = Number(data.version ?? 0)
  if (!Number.isInteger(version) || version < 0 || version > BACKUP_VERSION) throw new Error('このバージョンのバックアップには対応していません')
  const full = version >= 4
  const rows: BackupPreview['rows'] = { expenses: checkRows('expenses', data.expenses) }
  if (full) {
    for (const name of SYNC_TABLE_NAMES) {
      if (name === 'expenses') continue
      if (data[name] === undefined) {
        if (replace && version >= 6) throw new Error('項目が欠けているため全置換できません。ファイルを確認してください')
        continue
      }
      rows[name] = checkRows(name, data[name])
    }
  }
  if (!Object.values(rows).some(section => section.length)) throw new Error('取り込めるデータがありません')
  return { version, full, replace, rows }
}

/** Preserve links on legacy merges. A full replacement with a pre-link file could discard them. */
export function requireCompatibleReplacement(preview: BackupPreview, current: Pick<SyncTables, 'settlements' | 'cashAccounts' | 'expenseRefunds' | 'accountTransfers'>) {
  if (!preview.replace) return
  if (preview.version < 7 && current.settlements.some(row => !row.deleted && row.cashAccountId)) {
    throw new Error('受取口座を残すため、バージョン7以降のバックアップを選ぶか「追加」をご利用ください')
  }
  if (preview.version < 6 && [current.cashAccounts, current.expenseRefunds, current.accountTransfers].some(rows => rows.some(row => !row.deleted))) {
    throw new Error('口座・返金のある環境で全置換するにはバージョン6以降のバックアップが必要です')
  }
}
