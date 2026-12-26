import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { IonButton, IonCardContent, IonFooter, IonIcon, IonInput, IonItem, IonList } from '@ionic/react'
import { addOutline, backspaceOutline, calculatorOutline, calendarOutline, cameraOutline, cardOutline, chevronDownOutline, closeOutline, createOutline, pricetagOutline } from 'ionicons/icons'
import { Box, Stack, Typography } from '@mui/material'
import { Button, Card, Field, LargeTitle, Modal, Notice, fromLocalInput, toLocalInput, yen } from '../components/ui'
import { apiReceiptConfig, type OcrResult } from '../api'
import { AmountCalculator } from '../components/AmountCalculator'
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
import { changeKeypadAmount, hasNewDuplicateSplitMembers, isPaymentEntry, prepareQuickEntry, quickEntryKeys, switchQuickEntryType, type QuickEntryAccounts } from '../entries/quickEntry'
import { useYenField } from '../components/useYenField'
import { listCategoryNames } from '../domain/categories'
import { PAYMENT_TYPES, PAYMENT_TYPE_LABELS, TYPE_EXPENSE, TYPE_INCOME, newId, now } from '../types'
import './AddScreen.css'

function focusAfterSelection(field: React.RefObject<HTMLElement>) {
  requestAnimationFrame(() => field.current?.focus())
}

function EntrySaveBar({ children, disabled, onDiscard, onSave }: {
  children: ReactNode
  disabled: boolean
  onDiscard: () => void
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

  return <IonFooter id="kakeibo-toast-anchor" className="entry-save-bar" style={{ '--entry-keyboard-overlap': `${viewportOverlap}px` } as CSSProperties}>
    <IonButton type="button" className="entry-discard" disabled={disabled} onClick={onDiscard}>破棄</IonButton>
    <IonButton type="button" disabled={disabled} onClick={onSave}>{children}</IonButton>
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
  const [draft, setDraft] = useState<ExpenseDraft>(() => prepareQuickEntry(initial ?? emptyDraft(), importKey))
  const accountsByEntryType = useRef<QuickEntryAccounts>({})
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
  const patch = (value: Partial<ExpenseDraft>) => {
    if (value.paymentMethodId !== undefined && value.cashAccountId === undefined) value.cashAccountId = s.paymentMethods.find((row) => row.id === value.paymentMethodId)?.cashAccountId ?? ''
    setDirty(true)
    setDuplicateConfirmedDraft(null)
    setDraft((current) => ({ ...current, ...value }))
  }
  const amountField = useYenField(draft.amountYen, (amountYen) => patch({ amountYen }), { max: MAX_ENTRY_YEN, refundHint: draft.type === TYPE_EXPENSE })
  const [editingAmount, setEditingAmount] = useState(false)
  const [calculatorOpen, setCalculatorOpen] = useState(false)
  const categoryRef = useRef<HTMLSelectElement>(null)
  const paymentRef = useRef<HTMLSelectElement>(null)
  const accountRef = useRef<HTMLSelectElement>(null)
  const dateRef = useRef<HTMLInputElement>(null)
  const zeroAmount = parseYenAmount(draft.amountYen).error === 'zero'
  const entryTitle = initial?.editingId ? '編集' : '記録する'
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
  const save = async (entry: ExpenseDraft, confirmed = false) => {
    if (savingRef.current) return
    if (!entry.editingId && entry.type !== TYPE_EXPENSE && isPaymentEntry(entry.source, importKey)) {
      s.notify('取り込んだ決済は支出として保存してください。', 'error')
      return
    }
    if (amountField.validate() === undefined) return
    const savedSplits = entry.editingId ? s.splitsOfExpense(entry.editingId) : []
    if (entry.type === TYPE_EXPENSE && hasNewDuplicateSplitMembers(entry.splits, savedSplits)) {
      setSplitExpanded(true)
      s.notify('同じメンバーの行が追加されています。メンバーを選び直すか、追加した行を削除してください。', 'error')
      return
    }
    if (!confirmed && duplicates.length > 0) { setDuplicateConfirmedDraft(entry); return }
    const draft = entry.type === TYPE_INCOME && entry.splits.length > 0 ? { ...entry, splits: [] } : entry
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
  const requestDiscard = () => {
    if (dirty) setConfirmDiscard(true)
    else discardInput()
  }

  if (recoverable) {
    return <div className="entry-screen-body">
      {!onTitleChange && <LargeTitle>{entryTitle}</LargeTitle>}
      <Card><IonCardContent>
        <Stack spacing={1.5}>
          <Typography component="h2" variant="h6">入力途中の下書きがあります</Typography>
          <Typography variant="body2" color="text.secondary">
            {recoverable.type === TYPE_INCOME ? '収入' : recoverable.type === TYPE_EXPENSE ? '支出' : '種類未選択'}
            {' ・ '}{recoverable.title || 'タイトル未入力'}{' ・ '}
            {recoverable.amountYen ? `${recoverable.amountYen}円` : '金額未入力'}
          </Typography>
          <Button onClick={() => {
            setDraft(prepareQuickEntry(recoverable, importKey))
            setDirty(true)
            setRecoverable(null)
            setSplitExpanded(null)
          }}>下書きを続ける</Button>
          <Button variant="outline" onClick={() => {
            setDiscardFailed(false)
            setConfirmDiscard(true)
          }}>下書きを破棄する</Button>
        </Stack>
      </IonCardContent></Card>
      {confirmDiscard && <Modal title="下書きを破棄しますか？" onClose={() => setConfirmDiscard(false)}>
        <Stack spacing={2}>
          <Typography variant="body2">入力途中の内容をこの端末から削除します。</Typography>
          {discardFailed && <Notice tone="error">下書きを削除できませんでした。もう一度お試しください。</Notice>}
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

  const isIncome = draft.type === TYPE_INCOME
  const lockType = !!draft.editingId || isPaymentEntry(draft.source, importKey) || reading || saving
  const changeType = (type: typeof TYPE_EXPENSE | typeof TYPE_INCOME) => {
    if (lockType || savingRef.current) return
    const result = switchQuickEntryType(draft, type, accountsByEntryType.current, importKey)
    if (!result) return
    accountsByEntryType.current = result.accounts
    patch(result.changes)
  }
  const showingSplit = splitExpanded ?? (draft.splits.length > 0 || !!draft.receiptSplit?.items.length)
  const amountText = !editingAmount && /^\d{1,10}$/.test(draft.amountYen)
    ? Number(draft.amountYen).toLocaleString('ja-JP')
    : draft.amountYen
  const draftStatus = zeroAmount
    ? '金額が0円の間は下書きに保存しません。'
    : dirty && !draftStorageFailed ? '下書きをこの端末に保存しています。' : '入力途中の内容はこの端末の下書きに保存します。'
  const amount = parseYenAmount(draft.amountYen, MAX_ENTRY_YEN).amount ?? 0
  const assignedMemberIds = new Set(draft.splits.map((split) => split.memberId))
  const activeMembers = s.members.filter((member) => !member.deleted)
  const nextSplitMember = activeMembers.find((member) => !assignedMemberIds.has(member.id))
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
  const cashAccountId = draft.cashAccountId ?? (draft.editingId
    ? s.expenses.find((row) => row.id === draft.editingId)?.cashAccountId ?? ''
    : isIncome ? '' : selectedPayment?.cashAccountId ?? '')
  const showCashAccount = (s.cashAccounts.length > 0 || !!cashAccountId) &&
    (isIncome || !selectedPayment || !['credit', 'prepaid'].includes(selectedPayment.type))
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
        {draftStorageFailed && <Notice tone="warning" sx={{ mb: 2 }}>{zeroAmount ? 'この端末に残っている下書きを削除できませんでした。' : 'この端末に下書きを保存できません。画面を閉じる前に明細を保存してください。'}</Notice>}
        <div className="entry-type" role="group" aria-label="記録の種類">
          <button type="button" aria-pressed={!isIncome} disabled={lockType} onClick={() => changeType(TYPE_EXPENSE)}>支出</button>
          <button type="button" aria-pressed={isIncome} disabled={lockType} onClick={() => changeType(TYPE_INCOME)}>収入</button>
        </div>
        <div className="entry-amount" data-invalid={amountField.field.error || undefined}>
          <div className="entry-amount-control" data-long={amountText.length > 8 || undefined}>
            <label htmlFor="entry-amount" className="entry-visually-hidden">金額（円）</label>
            <span className="entry-currency" aria-hidden="true">¥</span>
            <input id="entry-amount" className="entry-amount-input" type="text"
              ref={amountField.field.inputRef} inputMode={amountField.field.inputMode}
              value={amountText} placeholder="0" onChange={amountField.field.onChange}
              onFocus={() => setEditingAmount(true)} onBlur={() => setEditingAmount(false)}
              autoComplete="off" spellCheck={false} aria-invalid={amountField.field.error || undefined}
              aria-describedby={amountField.field.helperText ? 'entry-amount-hint' : undefined}
              style={{ '--entry-amount-width': `${Math.max(1, Math.min(amountText.length, 13))}ch` } as CSSProperties} />
            <IonButton className="entry-calculator" fill="clear" type="button" aria-label="金額（円）を電卓で計算"
              onClick={() => setCalculatorOpen(true)}>
              <IonIcon icon={calculatorOutline} slot="icon-only" aria-hidden="true" />
            </IonButton>
          </div>
          {amountField.field.helperText && <div id="entry-amount-hint" className="entry-amount-hint" role="alert">{amountField.field.helperText}</div>}
        </div>
        <div className="entry-title-row">
          <IonIcon icon={createOutline} aria-hidden="true" />
            <IonInput
              aria-label="タイトル"
              value={draft.title}
              onIonInput={(event) => patch({ title: event.detail.value ?? '' })}
              placeholder="タイトル（任意）"
              enterKeyHint="next"
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return
                event.preventDefault()
                const category = categoryRef.current
                category?.focus()
                // Some browsers expose focus only for programmatic select controls.
                try { category?.showPicker?.() } catch { /* The user can open the focused field. */ }
              }}
            />
        </div>
        <IonList className="entry-input-list" lines="none" aria-label="記録内容">
          {suggestions.length > 0 && <div className="entry-input-note"><Typography variant="caption" color="text.secondary">同じタイトルの過去の記録から（押したときだけ反映）</Typography>{suggestions.map((suggestion) => <Button key={`${suggestion.category}:${suggestion.paymentMethodId}`} variant="outline" sx={{ mt: 0.75 }} onClick={() => patch({ category: suggestion.category, ...(draft.type === TYPE_EXPENSE ? { paymentMethodId: suggestion.paymentMethodId } : {}) })}>{suggestion.category}{suggestion.paymentName && ` / ${suggestion.paymentName}`}を反映（{suggestion.count}件）</Button>)}</div>}
          <IonItem className="entry-input-row">
            <IonIcon icon={pricetagOutline} className="entry-row-icon" aria-hidden="true" />
            <label className="entry-input-label" htmlFor="entry-category">品目</label>
            <select id="entry-category" ref={categoryRef} value={draft.category} onChange={(event) => {
              patch({ category: event.target.value })
              focusAfterSelection(isIncome ? showCashAccount ? accountRef : dateRef : paymentRef)
            }}>
              {!draft.category && <option value="">選択してください</option>}
              {listCategoryNames(s.categories, draft.type, draft.category).map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </IonItem>
          {!isIncome && (
            <>
              <IonItem className="entry-input-row">
                <IonIcon icon={cardOutline} className="entry-row-icon" aria-hidden="true" />
                <label className="entry-input-label" htmlFor="entry-payment">決済方法</label>
                <select id="entry-payment" ref={paymentRef} value={draft.paymentMethodId} onChange={(event) => {
                  const paymentMethodId = event.target.value
                  patch({ paymentMethodId })
                  const type = s.paymentMethods.find((method) => method.id === paymentMethodId)?.type
                  focusAfterSelection(type === 'credit' || type === 'prepaid' || !s.cashAccounts.length ? dateRef : accountRef)
                }}>
                  {!draft.paymentMethodId && <option value="">選択してください</option>}
                  {!!draft.paymentMethodId && !selectedPayment && <option value={draft.paymentMethodId} disabled>削除済みの決済方法</option>}
                  {PAYMENT_TYPES.map((type) => {
                    const methods = s.paymentMethods.filter((method) => method.type === type)
                    if (!methods.length) return null
                    return <optgroup key={type} label={PAYMENT_TYPE_LABELS[type]}>
                      {methods.map((method) => <option key={method.id} value={method.id}>{method.name}{method.cardLastFour ? `（末尾 ${method.cardLastFour}）` : ''}</option>)}
                    </optgroup>
                  })}
                </select>
              </IonItem>
              {selectedPrepaidBalance && <div className="entry-input-note"><Typography variant="caption" color="text.secondary">現在残高 {yen(selectedPrepaidBalance.balance)}</Typography></div>}
              {selectedPayment?.type === 'credit' && (
                <Typography component="div" className="entry-input-note" variant="caption" color="text.secondary">
                  {selectedPayment.closingDay === 31 ? '月末' : `${selectedPayment.closingDay}日`}締め・{selectedPayment.paymentDay === 31 ? '月末' : `${selectedPayment.paymentDay}日`}引き落とし予定（今回分: {new Date(expectedWithdrawalDate(draft.purchasedAtMillis, selectedPayment.closingDay, selectedPayment.paymentDay)).toLocaleDateString('ja-JP')}）
                </Typography>
              )}
            </>
          )}
          {showCashAccount && <div className="entry-account-row"><CashAccountSelect
            label={isIncome ? '入金先の口座・財布' : '支出元の口座・財布'}
            value={cashAccountId}
            onChange={(cashAccountId) => patch({ cashAccountId })}
            selectRef={accountRef}
            inline
            onSelect={() => focusAfterSelection(dateRef)}
          /></div>}
          <IonItem className="entry-input-row entry-date-row">
            <div className="entry-date-layout">
              <label className="entry-input-label" htmlFor="entry-date">
                <IonIcon icon={calendarOutline} className="entry-row-icon" aria-hidden="true" />
                記録日時
              </label>
              <input id="entry-date" type="datetime-local" ref={dateRef} value={toLocalInput(draft.purchasedAtMillis)} onChange={(event) => patch({ purchasedAtMillis: fromLocalInput(event.target.value) })} />
            </div>
          </IonItem>
        </IonList>

        {!isIncome && (
          <div className="entry-split">
            <IonButton id="entry-split-toggle" className="entry-split-toggle" type="button" fill="clear"
              aria-expanded={showingSplit} aria-controls="entry-split-panel" onClick={() => setSplitExpanded(!showingSplit)}>
              <IonIcon slot="start" icon={showingSplit ? chevronDownOutline : addOutline} aria-hidden="true" />
              {draft.splits.length > 0 ? `割り勘（${draft.splits.length}人）` : draft.receiptSplit?.items.length ? '割り勘（商品別に入力中）' : '割り勘を追加'}
            </IonButton>
            <div id="entry-split-panel" className="entry-split-content" role="region" aria-labelledby="entry-split-toggle" hidden={!showingSplit}>
                <Button variant="outline" startIcon={<IonIcon icon={calculatorOutline} />} onClick={openReceiptSplit} sx={{ mb: 2 }}>{draft.receiptSplit?.items.length ? `商品を選んで計算（${draft.receiptSplit.items.length}行）` : '商品を選んで計算・手入力'}</Button>
                {activeMembers.length === 0 && draft.splits.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">「割り勘」タブでメンバーを追加すると、この支出から他の人の負担を割り当てられます。</Typography>
                ) : (
                  <Stack spacing={2}>
                    {draft.splits.map((split, index) => (
                      <Stack key={index} direction="row" alignItems="center" spacing={1}>
                        <IonItem className="entry-split-person" lines="none">
                          <select aria-label={`人（${index + 1}）`} value={split.memberId} onChange={(e) => { const next = [...draft.splits]; next[index] = { ...next[index], memberId: e.target.value }; patch({ splits: next }) }}>
                            {!activeMembers.some((member) => member.id === split.memberId) && <option value={split.memberId} disabled>削除されたメンバー（選び直してください）</option>}
                            {activeMembers.filter((member) => member.id === split.memberId || !assignedMemberIds.has(member.id)).map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
                          </select>
                        </IonItem>
                        <Field onCalculate={(value) => { const next = [...draft.splits]; next[index] = { ...next[index], amount: value }; patch({ splits: next }) }} label="円" inputMode="numeric" value={split.amount} onChange={(e) => { const next = [...draft.splits]; next[index] = { ...next[index], amount: e.target.value.replace(/[^0-9]/g, '') }; patch({ splits: next }) }} sx={{ maxWidth: 165 }} />
                        <IonButton className="entry-split-remove" fill="clear" aria-label="削除" onClick={() => patch({ splits: draft.splits.filter((_, itemIndex) => itemIndex !== index) })}><IonIcon slot="icon-only" icon={closeOutline} aria-hidden="true" /></IonButton>
                      </Stack>
                    ))}
                    <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                      <Button variant="text" disabled={!nextSplitMember} startIcon={<IonIcon icon={addOutline} />} onClick={() => {
                        if (nextSplitMember) patch({ splits: [...draft.splits, { memberId: nextSplitMember.id, amount: '' }] })
                      }} sx={{ width: 'fit-content' }}>人を追加</Button>
                      {draft.splits.length > 0 && (
                        <Button variant="outline" startIcon={<IonIcon icon={calculatorOutline} />} onClick={fillEqualSplits} sx={{ width: 'fit-content' }}>均等割りを入力</Button>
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
            </div>
          </div>
        )}

        <div className="entry-keypad" role="group" aria-label="金額のテンキー">
          {quickEntryKeys.map((key) => <button type="button" key={key}
            aria-label={key === 'backspace' ? '末尾を1文字消す' : key} aria-controls="entry-amount"
            onClick={() => amountField.field.onCalculate(changeKeypadAmount(draft.amountYen, key))}>
            {key === 'backspace' ? <IonIcon icon={backspaceOutline} aria-hidden="true" /> : key}
          </button>)}
        </div>
        <output className="entry-visually-hidden" htmlFor="entry-amount" aria-live="polite">{amountText ? `${amountText}円` : '金額未入力'}</output>
        {duplicates.length > 0 && <Notice tone="warning" sx={{ mt: 1 }}>同じ日・金額{isIncome ? '' : '・決済方法'}の記録が{duplicates.length}件あります。保存前に重複を確認してください。</Notice>}
        <div className="entry-extra-actions">
          {!isIncome && <IonButton className="entry-receipt-toggle" fill="clear" size="small" type="button"
            id="entry-receipt-toggle" aria-expanded={receiptExpanded} aria-controls="entry-receipt-panel"
            onClick={() => setReceiptExpanded((expanded) => !expanded)}>
            <IonIcon icon={cameraOutline} slot="start" aria-hidden="true" />
            レシートから入力
            <IonIcon icon={chevronDownOutline} slot="end" aria-hidden="true" />
          </IonButton>}
          <IonButton fill="clear" size="small" type="button" onClick={() => patch({ purchasedAtMillis: now() })}>
            現在の日時を入力
          </IonButton>
        </div>
        {!isIncome && <div className="entry-receipt-panel" hidden={!receiptExpanded} id="entry-receipt-panel" role="region" aria-labelledby="entry-receipt-toggle">
              <Stack spacing={1.5}>
                <Typography variant="body2">AIが題名・合計金額・日付・品目・支払方法を読み取ります。商品ごとのお会計を計算したいときは「商品を読んで割り勘」を選んでください。</Typography>
                {!configLoading && !aiAvailable && <Notice tone="info">{s.account ? 'AI読み取りは準備中、または設定を確認できません。通常の読み取りと手入力は利用できます。' : 'レシート読み取りにはログインが必要です。手入力はそのまま利用できます。'}</Notice>}
                <Button disabled={reading || configLoading || !aiAvailable} startIcon={<IonIcon icon={cameraOutline} />} onClick={() => { receiptMode.current = 'ai'; receiptItemsMode.current = false; receiptRef.current?.click() }}>{reading && receiptMode.current === 'ai' && !receiptItemsMode.current ? 'AIで読み取り中…' : 'AIでレシートを読み取る'}</Button>
                <Button variant="outline" disabled={reading || configLoading || !aiAvailable} startIcon={<IonIcon icon={calculatorOutline} />} onClick={() => { receiptMode.current = 'ai'; receiptItemsMode.current = true; receiptRef.current?.click() }}>{reading && receiptItemsMode.current ? '商品を読み取り中…' : '商品を読んで割り勘'}</Button>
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
              {receiptNotice && <Notice tone="info" sx={{ mt: 1.5 }}>{receiptNotice}</Notice>}
        </div>}
        {s.account && !draft.editingId && <GmailImport mode="candidates" onImport={importGmailDraft} focusRequest={gmailFocusRequest} />}
        <Typography variant="caption" color="text.secondary" className="entry-draft-note">{draftStatus} 画像は保存せず、別端末には同期しません。</Typography>
      </div>
      <EntrySaveBar disabled={reading || saving} onDiscard={requestDiscard} onSave={() => void save(draft)}>
        {saving ? '保存中…' : draft.editingId ? '更新' : '保存'}
      </EntrySaveBar>
      {calculatorOpen && <AmountCalculator label="金額（円）" initial={draft.amountYen} allowNegative={false}
        onApply={amountField.field.onCalculate} onClose={() => setCalculatorOpen(false)} />}
      {duplicateConfirmedDraft && <Modal title="同じ内容の記録があります" onClose={() => setDuplicateConfirmedDraft(null)}><Stack spacing={1.5}>
        <Typography>同日・同額{isIncome ? '' : '・同じ決済方法'}の記録です。別の買い物なら、そのまま保存できます。自動では統合・削除しません。</Typography>
        {findDuplicateExpenses(duplicateConfirmedDraft, s.expenses).slice(0, 5).map((row) => <Typography key={row.id}>{row.title} ・ {yen(row.amountYen)} ・ {new Date(row.purchasedAtMillis).toLocaleString('ja-JP')}</Typography>)}
        <Button disabled={saving} onClick={() => { setDuplicateConfirmedDraft(null); void save(duplicateConfirmedDraft, true) }}>重複ではないので保存する</Button>
        <Button variant="outline" onClick={() => setDuplicateConfirmedDraft(null)}>入力に戻る</Button>
      </Stack></Modal>}
      {receiptResult && <Modal title="読み取り候補を確認" onClose={() => setReceiptResult(null)}><Stack spacing={1.5}>
        <Typography>題名：{receiptResult.title || '読み取れませんでした'}</Typography>
        <Typography>金額：{receiptResult.amountYen > 0 ? yen(receiptResult.amountYen) : '確認してください'}</Typography>
        <Typography>日付：{receiptDateMillis(receiptResult.date) !== null ? receiptResult.date : '確認してください'}</Typography>
        <Typography>品目：{receiptCategory || '自動選択なし'}</Typography>
        <Typography sx={{ overflowWrap: 'anywhere' }}>読み取った支払方法：{receiptResult.paymentLabel || '読み取れませんでした'}{receiptResult.cardLastFour && `（末尾 ${receiptResult.cardLastFour}）`}</Typography>
        <Typography sx={{ overflowWrap: 'anywhere' }}>記録する決済方法：{s.paymentMethods.find((method) => method.id === paymentMatch?.id)?.name || (selectedPayment ? `${selectedPayment.name}（現在の選択を維持）` : '自動選択なし')}</Typography>
        {receiptResult.engine === 'openai' && <Notice tone={paymentMatch?.id ? 'info' : 'warning'}>{paymentMatch?.message}</Notice>}
        {receiptResult.warnings.map((warning, index) => <Notice key={index} tone="warning">{warning}</Notice>)}
        {receiptWantsSplit && <Notice tone="info">商品明細 {receiptResult.items.length}行。反映後に商品を頼んだ人を選べます。読めなかった行や金額は手入力してください。商品読み取りは通常のAI読み取りより時間・出力トークンが増える場合があります。</Notice>}
        <Typography variant="body2" color="text.secondary">読み取れた項目を入力欄へ反映します。読み取れなかった項目は現在の入力を維持します。決済方法を含め、反映後に確認・修正してください。この操作だけでは保存されません。</Typography>
        <Button onClick={applyReceipt}>{receiptWantsSplit ? '候補を反映して商品を選ぶ' : '候補を入力欄に反映する'}</Button>
        <Button variant="text" onClick={() => setReceiptResult(null)}>反映せず閉じる</Button>
      </Stack></Modal>}
      {confirmDiscard && <Modal title="入力を破棄しますか？" onClose={() => setConfirmDiscard(false)}>
        <Stack spacing={2}>
          <Typography variant="body2">{draft.editingId ? '変更した内容は保存されません。元の明細はそのまま残ります。' : '入力した内容をこの端末から削除します。'}</Typography>
          <Stack direction="row" spacing={1.5}>
            <Button variant="outline" onClick={() => setConfirmDiscard(false)}>入力に戻る</Button>
            <Button color="#D32F2F" onClick={() => { setConfirmDiscard(false); discardInput() }}>破棄する</Button>
          </Stack>
        </Stack>
      </Modal>}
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
