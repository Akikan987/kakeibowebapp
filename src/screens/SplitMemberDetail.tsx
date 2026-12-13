import { useMemo, useRef, useState } from 'react'
import { IonItem, IonLabel, IonList } from '@ionic/react'
import { Box, CardContent, Checkbox, FormControlLabel, Stack, Typography } from '@mui/material'
import { Capacitor } from '@capacitor/core'
import { Share } from '@capacitor/share'
import { Button, Card, Modal, SectionHeader, yen } from '../components/ui'
import { useStore } from '../store'
import type { MemberBalance } from '../types'
import { formatSplitDate, splitHistory, splitShareText } from './splitDetails'

export function SplitMemberDetail({ balance, onSettle }: { balance: MemberBalance; onSettle: () => void }) {
  const { expenses, splits, settlements, cashAccounts } = useStore()
  const { charged, settled, remaining, memberId } = balance
  const rows = useMemo(() => splitHistory(memberId, expenses, splits, settlements), [memberId, expenses, splits, settlements])
  const accountNames = new Map(cashAccounts.map((account) => [account.id, account.name]))
  const [sharePreview, setSharePreview] = useState(false)

  return <>
    <Card>
      <CardContent>
        <Stack component="dl" spacing={1} sx={{ m: 0, mb: 2 }}>
          <Stack direction="row" alignItems="baseline" justifyContent="space-between" gap={1}>
            <Typography component="dt" fontWeight={600}>{remaining < 0 ? '受取超過' : '残り'}</Typography>
            <Typography component="dd" variant="h5" fontWeight={700} color={remaining > 0 ? 'success.main' : 'text.primary'}>{yen(Math.abs(remaining))}</Typography>
          </Stack>
          <Stack direction="row" justifyContent="space-between" gap={1}>
            <Typography component="dt" variant="body2" color="text.secondary">負担額</Typography>
            <Typography component="dd" variant="body2">{yen(charged)}</Typography>
          </Stack>
          <Stack direction="row" justifyContent="space-between" gap={1}>
            <Typography component="dt" variant="body2" color="text.secondary">受取済み</Typography>
            <Typography component="dd" variant="body2">{yen(settled)}</Typography>
          </Stack>
        </Stack>
        <Stack direction="row" spacing={1}>
          <Button onClick={onSettle}>清算を記録</Button>
          <Button variant="outline" onClick={() => setSharePreview(true)} disabled={rows.length === 0}>明細を共有</Button>
        </Stack>
      </CardContent>
    </Card>

    <SectionHeader>負担・受取の履歴</SectionHeader>
    {rows.length ? <Card>
      <IonList className="ledger-list" role="list">
        {rows.map((row, index) => {
          const accountName = row.cashAccountId ? accountNames.get(row.cashAccountId) ?? '削除済みの口座・財布' : ''
          return <IonItem key={`${row.type}:${row.id}`} role="listitem" lines={index === rows.length - 1 ? 'none' : 'full'}>
            <IonLabel className="ion-text-wrap">
              <h3>{row.title}</h3>
              <p>{formatSplitDate(row.dateMillis)}{accountName && ` ・ ${accountName}`}</p>
              <Typography variant="body2" fontWeight={600} color={row.type === 'receipt' ? 'success.main' : 'text.primary'}>
                {row.type === 'split' ? '負担分 ' : ''}{yen(row.amountYen)}
              </Typography>
            </IonLabel>
          </IonItem>
        })}
      </IonList>
    </Card> : <Typography variant="body2" color="text.secondary">負担や受取の記録はありません。</Typography>}

    {sharePreview && <SplitSharePreview balance={balance} rows={rows} onClose={() => setSharePreview(false)} />}
  </>
}

function SplitSharePreview({ balance, rows, onClose }: {
  balance: MemberBalance
  rows: ReturnType<typeof splitHistory>
  onClose: () => void
}) {
  const [includeHistory, setIncludeHistory] = useState(false)
  const [status, setStatus] = useState('')
  const preview = useRef<HTMLTextAreaElement>(null)
  const text = splitShareText(balance, rows, includeHistory)
  const nativeShare = Capacitor.isNativePlatform()
  const canShare = nativeShare || typeof navigator.share === 'function'

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setStatus('明細をコピーしました。')
    } catch {
      preview.current?.focus()
      preview.current?.select()
      setStatus('選択した明細をコピーしてください。')
    }
  }

  const share = async () => {
    setStatus('')
    try {
      if (nativeShare) await Share.share({ text, dialogTitle: '割り勘の明細を共有' })
      else await navigator.share({ text })
    } catch (error) {
      if (error instanceof Error && (error.name === 'AbortError' || error.message === 'Share canceled')) return
      setStatus('共有メニューを開けませんでした。明細をコピーして貼り付けられます。')
    }
  }

  return <Modal title="共有する明細" onClose={onClose}>
    <Stack spacing={1.25}>
      <FormControlLabel
        control={<Checkbox checked={includeHistory} onChange={(event) => { setIncludeHistory(event.target.checked); setStatus('') }} />}
        label="支出名・日付を含む履歴を追加"
      />
      <Box component="textarea" aria-label="共有する明細のプレビュー" ref={preview} readOnly value={text} rows={6} sx={{
        width: '100%', boxSizing: 'border-box', p: 1.5, resize: 'vertical', minHeight: '7rem', maxHeight: '40vh',
        font: 'inherit', color: 'text.primary', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: 2,
      }} />
      <Stack direction="row" spacing={1}>
        <Button variant={canShare ? 'outline' : 'primary'} onClick={() => void copy()}>コピー</Button>
        {canShare && <Button onClick={() => void share()}>共有先を選ぶ</Button>}
      </Stack>
      {status && <Typography aria-live="polite" variant="caption" color="text.secondary">{status}</Typography>}
    </Stack>
  </Modal>
}
