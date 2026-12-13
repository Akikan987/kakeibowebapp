import { useRef, useState } from 'react'
import { IonItem, IonLabel } from '@ionic/react'
import { Box, Checkbox, FormControlLabel, Stack, Typography } from '@mui/material'
import { Button, Modal } from './ui'
import { useStore } from '../store'
import { previewBackup, requireCompatibleReplacement, type BackupPreview } from '../finance/backup'
import type { SyncTables } from '../sync/types'

const sections: Record<keyof SyncTables, string> = {
  expenses: '収支明細', cashAccounts: '口座・財布', accountTransfers: '振替', expenseRefunds: '返金',
  members: 'メンバー', settlements: '清算', expenseSplits: '割り勘の負担', paymentMethods: '決済方法',
  prepaidCharges: 'チャージ', budgets: '予算', recurringTemplates: '定期項目', cardStatements: 'カード請求', categories: '品目',
}

export function BackupImport() {
  const s = useStore()
  const fileRef = useRef<HTMLInputElement>(null)
  const replaceRef = useRef(false)
  const [preview, setPreview] = useState<BackupPreview | null>(null)
  const [accepted, setAccepted] = useState(false)
  const [busy, setBusy] = useState(false)
  const working = useRef(false)
  const choose = (replace: boolean) => {
    replaceRef.current = replace
    fileRef.current?.click()
  }
  const read = async (file: File) => {
    if (working.current) return
    working.current = true
    setBusy(true)
    try {
      const plan = previewBackup(await file.text(), replaceRef.current)
      requireCompatibleReplacement(plan, s)
      setAccepted(false)
      setPreview(plan)
    } catch (error) {
      s.notify(error instanceof Error ? error.message : 'ファイルを読み込めませんでした', 'error')
    } finally {
      setBusy(false)
      working.current = false
    }
  }
  const restore = async () => {
    if (!preview || working.current || (preview.replace && !accepted)) return
    working.current = true
    setBusy(true)
    try {
      await s.importJson(preview)
      setPreview(null)
    } finally {
      setBusy(false)
      working.current = false
    }
  }
  return <>
    <IonItem button detail disabled={busy} onClick={() => choose(false)}><IonLabel>JSONをインポート（追加）</IonLabel></IonItem>
    <IonItem button detail disabled={busy} lines="none" onClick={() => choose(true)}><IonLabel>JSONをインポート（全置換）</IonLabel></IonItem>
    <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(event) => {
      const file = event.target.files?.[0]
      event.target.value = ''
      if (file) void read(file)
    }} />
    {preview && <Modal title={preview.replace ? '全置換の確認' : '追加の確認'} dismissible={!busy} onClose={() => setPreview(null)}>
      <Stack spacing={2}>
        <Typography variant="body2" color={preview.replace ? 'error.main' : 'text.secondary'}>
          {preview.replace
            ? (preview.full ? '今の家計簿をファイルの内容に置き換えます。ファイルに含まれない記録は削除されます。' : '今の収支明細と割り勘の負担を削除し、ファイルの明細に置き換えます。')
            : '同じIDの記録は上書きし、それ以外は追加します。'}
          {s.loggedIn && ' 同期すると他の端末にも反映されます。'}
        </Typography>
        <Box component="dl" sx={{ m: 0 }}>
          {(Object.keys(sections) as (keyof SyncTables)[]).map(key => {
            const count = preview.rows[key]?.length ?? 0
            if (!count && key !== 'expenses') return null
            return <Box key={key} sx={{ display: 'flex', justifyContent: 'space-between', py: 0.5, gap: 1 }}>
              <Typography component="dt" variant="body2">{sections[key]}</Typography>
              <Typography component="dd" variant="body2" fontWeight={700}>{count.toLocaleString('ja-JP')}件</Typography>
            </Box>
          })}
        </Box>
        {preview.replace && <FormControlLabel
          control={<Checkbox checked={accepted} disabled={busy} onChange={(_, checked) => setAccepted(checked)} />}
          label="元に戻せないことを確認しました" />}
        <Stack direction="row" spacing={1.5}>
          <Button variant="outline" disabled={busy} onClick={() => setPreview(null)}>キャンセル</Button>
          <Button color={preview.replace ? '#b32632' : undefined} disabled={busy || (preview.replace && !accepted)} onClick={restore}>
            {busy ? '処理中…' : preview.replace ? '置き換える' : '追加する'}
          </Button>
        </Stack>
      </Stack>
    </Modal>}
  </>
}
