import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { IonButton, IonFooter, IonIcon, IonInput, IonItem, IonList } from '@ionic/react'
import { cameraOutline, chevronDownOutline } from 'ionicons/icons'
import AddRoundedIcon from '@mui/icons-material/AddRounded'
import CalculateRoundedIcon from '@mui/icons-material/CalculateRounded'
import CameraAltRoundedIcon from '@mui/icons-material/CameraAltRounded'
import CloseRoundedIcon from '@mui/icons-material/CloseRounded'
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded'
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Box,
  Alert,
  CardContent,
  Collapse,
  FormControl,
  IconButton,
  InputLabel,
  ListSubheader,
  MenuItem,
  Select,
  Stack,
  Typography,
  type SelectProps,
} from '@mui/material'
import { Button, Card, Field, LargeTitle, Modal, fromLocalInput, toLocalInput, yen } from '../components/ui'
import { apiReceiptConfig, type OcrResult } from '../api'
import { matchReceiptPayment, receiptDateMillis } from '../receipt'
import { expectedWithdrawalDate } from '../payments'
import { equalSplitAmounts } from '../splits'
import { CashAccountSelect } from '../components/CashAccountSelect'
import { GmailImport } from '../components/GmailImport'
import { ReceiptSplitCalculator } from '../components/ReceiptSplitCalculator'
import { SELF_PARTICIPANT, type ReceiptSplitDraft } from '../receiptSplit'
import { emptyDraft, useStore, type ExpenseDraft } from '../store'
import { discardDraft, draftStorageKey, findDuplicateExpenses, merchantSuggestions, readDraft, writeDraft } from '../entries/draft'
import { MAX_ENTRY_YEN, parseYenAmount } from '../entries/amount'
import { useYenField } from '../components/useYenField'
import { listCategoryNames } from '../domain/categories'
import { PAYMENT_TYPES, PAYMENT_TYPE_LABELS, TYPE_EXPENSE, TYPE_INCOME, newId, now } from '../types'
import './AddScreen.css'

const optionStyle = {
  mt: 2,
  border: 1,
  borderColor: 'var(--kakeibo-border)',
  bgcolor: 'var(--kakeibo-surface)',
  backgroundImage: 'none',
  overflow: 'hidden',
  '&.MuiAccordion-root': { borderRadius: '12px' },
  '&::before': { display: 'none' },
  '& .MuiAccordionSummary-root': { minHeight: 52, px: 2 },
} as const

type EntrySelect = 'category' | 'payment' | 'account'

// Select clones every child as an option. Ignore those injected props for headings.
function PaymentGroupHeader({ children }: { children: ReactNode }) {
  return <ListSubheader role="presentation">{children}</ListSubheader>
}
PaymentGroupHeader.muiSkipListHighlight = true
type EntryField = EntrySelect | 'date'

function useEntryFieldNavigation() {
  const [openField, setOpenField] = useState<EntrySelect | null>(null)
  const fields = useRef<Partial<Record<EntrySelect, { focus: () => void } | null>>>({})
  const dateRef = useRef<HTMLInputElement>(null)
  const advance = useRef<{ after: EntrySelect; to: EntryField } | null>(null)

  const open = (field: EntrySelect) => {
    fields.current[field]?.focus()
    setOpenField(field)
  }
  const selectProps = (field: EntrySelect): Pick<SelectProps<string>, 'open' | 'onOpen' | 'onClose' | 'inputRef' | 'MenuProps'> => ({
    open: openField === field,
    inputRef: (element: { focus: () => void } | null) => { fields.current[field] = element },
    onOpen: () => { advance.current = null; open(field) },
    onClose: () => setOpenField(null),
    MenuProps: {
      slotProps: { transition: { onExited: () => {
        // Wait for the current menu to release focus before opening another one.
        const pending = advance.current
        if (pending?.after !== field) return
        advance.current = null
        if (pending.to === 'date') dateRef.current?.focus()
        else open(pending.to)
      } } },
    },
  })
  return {
    open,
    selectProps,
    dateRef,
    advanceAfterSelection: (to: EntryField) => {
      if (openField) advance.current = { after: openField, to }
    },
  }
}

function EntrySaveBar({ children, disabled, onSave }: {
  children: ReactNode
  disabled: boolean
  onSave: () => void
}) {
  const [viewportOverlap, setViewportOverlap] = useState(0)
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    // Safari can leave the layout viewport behind the software keyboard.
    const update = () => {
      const overlap = viewport.scale === 1 ? Math.round(window.innerHeight - viewport.height - viewport.offsetTop) : 0
      setViewportOverlap(Math.max(0, overlap))
    }
    update()
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    return () => {
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
    }
  }, [])

  return <IonFooter className="entry-save-bar" style={{ '--entry-keyboard-overlap': `${viewportOverlap}px` } as CSSProperties}>
    <IonButton expand="block" disabled={disabled} onClick={onSave}>{children}</IonButton>
  </IonFooter>
}

export function AddScreen({ initial, importKey, onDone, onDiscard, onGmailImport, gmailFocusRequest, onTitleChange }: {
  initial?: ExpenseDraft | null
  importKey?: string
  onDone: (source: string, expenseId: string) => void
  onDiscard: () => void
  onGmailImport: (draft: ExpenseDraft, gmailCandidateId: string) => void
  gmailFocusRequest?: { id: number; complete: () => void }
  onTitleChange?: (title: string) => void
}) {
  const s = useStore()
  const [draft, setDraft] = useState<ExpenseDraft>(() => initial ?? emptyDraft())
  const storageKey = draftStorageKey(s.account?.uid ?? 'offline', initial?.editingId ?? null, importKey)
  const baseUpdatedAt = useRef(initial?.editingId ? s.expenses.find((row) => row.id === initial.editingId)?.updatedAt ?? null : null)
  const [recoverable, setRecoverable] = useState(() => readDraft(localStorage, storageKey, initial?.editingId ?? null, baseUpdatedAt.current))
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [discardFailed, setDiscardFailed] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [draftStorageFailed, setDraftStorageFailed] = useState(false)
  const finished = useRef(false)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [duplicateConfirmedDraft, setDuplicateConfirmedDraft] = useState<ExpenseDraft | null>(null)
  const suggestions = useMemo(() => merchantSuggestions(draft, s.expenses, s.categories, s.paymentMethods), [draft.title, draft.type, draft.editingId, s.expenses, s.categories, s.paymentMethods])
  const duplicates = useMemo(() => findDuplicateExpenses(draft, s.expenses), [draft, s.expenses])
  useEffect(() => {
    if (!dirty || finished.current) return
    const persist = () => {
      if (!finished.current) return writeDraft(localStorage, storageKey, draft, baseUpdatedAt.current, true)
      return true
    }
    setDraftStorageFailed(!persist())
    window.addEventListener('pagehide', persist)
    return () => window.removeEventListener('pagehide', persist)
  }, [draft, dirty, storageKey])
  const [reading, setReading] = useState(false)
  const receiptRef = useRef<HTMLInputElement>(null)
  const receiptMode = useRef<'ai' | 'local'>('ai')
  const receiptItemsMode = useRef(false)
  const [receiptExpanded, setReceiptExpanded] = useState(false)
  const [receiptWantsSplit, setReceiptWantsSplit] = useState(false)
  const [receiptSplitOpen, setReceiptSplitOpen] = useState(false)
  const [splitExpanded, setSplitExpanded] = useState<boolean | null>(null)
  const [aiAvailable, setAiAvailable] = useState(false)
  const [configLoading, setConfigLoading] = useState(true)
  const [receiptResult, setReceiptResult] = useState<OcrResult | null>(null)
  const [receiptNotice, setReceiptNotice] = useState('')
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => {
    let active = true
    setAiAvailable(false)
    setConfigLoading(true)
    if (!s.account?.token) { setConfigLoading(false); return }
    void apiReceiptConfig(s.account.token).then((available) => {
      if (active) setAiAvailable(available)
    }).catch(() => { /* 手入力・通常OCRは設定取得に失敗しても利用できる */ }).finally(() => {
      if (active) setConfigLoading(false)
    })
    return () => { active = false }
  }, [s.account?.token])
  const patch = (value: Partial<ExpenseDraft>, markDirty = true) => {
    if (value.paymentMethodId !== undefined && value.cashAccountId === undefined) value.cashAccountId = s.paymentMethods.find((row) => row.id === value.paymentMethodId)?.cashAccountId ?? ''
    if (markDirty) setDirty(true)
    setDuplicateConfirmedDraft(null)
    setDraft((current) => ({ ...current, ...value }))
  }
  const amountField = useYenField(draft.amountYen, (amountYen) => patch({ amountYen }), { max: MAX_ENTRY_YEN, refundHint: draft.type === TYPE_EXPENSE })
  const fieldNavigation = useEntryFieldNavigation()
  const zeroAmount = parseYenAmount(draft.amountYen).error === 'zero'
  const entryTitle = initial?.editingId ? '編集' : recoverable || !draft.type ? '記録する' : draft.type === TYPE_INCOME ? '収入を入力' : '支出を入力'
  useEffect(() => { onTitleChange?.(entryTitle) }, [entryTitle, onTitleChange])

  const importGmailDraft = (gmailDraft: ExpenseDraft, _eventId?: string, candidateId?: string) => {
    if (!candidateId) return
    if (dirty) {
      const saved = writeDraft(localStorage, storageKey, draft, baseUpdatedAt.current, true)
      const message = zeroAmount
        ? '金額が0円のため、入力中の内容は下書きに残りません。Gmail候補の入力へ切り替えますか？'
        : saved
          ? '入力中の内容を下書きに保存しました。Gmail候補の入力へ切り替えますか？'
          : '入力中の内容を下書きに保存できませんでした。それでもGmail候補の入力へ切り替えますか？'
      if (!window.confirm(message)) return
    }
    onGmailImport(gmailDraft, candidateId)
  }
  const save = async (confirmed = false) => {
    if (savingRef.current) return
    if (amountField.validate() === undefined) return
    if (!confirmed && duplicates.length > 0) { setDuplicateConfirmedDraft(draft); return }
    savingRef.current = true
    setSaving(true)
    try {
      const expenseId = await s.saveExpense(draft)
      if (expenseId) {
        finished.current = true
        discardDraft(localStorage, storageKey)
        onDone(draft.source, expenseId)
      }
    } finally { savingRef.current = false; if (mounted.current) setSaving(false) }
  }
  const discardInput = () => {
    if (savingRef.current || finished.current) return
    if (!discardDraft(localStorage, storageKey)) {
      s.notify('下書きを削除できませんでした。もう一度お試しください。', 'error')
      return
    }
    finished.current = true
    onDiscard()
  }

  if (recoverable) {
    return <div className="entry-screen-body">
      {!onTitleChange && <LargeTitle>{entryTitle}</LargeTitle>}
      <Card><CardContent>
        <Stack spacing={1.5}>
          <Typography component="h2" variant="h6">入力途中の下書きがあります</Typography>
          <Typography variant="body2" color="text.secondary">
            {recoverable.type === TYPE_INCOME ? '収入' : recoverable.type === TYPE_EXPENSE ? '支出' : '種類未選択'}
            {' ・ '}{recoverable.title || 'タイトル未入力'}{' ・ '}
            {recoverable.amountYen ? `${recoverable.amountYen}円` : '金額未入力'}
          </Typography>
          <Button onClick={() => {
            setDraft(recoverable)
            setDirty(true)
            setRecoverable(null)
            setSplitExpanded(null)
          }}>下書きを続ける</Button>
          <Button variant="outline" onClick={() => {
            setDiscardFailed(false)
            setConfirmDiscard(true)
          }}>下書きを破棄する</Button>
        </Stack>
      </CardContent></Card>
      {confirmDiscard && <Modal title="下書きを破棄しますか？" onClose={() => setConfirmDiscard(false)}>
        <Stack spacing={2}>
          <Typography variant="body2">入力途中の内容をこの端末から削除します。</Typography>
          {discardFailed && <Alert severity="error">下書きを削除できませんでした。もう一度お試しください。</Alert>}
          <Stack direction="row" spacing={1.5}>
            <Button variant="outline" onClick={() => setConfirmDiscard(false)}>キャンセル</Button>
            <Button color="#D32F2F" onClick={() => {
              if (!discardDraft(localStorage, storageKey)) {
                setDiscardFailed(true)
                return
              }
              setConfirmDiscard(false)
              setRecoverable(null)
            }}>破棄する</Button>
          </Stack>
        </Stack>
      </Modal>}
      {s.account && !initial?.editingId && <GmailImport mode="candidates" onImport={importGmailDraft} focusRequest={gmailFocusRequest} />}
    </div>
  }

  if (!draft.type) {
    return (
      <div className="entry-screen-body">
        {!onTitleChange && <LargeTitle>{entryTitle}</LargeTitle>}
        <Typography color="text.secondary" sx={{ mb: 3 }}>種類を選んでください。選んだ時点の日時を記録します。</Typography>
        <Stack spacing={2}>
          <Button color="#2E7D32" sx={{ minHeight: 68, fontSize: 18 }} onClick={() => patch({ type: TYPE_INCOME, purchasedAtMillis: now() }, false)}>収入を入力</Button>
          <Button color="#D32F2F" sx={{ minHeight: 68, fontSize: 18 }} onClick={() => patch({ type: TYPE_EXPENSE, purchasedAtMillis: now() }, false)}>支出を入力</Button>
        </Stack>
        {s.account && <GmailImport mode="candidates" onImport={importGmailDraft} focusRequest={gmailFocusRequest} />}
      </div>
    )
  }

  const isIncome = draft.type === TYPE_INCOME
  const draftStatus = zeroAmount
    ? '金額が0円の間は下書きに保存しません。'
    : dirty && !draftStorageFailed ? '下書きをこの端末に保存しています。' : '入力途中の内容はこの端末の下書きに保存します。'
  const amount = parseYenAmount(draft.amountYen, MAX_ENTRY_YEN).amount ?? 0
  const splitTotal = draft.splits.reduce((total, split) => total + (parseInt(split.amount, 10) || 0), 0)
  const fillEqualSplits = () => {
    if (amount <= 0) {
      s.notify('支出金額を入力してから均等割りしてください', 'error')
      return
    }
    const amounts = equalSplitAmounts(amount, draft.splits.length)
    if (amounts.length === 0) {
      s.notify('1人あたり1円以上になる金額を入力してください', 'error')
      return
    }
    patch({
      splits: draft.splits.map((split, index) => ({
        ...split,
        amount: String(amounts[index]),
      })),
    })
  }
  const selectedPayment = s.paymentMethods.find((method) => method.id === draft.paymentMethodId)
  const selectedPaymentName = selectedPayment
    ? `${selectedPayment.name}${selectedPayment.cardLastFour ? `（末尾 ${selectedPayment.cardLastFour}）` : ''}`
    : draft.paymentMethodId ? '削除済みの決済方法' : '選択してください'
  const selectedPrepaidBalance = s.prepaidBalances.find((balance) => balance.methodId === draft.paymentMethodId)
  const paymentMatch = receiptResult ? matchReceiptPayment(receiptResult, s.paymentMethods) : null
  const receiptCategory = receiptResult && s.categories.some((item) => item.name === receiptResult.category) ? receiptResult.category : ''
  const makeReceiptSplit = (items: OcrResult['items'] = []): ReceiptSplitDraft => ({
    version: 1,
    participantIds: [SELF_PARTICIPANT, ...new Set(draft.splits.filter((split) => s.members.some((member) => !member.deleted && member.id === split.memberId)).map((split) => `member:${split.memberId}`))],
    differenceMode: 'unallocated',
    items: items.map((item) => ({ id: newId(), name: item.name, quantity: item.quantity, amountYen: item.lineTotalYen, participantIds: [] })),
  })
  const openReceiptSplit = () => {
    if (!draft.receiptSplit) patch({ receiptSplit: makeReceiptSplit() })
    setReceiptSplitOpen(true)
  }
  const applyReceipt = () => {
    if (!receiptResult) return
    const next: Partial<ExpenseDraft> = { source: receiptResult.engine === 'openai' ? 'receipt_ai' : 'receipt_ocr' }
    if (receiptResult.title) next.title = receiptResult.title
    if (receiptResult.amountYen > 0) next.amountYen = String(receiptResult.amountYen)
    const timestamp = receiptDateMillis(receiptResult.date)
    if (timestamp !== null) next.purchasedAtMillis = timestamp
    if (receiptCategory) next.category = receiptCategory
    if (paymentMatch?.id) next.paymentMethodId = paymentMatch.id
    // A different receipt must not leave a previous receipt's product assignments attached.
    next.receiptSplit = receiptWantsSplit ? makeReceiptSplit(receiptResult.items) : undefined
    patch(next)
    setReceiptNotice('読み取り候補を反映しました。題名・金額・品目・決済方法を確認して保存してください。')
    setReceiptResult(null)
    if (receiptWantsSplit) setReceiptSplitOpen(true)
  }

  return (
    <div className="entry-screen">
      <div className="entry-screen-body">
        {!onTitleChange && <LargeTitle>{entryTitle}</LargeTitle>}
        {draftStorageFailed && <Alert severity="warning" sx={{ mb: 2 }}>{zeroAmount ? 'この端末に残っている下書きを削除できませんでした。' : 'この端末に下書きを保存できません。画面を閉じる前に明細を保存してください。'}</Alert>}
        <div className="entry-amount">
          <div className="entry-amount-heading">
            <span className="entry-amount-label" aria-hidden="true">金額</span>
            {!draft.editingId && <IonButton fill="clear" size="small" onClick={() => patch({ type: '' }, false)}>種類を変更</IonButton>}
          </div>
          <div className="entry-amount-control">
            <span className="entry-currency" aria-hidden="true">¥</span>
            <Field label="金額（円）" placeholder="0" {...amountField.field} />
          </div>
        </div>
        {!isIncome && <div className="entry-receipt">
          <IonButton className="entry-receipt-toggle" fill="outline" id="entry-receipt-toggle" aria-expanded={receiptExpanded} aria-controls="entry-receipt-panel" onClick={() => setReceiptExpanded((expanded) => !expanded)}>
            <IonIcon icon={cameraOutline} slot="start" aria-hidden="true" />
            レシートから入力
            <IonIcon icon={chevronDownOutline} slot="end" aria-hidden="true" />
          </IonButton>
          <Collapse in={receiptExpanded}>
            <div className="entry-receipt-panel" id="entry-receipt-panel" role="region" aria-labelledby="entry-receipt-toggle">
              <Stack spacing={1.5}>
                <Typography variant="body2">AIが題名・合計金額・日付・品目・支払方法を読み取ります。商品ごとのお会計を計算したいときは「商品を読んで割り勘」を選んでください。</Typography>
                {!configLoading && !aiAvailable && <Alert severity="info">{s.account ? 'AI読み取りは準備中、または設定を確認できません。通常の読み取りと手入力は利用できます。' : 'レシート読み取りにはログインが必要です。手入力はそのまま利用できます。'}</Alert>}
                <Button disabled={reading || configLoading || !aiAvailable} startIcon={<CameraAltRoundedIcon />} onClick={() => { receiptMode.current = 'ai'; receiptItemsMode.current = false; receiptRef.current?.click() }}>{reading && receiptMode.current === 'ai' && !receiptItemsMode.current ? 'AIで読み取り中…' : 'AIでレシートを読み取る'}</Button>
                <Button variant="outline" disabled={reading || configLoading || !aiAvailable} startIcon={<CalculateRoundedIcon />} onClick={() => { receiptMode.current = 'ai'; receiptItemsMode.current = true; receiptRef.current?.click() }}>{reading && receiptItemsMode.current ? '商品を読み取り中…' : '商品を読んで割り勘'}</Button>
                <Button variant="text" disabled={reading || !s.account} onClick={() => { receiptMode.current = 'local'; receiptItemsMode.current = false; receiptRef.current?.click() }}>{reading && receiptMode.current === 'local' ? '読み取り中…' : '通常の読み取りを使う（外部AI送信なし）'}</Button>
              </Stack>
              <input ref={receiptRef} type="file" accept="image/*" hidden onChange={async (event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (!file) return
                if (receiptMode.current === 'ai' && !aiAvailable) return
                setReading(true)
                try {
                  const result = await s.readReceipt(file, receiptMode.current, receiptItemsMode.current)
                  if (result && mounted.current) { setReceiptWantsSplit(receiptItemsMode.current); setReceiptResult(result) }
                } finally { if (mounted.current) setReading(false) }
              }} />
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>AI読み取りでは、レシート画像と登録済みの品目名をOpenAIへ送信します。画像内の情報も送信されます。読み取りは誤ることがあります。カード末尾4桁は「決済」で登録できます。読み取れない項目は手入力してください。通常の読み取りは店名・金額・日付のみです。</Typography>
              {receiptNotice && <Alert severity="info" sx={{ mt: 1.5 }}>{receiptNotice}</Alert>}
            </div>
          </Collapse>
        </div>}
        <IonList className="entry-input-list" lines="none" aria-label="記録内容">
          <IonItem className="entry-input-row">
            <IonInput
              label="タイトル"
              labelPlacement="start"
              value={draft.title}
              onIonInput={(event) => patch({ title: event.detail.value ?? '' })}
              placeholder="未入力なら「その他」"
              enterKeyHint="next"
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return
                event.preventDefault()
                fieldNavigation.open('category')
              }}
            />
          </IonItem>
          {suggestions.length > 0 && <div className="entry-input-note"><Typography variant="caption" color="text.secondary">同じタイトルの過去の記録から（押したときだけ反映）</Typography>{suggestions.map((suggestion) => <Button key={`${suggestion.category}:${suggestion.paymentMethodId}`} variant="outline" sx={{ mt: 0.75 }} onClick={() => patch({ category: suggestion.category, ...(draft.type === TYPE_EXPENSE ? { paymentMethodId: suggestion.paymentMethodId } : {}) })}>{suggestion.category}{suggestion.paymentName && ` / ${suggestion.paymentName}`}を反映（{suggestion.count}件）</Button>)}</div>}
          <IonItem className="entry-input-row">
            <span className="entry-input-label entry-select-label" id="category-label" onClick={() => fieldNavigation.open('category')}>品目</span>
            <Select {...fieldNavigation.selectProps('category')} variant="standard" disableUnderline labelId="category-label" displayEmpty renderValue={(value) => value || '選択してください'} value={draft.category} onChange={(e) => patch({ category: e.target.value })}>
              {listCategoryNames(s.categories, draft.type, draft.category).map((name) => <MenuItem key={name} value={name} onClick={() => fieldNavigation.advanceAfterSelection(isIncome ? 'account' : 'payment')}>{name}</MenuItem>)}
            </Select>
          </IonItem>
          {!isIncome && (
            <>
              <IonItem className="entry-input-row">
                <span className="entry-input-label entry-select-label" id="payment-label" onClick={() => fieldNavigation.open('payment')}>決済方法</span>
                <Select {...fieldNavigation.selectProps('payment')} variant="standard" disableUnderline labelId="payment-label" displayEmpty renderValue={() => selectedPaymentName} value={draft.paymentMethodId} onChange={(e) => patch({ paymentMethodId: e.target.value })}>
                  {!draft.paymentMethodId && <MenuItem value="" onClick={() => fieldNavigation.advanceAfterSelection('account')}>選択してください</MenuItem>}
                  {!!draft.paymentMethodId && !selectedPayment && <MenuItem value={draft.paymentMethodId} disabled>削除済みの決済方法</MenuItem>}
                  {PAYMENT_TYPES.flatMap((type) => {
                    const methods = s.paymentMethods.filter((method) => method.type === type)
                    if (methods.length === 0) return []
                    return [
                      <PaymentGroupHeader key={`${type}-header`}>{PAYMENT_TYPE_LABELS[type]}</PaymentGroupHeader>,
                      ...methods.map((method) => <MenuItem key={method.id} value={method.id} onClick={() => fieldNavigation.advanceAfterSelection(type === 'credit' || type === 'prepaid' ? 'date' : 'account')}>{method.name}{method.cardLastFour ? `（末尾 ${method.cardLastFour}）` : ''}</MenuItem>),
                    ]
                  })}
                </Select>
              </IonItem>
              {selectedPrepaidBalance && <div className="entry-input-note"><Typography variant="caption" color="text.secondary">現在残高 {yen(selectedPrepaidBalance.balance)}</Typography></div>}
              {selectedPayment?.type === 'credit' && (
                <Typography component="div" className="entry-input-note" variant="caption" color="text.secondary">
                  {selectedPayment.closingDay === 31 ? '月末' : `${selectedPayment.closingDay}日`}締め・{selectedPayment.paymentDay === 31 ? '月末' : `${selectedPayment.paymentDay}日`}引き落とし予定（今回分: {new Date(expectedWithdrawalDate(draft.purchasedAtMillis, selectedPayment.closingDay, selectedPayment.paymentDay)).toLocaleDateString('ja-JP')}）
                </Typography>
              )}
            </>
          )}
          {(isIncome || !selectedPayment || !['credit', 'prepaid'].includes(selectedPayment.type)) && <div className="entry-account-row"><CashAccountSelect
            label={isIncome ? '入金先の口座・財布' : '支出元の口座・財布'}
            value={draft.cashAccountId ?? (draft.editingId ? s.expenses.find((row) => row.id === draft.editingId)?.cashAccountId ?? '' : isIncome ? '' : selectedPayment?.cashAccountId ?? '')}
            onChange={(cashAccountId) => patch({ cashAccountId })}
            selectProps={fieldNavigation.selectProps('account')}
            onSelect={() => fieldNavigation.advanceAfterSelection('date')}
          /></div>}
          <IonItem className="entry-input-row entry-date-row">
            <label className="entry-input-label" htmlFor="entry-date">記録日時</label>
            <input id="entry-date" type="datetime-local" ref={fieldNavigation.dateRef} value={toLocalInput(draft.purchasedAtMillis)} onChange={(event) => patch({ purchasedAtMillis: fromLocalInput(event.target.value) })} />
          </IonItem>
          <div className="entry-date-actions">
            <IonButton fill="clear" size="small" onClick={() => patch({ purchasedAtMillis: now() })}>
              現在の日時を入力
            </IonButton>
          </div>
        </IonList>

        {!isIncome && (
          <>
            <Accordion disableGutters elevation={0} sx={optionStyle} expanded={splitExpanded ?? (draft.splits.length > 0 || !!draft.receiptSplit?.items.length)} onChange={(_, expanded) => setSplitExpanded(expanded)}>
              <AccordionSummary expandIcon={<ExpandMoreRoundedIcon />} id="entry-split-toggle" aria-controls="entry-split-panel">
                <Typography fontWeight={600}>割り勘</Typography>
                <Typography color="text.secondary" className="entry-split-status">
                  {draft.splits.length > 0 ? `${draft.splits.length}人` : draft.receiptSplit?.items.length ? '商品別に入力中' : 'なし'}
                </Typography>
              </AccordionSummary>
              <AccordionDetails>
                <Button variant="outline" startIcon={<CalculateRoundedIcon />} onClick={openReceiptSplit} sx={{ mb: 2 }}>{draft.receiptSplit?.items.length ? `商品を選んで計算（${draft.receiptSplit.items.length}行）` : '商品を選んで計算・手入力'}</Button>
                {s.members.length === 0 && draft.splits.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">「割り勘」タブでメンバーを追加すると、この支出から他の人の負担を割り当てられます。</Typography>
                ) : (
                  <Stack spacing={2}>
                    {draft.splits.map((split, index) => (
                      <Stack key={index} direction="row" alignItems="center" spacing={1}>
                        <FormControl fullWidth>
                          <InputLabel id={`member-${index}`}>人</InputLabel>
                          <Select labelId={`member-${index}`} label="人" value={split.memberId} onChange={(e) => { const next = [...draft.splits]; next[index] = { ...next[index], memberId: e.target.value }; patch({ splits: next }) }}>
                            {!s.members.some((member) => member.id === split.memberId) && <MenuItem value={split.memberId} disabled>削除されたメンバー（選び直してください）</MenuItem>}
                            {s.members.map((member) => <MenuItem key={member.id} value={member.id}>{member.name}</MenuItem>)}
                          </Select>
                        </FormControl>
                        <Field onCalculate={(value) => { const next = [...draft.splits]; next[index] = { ...next[index], amount: value }; patch({ splits: next }) }} label="円" inputMode="numeric" value={split.amount} onChange={(e) => { const next = [...draft.splits]; next[index] = { ...next[index], amount: e.target.value.replace(/[^0-9]/g, '') }; patch({ splits: next }) }} sx={{ maxWidth: 165 }} />
                        <IconButton aria-label="削除" onClick={() => patch({ splits: draft.splits.filter((_, itemIndex) => itemIndex !== index) })}><CloseRoundedIcon /></IconButton>
                      </Stack>
                    ))}
                    <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                      <Button variant="text" disabled={s.members.length === 0} startIcon={<AddRoundedIcon />} onClick={() => patch({ splits: [...draft.splits, { memberId: s.members[0].id, amount: '' }] })} sx={{ width: 'fit-content' }}>人を追加</Button>
                      {draft.splits.length > 0 && (
                        <Button variant="outline" startIcon={<CalculateRoundedIcon />} onClick={fillEqualSplits} sx={{ width: 'fit-content' }}>均等割りを入力</Button>
                      )}
                    </Stack>
                    {draft.splits.length > 0 && (
                      <Box sx={{ pt: 2, borderTop: '1px solid', borderColor: 'divider' }}>
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>「均等割りを入力」を押すと、あなたを含む{draft.splits.length + 1}人で分け、端数はあなたの負担にします。商品別の計算・手入力の金額も使えます。</Typography>
                        <Stack direction="row" justifyContent="space-between"><Typography variant="body2" color="text.secondary">他の人の負担 計</Typography><Typography variant="body2">{yen(splitTotal)}</Typography></Stack>
                        <Stack direction="row" justifyContent="space-between" sx={{ mt: 1 }}><Typography fontWeight={700}>あなたの負担（統計に反映）</Typography><Typography fontWeight={700} color={amount - splitTotal < 0 ? 'error.main' : 'success.main'}>{yen(amount - splitTotal)}</Typography></Stack>
                      </Box>
                    )}
                  </Stack>
                )}
              </AccordionDetails>
            </Accordion>
          </>
        )}

        {duplicates.length > 0 && <Alert severity="warning" sx={{ mt: 2 }}>同じ日・金額{isIncome ? '' : '・決済方法'}の記録が{duplicates.length}件あります。保存前に重複を確認してください。</Alert>}
        {s.account && !draft.editingId && !isIncome && <GmailImport mode="candidates" onImport={importGmailDraft} focusRequest={gmailFocusRequest} />}
        <div className="entry-form-actions">
          <Typography variant="caption" color="text.secondary">{draftStatus} 画像は保存せず、別端末には同期しません。</Typography>
          <IonButton fill="clear" size="small" disabled={reading || saving} onClick={discardInput} color="danger">破棄</IonButton>
        </div>
      </div>
      <EntrySaveBar disabled={reading || saving} onSave={() => void save()}>
        {saving ? '保存中…' : draft.editingId ? '更新' : '保存'}
      </EntrySaveBar>
      {duplicateConfirmedDraft && <Modal title="同じ内容の記録があります" onClose={() => setDuplicateConfirmedDraft(null)}><Stack spacing={1.5}>
        <Typography>同日・同額{isIncome ? '' : '・同じ決済方法'}の記録です。別の買い物なら、そのまま保存できます。自動では統合・削除しません。</Typography>
        {findDuplicateExpenses(duplicateConfirmedDraft, s.expenses).slice(0, 5).map((row) => <Typography key={row.id}>{row.title} ・ {yen(row.amountYen)} ・ {new Date(row.purchasedAtMillis).toLocaleString('ja-JP')}</Typography>)}
        <Button disabled={saving} onClick={() => { setDuplicateConfirmedDraft(null); void save(true) }}>重複ではないので保存する</Button>
        <Button variant="outline" onClick={() => setDuplicateConfirmedDraft(null)}>入力に戻る</Button>
      </Stack></Modal>}
      {receiptResult && <Modal title="読み取り候補を確認" onClose={() => setReceiptResult(null)}><Stack spacing={1.5}>
        <Typography>題名：{receiptResult.title || '読み取れませんでした'}</Typography>
        <Typography>金額：{receiptResult.amountYen > 0 ? yen(receiptResult.amountYen) : '確認してください'}</Typography>
        <Typography>日付：{receiptDateMillis(receiptResult.date) !== null ? receiptResult.date : '確認してください'}</Typography>
        <Typography>品目：{receiptCategory || '自動選択なし'}</Typography>
        <Typography sx={{ overflowWrap: 'anywhere' }}>読み取った支払方法：{receiptResult.paymentLabel || '読み取れませんでした'}{receiptResult.cardLastFour && `（末尾 ${receiptResult.cardLastFour}）`}</Typography>
        <Typography sx={{ overflowWrap: 'anywhere' }}>記録する決済方法：{s.paymentMethods.find((method) => method.id === paymentMatch?.id)?.name || (selectedPayment ? `${selectedPayment.name}（現在の選択を維持）` : '自動選択なし')}</Typography>
        {receiptResult.engine === 'openai' && <Alert severity={paymentMatch?.id ? 'info' : 'warning'}>{paymentMatch?.message}</Alert>}
        {receiptResult.warnings.map((warning, index) => <Alert key={index} severity="warning">{warning}</Alert>)}
        {receiptWantsSplit && <Alert severity="info">商品明細 {receiptResult.items.length}行。反映後に商品を頼んだ人を選べます。読めなかった行や金額は手入力してください。商品読み取りは通常のAI読み取りより時間・出力トークンが増える場合があります。</Alert>}
        <Typography variant="body2" color="text.secondary">読み取れた項目を入力欄へ反映します。読み取れなかった項目は現在の入力を維持します。決済方法を含め、反映後に確認・修正してください。この操作だけでは保存されません。</Typography>
        <Button onClick={applyReceipt}>{receiptWantsSplit ? '候補を反映して商品を選ぶ' : '候補を入力欄に反映する'}</Button>
        <Button variant="text" onClick={() => setReceiptResult(null)}>反映せず閉じる</Button>
      </Stack></Modal>}
      {receiptSplitOpen && draft.receiptSplit && <ReceiptSplitCalculator value={draft.receiptSplit} totalAmount={draft.amountYen} members={s.members}
        onChange={(value) => patch({ receiptSplit: value })} onTotalChange={(value) => patch({ amountYen: value })} onClose={() => setReceiptSplitOpen(false)}
        onApply={(allocations) => {
          if (allocations.some((row) => row.participantId !== SELF_PARTICIPANT && !s.members.some((member) => !member.deleted && `member:${member.id}` === row.participantId))) { s.notify('割り勘メンバーが変更されています。選び直してください', 'error'); return }
          patch({ splits: allocations.filter((row) => row.participantId !== SELF_PARTICIPANT && row.amountYen > 0).map((row) => ({ memberId: row.participantId.slice('member:'.length), amount: String(row.amountYen) })) })
          setSplitExpanded(true)
          setReceiptSplitOpen(false)
          s.notify('商品から計算した人別金額を反映しました。内容を確認して保存してください。')
        }} />}
    </div>
  )
}
