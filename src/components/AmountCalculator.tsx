import { useLayoutEffect, useRef, useState } from 'react'
import { Box, Stack, Typography } from '@mui/material'
import { IonIcon, IonItem } from '@ionic/react'
import { backspaceOutline } from 'ionicons/icons'
import { calculateYen, type Rounding } from '../domain/calculator'
import { Button, Field, Modal, Notice } from './ui'

const keys = [
  'C', 'backspace', '(', ')',
  '7', '8', '9', '÷',
  '4', '5', '6', '×',
  '1', '2', '3', '−',
  '0', '00', '.', '+',
]

export function AmountCalculator({ label, initial, allowNegative, onApply, onClose }: { label: string; initial: string; allowNegative: boolean; onApply: (value: string) => void; onClose: () => void }) {
  const expressionInput = useRef<HTMLInputElement>(null)
  const pendingCaret = useRef<number | null>(null)
  const [expression, setExpression] = useState(initial)
  const [rounding, setRounding] = useState<Rounding>('nearest')

  useLayoutEffect(() => {
    const caret = pendingCaret.current
    if (caret !== null) {
      expressionInput.current?.setSelectionRange(caret, caret)
      pendingCaret.current = null
    }
  }, [expression])

  const pressKey = (key: string) => {
    const input = expressionInput.current
    if (!input) return
    if (key === 'C') {
      setExpression('')
      return
    }
    const start = input.selectionStart ?? expression.length
    const end = input.selectionEnd ?? start
    const deleting = key === 'backspace'
    const from = deleting && start === end ? Math.max(0, start - 1) : start
    const available = input.maxLength - expression.length + (end - from)
    const insert = deleting ? '' : key.slice(0, Math.max(0, available))
    const next = expression.slice(0, from) + insert + expression.slice(end)
    const caret = from + insert.length
    if (next === expression) {
      input.setSelectionRange(caret, caret)
    } else {
      pendingCaret.current = caret
      setExpression(next)
    }
  }
  let result: ReturnType<typeof calculateYen> | undefined
  let error = ''
  try { result = calculateYen(expression, rounding) } catch (reason) { error = reason instanceof Error ? reason.message : '式を確認してください' }
  if (result && !allowNegative && Number(result.amount) < 0) error = 'この欄にはマイナスの金額を入力できません'
  const apply = () => { if (result && !error) { onApply(result.amount); onClose() } }
  return <Modal title={`電卓 — ${label}`} onClose={onClose}>
    <Stack spacing={2}>
      <Field label="計算式" inputRef={expressionInput} value={expression} autoFocus placeholder="例: (1200 + 350) ÷ 2" onChange={(event) => setExpression(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); apply() } }} maxLength={160} autoComplete="off" spellCheck={false} />
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 0.75 }}>
        {keys.map((key) => (
          <Button key={key} type="button" variant="outline" sx={{ minWidth: 0 }}
            aria-label={key === 'C' ? '計算式をクリア' : key === 'backspace' ? 'バックスペース' : key}
            onClick={() => pressKey(key)}>
            {key === 'backspace' ? <IonIcon slot="icon-only" icon={backspaceOutline} style={{ fontSize: 24 }} aria-hidden="true" /> : key}
          </Button>
        ))}
      </Box>
      {result && !result.exact && <>
        <Typography variant="body2">計算結果（概算表示）: {result.preview}円</Typography>
        <IonItem className="ledger-field-item" lines="none">
          <label className="ledger-field-control">1円未満の処理<select value={rounding} onChange={(event) => setRounding(event.target.value as Rounding)}>
            <option value="nearest">四捨五入（0.5は大きい整数へ）</option>
            <option value="floor">切り下げ</option>
            <option value="ceil">切り上げ</option>
          </select></label>
        </IonItem>
      </>}
      {error ? <Notice>{error}</Notice> : <Typography role="status" variant="h6">反映する金額: ¥{Number(result!.amount).toLocaleString('ja-JP')}</Typography>}
      <Typography variant="caption" color="text.secondary">金額欄に反映するだけで、記録はまだ保存されません。</Typography>
      <Stack direction="row" spacing={1}>
        <Button variant="text" onClick={onClose}>キャンセル</Button>
        <Button disabled={!!error || !result} onClick={apply}>金額に反映</Button>
      </Stack>
    </Stack>
  </Modal>
}
