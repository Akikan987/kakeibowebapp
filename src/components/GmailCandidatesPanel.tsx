import { useEffect, useMemo, useRef, useState } from 'react'
import { IonCheckbox } from '@ionic/react'
import { Stack, Typography } from '@mui/material'
import { db } from '../db'
import { listCategoryNames } from '../domain/categories'
import { GmailAccountChangedError, gmailCandidateAction, gmailCandidates, gmailPaymentOptions, gmailRequest, type GmailCandidate, type GmailStatus } from '../imports/gmail'
import { GMAIL_BATCH_LIMIT, gmailBatchConnectionMatches, gmailBatchDraft, gmailBatchDuplicate, gmailBatchDuplicateIds, gmailBatchMethod, gmailCandidateSources, readGmailBatchReceipts, sameGmailCandidate, saveGmailBatchRows, writeGmailBatchReceipt, type GmailBatchReceipt } from '../imports/gmailBatch'
import { pageMatches, readAccount } from '../ledgerSession'
import { useStore } from '../store'
import { DEFAULT_TITLE, PAYMENT_TYPE_LABELS, TYPE_EXPENSE, type Account } from '../types'
import { SelectField } from './SelectField'
import { Button, Modal, Notice, yen } from './ui'
import './GmailCandidatesPanel.css'

export const gmailCandidateKindLabels: Record<GmailCandidate['candidate']['kind'], string> = {
  card_usage: 'カード・決済利用', bank_notice: '銀行入出金', card_bill: 'カード請求',
  prepaid_charge: 'プリペイドチャージ', refund: '返金・取消', unsupported: '内容要確認',
}

const shortDate = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'short' })
const transactionDate = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'short', timeStyle: 'short' })
const itemTitle = (item: GmailCandidate) => item.candidate.merchant || gmailCandidateKindLabels[item.candidate.kind]
const activeTrash = (status: GmailStatus) => status.trashEnabled === true && status.trashCapable === true

function TrashSummary({ status }: { status: GmailStatus }) {
  return <Typography variant="body2" color="text.secondary">{activeTrash(status)
    ? '元メールのゴミ箱移動はオンです。対象メールは支出がサーバーに保存された後に移動します。'
    : '元メールのゴミ箱移動はオフです。'}</Typography>
}

interface BatchChoice { item: GmailCandidate; methodId: string; category: string }

export function GmailCandidatesPanel({ account, status, items, busy, loading, failed, error, onRefresh, onReview, onRemove, onNotice, onClearFeedback, run }: {
  account: Account
  status: GmailStatus
  items: GmailCandidate[]
  busy: boolean
  loading: boolean
  failed: boolean
  error: string
  onRefresh: () => Promise<GmailStatus | undefined>
  onReview: (item: GmailCandidate) => void
  onRemove: (id: string) => void
  onNotice: (message: string) => void
  onClearFeedback: () => void
  run: (operation: () => Promise<void>) => Promise<void>
}) {
  const s = useStore()
  const latest = useRef(s)
  latest.current = s
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const [hashes, setHashes] = useState<{ items: GmailCandidate[]; sources: Map<string, string> }>()
  useEffect(() => {
    let active = true
    void gmailCandidateSources(items).then((sources) => {
      if (active) setHashes({ items, sources })
    }).catch(() => { /* Individual review stays available without batch fingerprints. */ })
    return () => { active = false }
  }, [items])
  const [receipts, setReceipts] = useState(() => readGmailBatchReceipts(localStorage, account.uid))
  const [selecting, setSelecting] = useState(false)
  const [choices, setChoices] = useState(new Map<string, BatchChoice>())
  const [batchStatus, setBatchStatus] = useState<GmailStatus | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [dismissing, setDismissing] = useState<GmailCandidate | null>(null)
  const [retrying, setRetrying] = useState<{ item: GmailCandidate; receipt: GmailBatchReceipt; status: GmailStatus } | null>(null)

  const unavailable = busy || failed || loading
  const batchUnavailable = unavailable || status.lastError === '再接続が必要です'
  const sources = hashes?.items === items ? hashes.sources : undefined
  const eligible = useMemo(() => new Map(items.flatMap((item) => {
    const method = gmailBatchMethod(item, s.paymentMethods)
    const source = sources?.get(item.id)
    if (!method || !source) return []
    const draft = gmailBatchDraft(item, source, method, DEFAULT_TITLE)
    return gmailBatchDuplicate(draft, s.expenses) ? [] : [[item.id, method] as const]
  })), [items, sources, s.paymentMethods, s.expenses])
  const categories = listCategoryNames(s.categories, TYPE_EXPENSE, DEFAULT_TITLE)
  const selectedRows = [...choices.values()]
  const drafts = selectedRows.flatMap((choice) => {
    const method = eligible.get(choice.item.id)
    const source = sources?.get(choice.item.id)
    if (!method || !source || method.id !== choice.methodId || !categories.includes(choice.category) ||
        !sameGmailCandidate(choice.item, items.find((row) => row.id === choice.item.id))) return []
    return [{ id: choice.item.id, draft: gmailBatchDraft(choice.item, source, method, choice.category) }]
  })
  const duplicates = gmailBatchDuplicateIds(drafts, s.expenses)
  const clearChoice = (id: string) => setChoices((previous) => {
    const next = new Map(previous)
    next.delete(id)
    return next
  })
  const updateChoice = (choice: BatchChoice) => setChoices((previous) => new Map(previous).set(choice.item.id, choice))
  const closeBatch = () => { setBatchStatus(null); setConfirmed(false) }

  const hasCurrentOwner = () => {
    const current = readAccount()
    return mounted.current && pageMatches(account.uid) && current?.uid === account.uid && current.token === account.token &&
      latest.current.account?.uid === account.uid && latest.current.account.token === account.token
  }
  const requireOwner = () => {
    if (!hasCurrentOwner()) {
      throw new GmailAccountChangedError('アカウントが切り替わりました。画面を開き直してください')
    }
  }
  const latestItems = async () => {
    requireOwner()
    const rows = gmailCandidates(await gmailRequest(account, 'gmail/candidates'))
    requireOwner()
    return rows
  }
  const requireConnection = async (snapshot: GmailStatus) => {
    requireOwner()
    const current = await gmailRequest<GmailStatus>(account, 'gmail/status')
    requireOwner()
    if (!gmailBatchConnectionMatches(snapshot, current)) throw new Error('Gmailの接続またはゴミ箱の設定が変わりました。候補を確認し直してください。')
  }
  const keepReceipt = (id: string, receipt: GmailBatchReceipt | null) => {
    writeGmailBatchReceipt(localStorage, account.uid, id, receipt)
    if (!mounted.current) return
    setReceipts((old) => {
      const next = new Map(old)
      if (receipt) next.set(id, receipt)
      else next.delete(id)
      return next
    })
  }
  const acknowledge = async (item: GmailCandidate, receipt: GmailBatchReceipt, snapshot: GmailStatus) => {
    requireOwner()
    const saved = await db.expenses.get(receipt.expenseId)
    if (!saved || saved.deleted || saved.type !== TYPE_EXPENSE || saved.source !== receipt.source ||
        saved.title !== item.candidate.merchant || saved.amountYen !== item.candidate.amountYen || saved.purchasedAtMillis !== item.candidate.purchasedAtMillis) {
      throw new Error('保存した支出を確認できません。履歴を確認してください。')
    }
    const [rows] = await Promise.all([latestItems(), requireConnection(snapshot)])
    if (!sameGmailCandidate(item, rows.find((row) => row.id === item.id))) throw new Error('保存後にGmailの候補が変更されました。一覧と履歴を確認してください。')
    requireOwner()
    const result = await gmailCandidateAction(account, item.id, 'imported', receipt.expenseId)
    requireOwner()
    if (!result || typeof result !== 'object' || (result as { ok?: unknown }).ok !== true) throw new Error('Gmailの取込状態を確認できませんでした。')
    keepReceipt(item.id, null)
    onRemove(item.id)
  }
  const saveBatch = async (snapshot: GmailStatus) => {
    try {
      const [freshItems] = await Promise.all([latestItems(), requireConnection(snapshot)])
      const fresh = latest.current
      const freshCategories = listCategoryNames(fresh.categories, TYPE_EXPENSE, DEFAULT_TITLE)
      const freshDrafts = selectedRows.map((choice) => {
        const item = freshItems.find((row) => row.id === choice.item.id)
        const expectedSource = sources?.get(choice.item.id)
        const method = item && gmailBatchMethod(item, fresh.paymentMethods)
        if (!item || !sameGmailCandidate(choice.item, item) || !expectedSource || method?.id !== choice.methodId || !freshCategories.includes(choice.category)) {
          throw new Error('候補または決済・品目の設定が変更されました。候補を確認し直してください。')
        }
        return { id: item.id, item, draft: gmailBatchDraft(item, expectedSource, method, choice.category) }
      })
      if (gmailBatchDuplicateIds(freshDrafts, fresh.expenses).size) throw new Error('同じ内容の候補または記録があります。選択内容と履歴を確認してください。')
      const outcome = await saveGmailBatchRows(freshDrafts, {
        save: async (item, draft) => {
          const [rows] = await Promise.all([latestItems(), requireConnection(snapshot)])
          const current = latest.current
          const method = gmailBatchMethod(item, current.paymentMethods)
          const categories = listCategoryNames(current.categories, TYPE_EXPENSE, DEFAULT_TITLE)
          if (!sameGmailCandidate(item, rows.find((row) => row.id === item.id)) || method?.id !== draft.paymentMethodId ||
              (method.cashAccountId ?? '') !== draft.cashAccountId || !categories.includes(draft.category)) {
            throw new Error('候補または決済・品目の設定が変更されました。候補を確認し直してください。')
          }
          requireOwner()
          return current.saveExpense(draft, { gmailBatchOwner: account.uid })
        },
        record: (item, receipt) => {
          keepReceipt(item.id, receipt)
          if (mounted.current) clearChoice(item.id)
        },
        acknowledge: (item, receipt) => acknowledge(item, receipt, snapshot),
      })
      if (!outcome.ok && outcome.error instanceof GmailAccountChangedError) throw outcome.error
      if (outcome.saved > 0 && mounted.current) onNotice(`${outcome.saved}件の支出を保存しました。`)
      if (!outcome.ok) {
        if (outcome.saved > outcome.acknowledged) throw new Error('支出は保存済みです。Gmail候補の取込状態を再試行できます。')
        throw outcome.error
      }
      if (mounted.current) setSelecting(false)
    } finally {
      if (mounted.current) {
        closeBatch()
        if (hasCurrentOwner()) await onRefresh().catch(() => { /* A refresh failure is displayed with the candidate list. */ })
      }
    }
  }

  return <>
    <div className="gmail-candidate-toolbar">
      <Typography variant="body2" color="text.secondary" role="status">{loading ? '候補を読み込み中…' : `${items.length}件`}</Typography>
      <Button variant="text" disabled={busy || loading} onClick={() => void onRefresh().catch(() => { /* Refresh error is shown below. */ })}>更新</Button>
      {(eligible.size >= 2 || selecting) && <Button variant="text" disabled={selecting ? unavailable : batchUnavailable} aria-pressed={selecting} onClick={() => {
        setSelecting(!selecting)
        setChoices(new Map())
      }}>{selecting ? '選択をやめる' : '複数選択'}</Button>}
    </div>
    {failed && <Notice tone="error">候補を更新できませんでした。通信を確認して、もう一度更新してください。</Notice>}
    {!failed && !loading && !items.length && <Typography variant="body2" color="text.secondary">未確認の候補はありません。</Typography>}
    {!!items.length && <ul className="gmail-candidate-list" aria-label="Gmailの明細候補">
      {items.map((item) => {
        const { candidate } = item
        const availableMethod = eligible.get(item.id)
        const choice = choices.get(item.id)
        const receipt = receipts.get(item.id)
        const canRetry = !!receipt && receipt.source === sources?.get(item.id) && s.expenses.some((row) => !row.deleted && row.id === receipt.expenseId && row.source === receipt.source)
        return <li key={item.id} className="gmail-candidate-row" data-gmail-candidate-id={item.id}>
          {selecting && <div className="gmail-candidate-check">{availableMethod && !canRetry && <IonCheckbox aria-label={`${itemTitle(item)} ${candidate.amountYen === null ? '' : yen(candidate.amountYen)}を選択`} checked={!!choice} disabled={batchUnavailable || (!choice && choices.size >= GMAIL_BATCH_LIMIT)} onIonChange={(event) => {
            if (event.detail.checked) updateChoice({ item, methodId: availableMethod.id, category: DEFAULT_TITLE })
            else clearChoice(item.id)
          }} />}</div>}
          <div className="gmail-candidate-data">
            <p className="gmail-candidate-merchant">{itemTitle(item)}</p>
            <p className="gmail-candidate-meta">{gmailCandidateKindLabels[candidate.kind]} ・ {candidate.purchasedAtMillis ? shortDate.format(candidate.purchasedAtMillis) : '日時不明'}</p>
          </div>
          <p className="gmail-candidate-amount">{candidate.amountYen === null ? '金額不明' : yen(candidate.amountYen)}</p>
          <div className="gmail-candidate-actions">
            {canRetry ? <Button key="retry" aria-label="取込状態を再試行" variant="text" size="small" disabled={batchUnavailable} onClick={() => { onClearFeedback(); setRetrying({ item, receipt, status }) }}>取込状態を再試行</Button>
              : <Button key="review" variant="text" size="small" disabled={unavailable} onClick={() => onReview(item)} aria-label={`${itemTitle(item)}の内容を確認する`}>確認</Button>}
            <Button variant="text" size="small" disabled={unavailable} onClick={() => { onClearFeedback(); setDismissing(item) }} aria-label={`${itemTitle(item)}の候補を除外する`}>除外</Button>
          </div>
        </li>
      })}
    </ul>}
    {selecting && <div className="gmail-candidate-batch-actions">
      <Typography variant="body2" color="text.secondary" role="status">{choices.size}/{GMAIL_BATCH_LIMIT}件を選択中</Typography>
      <Button variant="outline" disabled={batchUnavailable || !choices.size} onClick={() => { onClearFeedback(); setConfirmed(false); setBatchStatus(status) }}>選択した候補を確認</Button>
    </div>}
    {error && !dismissing && <Notice tone="error">{error}</Notice>}

    {batchStatus && <Modal title="選んだGmail候補を確認" dismissible={!busy} onClose={closeBatch}><Stack spacing={2}>
      <Typography variant="subtitle1" fontWeight={700}>{selectedRows.length}件 ・ 合計 {yen(selectedRows.reduce((sum, row) => sum + (row.item.candidate.amountYen ?? 0), 0))}</Typography>
      <TrashSummary status={batchStatus} />
      <Typography variant="body2" color="text.secondary">元メールと実際の支払いを照合してください。速報やAIの抽出結果は、実際の支払いと異なることがあります。</Typography>
      <ul className="gmail-batch-rows">
        {selectedRows.map((choice) => {
          const { item } = choice
          const { candidate } = item
          const matching = eligible.get(item.id)
          const options = gmailPaymentOptions(s.paymentMethods).filter((method) => method.type === candidate.paymentType)
          const validDraft = drafts.some((row) => row.id === item.id)
          return <li key={item.id}>
            <div className="gmail-batch-heading"><strong>{itemTitle(item)}</strong><strong>{yen(candidate.amountYen ?? 0)}</strong></div>
            <Typography variant="caption" color="text.secondary">{candidate.purchasedAtMillis ? transactionDate.format(candidate.purchasedAtMillis) : '日時不明'} ・ カード末尾 {candidate.cardLastFour}</Typography>
            <div className="gmail-batch-fields">
              <SelectField label="決済方法" value={choice.methodId} disabled={busy} onChange={(methodId) => { setConfirmed(false); updateChoice({ ...choice, methodId }) }}>
                {options.map((method) => <option key={method.id} value={method.id}>{method.name}（{PAYMENT_TYPE_LABELS[method.type]}）</option>)}
              </SelectField>
              <SelectField label="品目" value={choice.category} disabled={busy} onChange={(category) => { setConfirmed(false); updateChoice({ ...choice, category }) }}>
                {categories.map((category) => <option key={category} value={category}>{category}</option>)}
              </SelectField>
            </div>
            {!validDraft && <Notice tone="warning">{matching && matching.id !== choice.methodId ? 'メールのカード情報と一致しません。別の決済方法で記録する場合は個別に確認してください。' : '候補の内容が変わったか、似た記録があります。個別に確認してください。'}</Notice>}
            {duplicates.has(item.id) && <Notice tone="warning">同日・同額・同じ決済方法の候補または記録があります。個別に確認してください。</Notice>}
            <Button variant="text" size="small" disabled={busy} onClick={() => { setConfirmed(false); clearChoice(item.id) }}>選択を外す</Button>
          </li>
        })}
      </ul>
      <IonCheckbox className="integration-confirmation" labelPlacement="end" justify="start" checked={confirmed} disabled={batchUnavailable} onIonChange={(event) => setConfirmed(event.detail.checked)}>すべての支払い内容を確認しました</IonCheckbox>
      <Button disabled={batchUnavailable || !confirmed || !drafts.length || drafts.length !== selectedRows.length || duplicates.size > 0 || !gmailBatchConnectionMatches(batchStatus, status)} onClick={() => void run(() => saveBatch(batchStatus))}>{busy ? '保存中…' : `${selectedRows.length}件を保存する`}</Button>
    </Stack></Modal>}

    {dismissing && <Modal title="Gmail候補を除外" dismissible={!busy} onClose={() => setDismissing(null)}><Stack spacing={2}>
      <Typography variant="body2">「{itemTitle(dismissing)}」を候補一覧から除外します。元メールはGmailに残ります。</Typography>
      {error && <Notice tone="error">{error}</Notice>}
      <Button disabled={unavailable} onClick={() => void run(async () => {
        const rows = await latestItems()
        if (!sameGmailCandidate(dismissing, rows.find((row) => row.id === dismissing.id))) {
          setDismissing(null)
          await onRefresh().catch(() => undefined)
          throw new Error('候補の内容が変わりました。一覧を確認してください。')
        }
        const result = await gmailCandidateAction(account, dismissing.id, 'dismiss')
        requireOwner()
        if (!result || typeof result !== 'object' || (result as { ok?: unknown }).ok !== true) throw new Error('候補の除外を確認できませんでした。')
        keepReceipt(dismissing.id, null)
        clearChoice(dismissing.id)
        onRemove(dismissing.id)
        setDismissing(null)
        onNotice('候補を除外しました。')
        await onRefresh().catch(() => undefined)
      })}>候補を除外する</Button>
      <Button variant="text" disabled={busy} onClick={() => setDismissing(null)}>キャンセル</Button>
    </Stack></Modal>}

    {retrying && <Modal title="Gmail候補の取込状態を更新" dismissible={!busy} onClose={() => setRetrying(null)}><Stack spacing={2}>
      <Typography variant="body2">「{itemTitle(retrying.item)}」は家計簿に保存済みです。Gmail候補を取込済みに更新します。</Typography>
      <TrashSummary status={retrying.status} />
      <Button disabled={batchUnavailable || !gmailBatchConnectionMatches(retrying.status, status)} onClick={() => void run(async () => {
        setRetrying(null)
        try {
          await acknowledge(retrying.item, retrying.receipt, retrying.status)
          onNotice('Gmail候補を取込済みに更新しました。')
        } finally {
          if (hasCurrentOwner()) await onRefresh().catch(() => undefined)
        }
      })}>更新する</Button>
      <Button variant="text" disabled={busy} onClick={() => setRetrying(null)}>キャンセル</Button>
    </Stack></Modal>}
  </>
}
