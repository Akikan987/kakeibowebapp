import { useEffect, useRef, useState } from 'react'
import { visuallyHidden } from '@mui/utils'
import { IonBadge, IonIcon, IonItem, IonLabel, IonList } from '@ionic/react'
import { createOutline, personAddOutline, trashOutline } from 'ionicons/icons'
import { Box, CardContent, Stack, Typography } from '@mui/material'
import { Button, Card, Divider, Field, Modal, Notice, Screen, SectionHeader, formatDateTime, fromLocalInput, toLocalInput, yen } from '../components/ui'
import { LedgerIconButton } from '../components/LedgerControls'
import { SelectField } from '../components/SelectField'
import { useStore } from '../store'
import type { Member, MemberBalance, Settlement } from '../types'
import { MAX_ENTRY_YEN } from '../entries/amount'
import { SplitInvitations } from '../components/SplitInvitations'
import { NavigationRow, SectionPageHeader, useSectionNavigation } from '../components/SectionNavigation'
import { useYenField } from '../components/useYenField'
import { SplitMemberDetail } from './SplitMemberDetail'

function receivedBalanceText(remaining: number) {
  if (remaining < 0) return `${yen(-remaining)} 多く受け取っています`
  return `残り ${yen(remaining)}`
}

function SettlementDialog({ target, onClose }: { target: MemberBalance; onClose: () => void }) {
  const { recordSettlement, notify, cashAccounts, loggedIn, settlementAccountsSupported } = useStore()
  const [amountText, setAmountText] = useState('')
  const [openedAt] = useState(() => Date.now())
  const [receivedAt, setReceivedAt] = useState(() => toLocalInput(openedAt))
  const [cashAccountId, setCashAccountId] = useState('')
  const [dateError, setDateError] = useState('')
  const [accountError, setAccountError] = useState('')
  const [amountToConfirm, setAmountToConfirm] = useState<number | null>(null)
  const savingRef = useRef(false)
  const [saving, setSaving] = useState(false)
  const amountField = useYenField(amountText, setAmountText, { max: MAX_ENTRY_YEN })
  const available = Math.max(0, target.remaining)
  const accountSelectionSupported = !loggedIn || settlementAccountsSupported
  const selectedAccount = cashAccounts.find((account) => account.id === cashAccountId)

  const save = async (amount: number, confirmed = false) => {
    if (savingRef.current) return
    const now = Date.now()
    const dateMillis = receivedAt === toLocalInput(openedAt) ? openedAt : fromLocalInput(receivedAt)
    if (!Number.isFinite(dateMillis) || dateMillis <= 0 || toLocalInput(dateMillis) !== receivedAt || dateMillis > now) {
      setDateError('現在までの受取日時を入力してください。')
      setAmountToConfirm(null)
      return
    }
    if (cashAccountId && (!accountSelectionSupported || !selectedAccount)) {
      setAccountError('選んだ口座・財布を利用できません。受取先を確認してください。')
      if (!accountSelectionSupported) setCashAccountId('')
      setAmountToConfirm(null)
      return
    }
    if (selectedAccount && dateMillis < selectedAccount.openedAtMillis) {
      setDateError(`口座・財布に反映する場合は、開始日時（${formatDateTime(selectedAccount.openedAtMillis)}）以降を指定してください。`)
      setAmountToConfirm(null)
      return
    }
    setDateError('')
    setAccountError('')
    if (amount > available && !confirmed) {
      setAmountToConfirm(amount)
      return
    }
    savingRef.current = true
    setSaving(true)
    try {
      if (await recordSettlement(target.memberId, amount, { dateMillis, cashAccountId: cashAccountId || undefined })) onClose()
    } catch {
      notify('清算の記録に失敗しました。清算履歴を確認してください。', 'error')
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  return <Modal title={`${target.name} からの清算を記録`} dismissible={!saving} onClose={() => { if (!savingRef.current) onClose() }}>
    <Stack spacing={2}>
      <Typography fontWeight={600}>{receivedBalanceText(target.remaining)}</Typography>
      {amountToConfirm !== null ? <>
        <Notice tone="warning">
          {amountToConfirm > available
            ? `記録する額（${yen(amountToConfirm)}）が残額（${yen(available)}）を超えています。このまま記録しますか？`
            : `残額が変わりました。${yen(amountToConfirm)}を記録しますか？`}
        </Notice>
        <Typography variant="body2" color="text.secondary">{receivedAt.replace('T', ' ')} ・ {selectedAccount?.name ?? '口座・財布は未指定'}</Typography>
        <Stack direction="row" spacing={1.5}>
          <Button variant="outline" autoFocus disabled={saving} onClick={() => setAmountToConfirm(null)}>入力に戻る</Button>
          <Button disabled={saving} onClick={() => void save(amountToConfirm, true)}>このまま記録</Button>
        </Stack>
      </> : <>
        <Field label="金額（円）" autoFocus disabled={saving} {...amountField.field} />
        <Button
          variant="outline"
          sx={{ alignSelf: 'flex-start', width: 'auto' }}
          disabled={available === 0 || available > MAX_ENTRY_YEN || saving}
          onClick={() => setAmountText(String(available))}
        >全額（{yen(available)}）</Button>
        <Field
          label="受取日時" type="datetime-local" value={receivedAt} max={toLocalInput(Date.now())}
          error={!!dateError} helperText={dateError || undefined} disabled={saving}
          onChange={(event) => { setReceivedAt(event.target.value); setDateError('') }}
        />
        {accountSelectionSupported && (cashAccounts.length > 0 || cashAccountId) ? <SelectField
          label="受取口座・財布" value={cashAccountId} disabled={saving} aria-invalid={!!accountError}
          onChange={(id) => { setCashAccountId(id); setAccountError(''); setDateError('') }}
        >
          <option value="">未指定（残高には反映しない）</option>
          {cashAccountId && !selectedAccount && <option value={cashAccountId} disabled>削除済みの口座・財布</option>}
          {cashAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
        </SelectField> : !accountSelectionSupported && cashAccounts.length > 0 &&
          <Typography variant="caption" color="text.secondary">同期先が対応すると、受取口座・財布を指定できます。</Typography>}
        {accountError && <Typography role="alert" variant="caption" color="error.main">{accountError}</Typography>}
        <Stack direction="row" spacing={1.5}>
          <Button variant="outline" disabled={saving} onClick={onClose}>キャンセル</Button>
          <Button disabled={saving} onClick={() => {
            const amount = amountField.validate()
            if (amount !== undefined) void save(amount)
          }}>記録</Button>
        </Stack>
      </>}
    </Stack>
  </Modal>
}

export function SplitScreen({ onParentChange }: { onParentChange: (label: string | null) => void }) {
  const s = useStore()
  const { section, parentSection, openSection } = useSectionNavigation<'overview' | 'members' | 'memberDetail' | 'sharing' | 'history'>('overview')
  const [newMember, setNewMember] = useState('')
  const [renameTarget, setRenameTarget] = useState<Member | null>(null)
  const [renameText, setRenameText] = useState('')
  const [pendingMemberDelete, setPendingMemberDelete] = useState<Member | null>(null)
  const [detailMemberId, setDetailMemberId] = useState<string | null>(null)
  const [settleMemberId, setSettleMemberId] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<Settlement | null>(null)

  useEffect(() => { if (s.account) void s.syncNow(false) }, [s.account?.uid])
  useEffect(() => {
    setRenameTarget(null); setRenameText(''); setPendingMemberDelete(null)
    setSettleMemberId(null); setPendingDelete(null)
  }, [section])
  const outstanding = s.balances.filter((balance) => balance.remaining !== 0)
  const detailBalance = s.balances.find((balance) => balance.memberId === detailMemberId)
  const settleTarget = s.balances.find((balance) => balance.memberId === settleMemberId)
  const payable = s.debts.filter((debt) => debt.remaining !== 0)
  const pendingInvitations = s.invitations.filter((row) => row.direction === 'incoming' && row.status === 'pending').length
  const sectionTitles = { overview: '割り勘', members: 'メンバー', memberDetail: detailBalance?.name ?? '割り勘の明細', sharing: '共有の招待・承認', history: '清算履歴' }
  const openMemberDetail = (memberId: string) => {
    setDetailMemberId(memberId)
    openSection('memberDetail')
  }

  return (
    <Screen>
      {section === 'overview' ? <Typography component="h1" sx={visuallyHidden}>割り勘</Typography> : <SectionPageHeader title={sectionTitles[section]} parentLabel={sectionTitles[parentSection]} onParentChange={onParentChange} />}
      {section === 'overview' && <>
      {payable.length > 0 && <>
        <SectionHeader>あなたが払う分</SectionHeader>
        <Card>{payable.map((debt, index) => <Box key={debt.ownerUid}>{index > 0 && <Divider />}<Stack spacing={1} sx={{ p: 3 }}><Typography fontWeight={600}>{debt.ownerNickname}さんへ</Typography><Typography variant="h6" color={debt.remaining > 0 ? 'error.main' : 'text.secondary'}>{yen(debt.remaining)}</Typography><Typography variant="body2" color="text.secondary">割当 {yen(debt.charged)} ・ 清算済 {yen(debt.settled)}</Typography></Stack></Box>)}</Card>
        <HelpText>相手が清算を記録すると、同期時にここの残額が減ります。</HelpText>
      </>}

      {outstanding.length > 0 && <SectionHeader>あなたが受け取る分</SectionHeader>}
      {outstanding.length > 0 ? <Card>{outstanding.map((balance, index) => {
        return <Box key={balance.memberId}>
          {index > 0 && <Divider />}
          <Stack spacing={1} sx={{ p: 3 }}>
            <Stack direction="row" alignItems="center" useFlexGap flexWrap="wrap" gap={1}>
              <Typography fontWeight={600}>{balance.name}</Typography>
              <IonBadge className="ledger-status-badge" color={balance.linkedUid ? 'primary' : 'medium'}>{balance.linkedUid ? '共有中' : '自分だけ'}</IonBadge>
            </Stack>
            <Typography variant="h6" color={balance.remaining > 0 ? 'success.main' : 'text.secondary'}>{receivedBalanceText(balance.remaining)}</Typography>
            <Typography variant="body2" color="text.secondary">割当 {yen(balance.charged)} ・ 清算済 {yen(balance.settled)}</Typography>
            <Stack direction="row" alignItems="center" justifyContent="flex-end" spacing={0.5}>
              <Button variant="outline" aria-label={`${balance.name}の明細`} onClick={() => openMemberDetail(balance.memberId)} sx={{ width: 'auto' }}>明細</Button>
              <Button variant="text" onClick={() => setSettleMemberId(balance.memberId)} sx={{ width: 'auto' }}>清算</Button>
            </Stack>
          </Stack>
        </Box>
      })}</Card> : payable.length === 0 && <Card><CardContent><Typography fontWeight={600}>未清算の割り勘はありません</Typography><Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{s.members.length ? '清算済みの相手は「メンバー」から確認できます。' : 'メンバーを追加し、支出の登録画面から負担額を割り当てられます。'}</Typography></CardContent></Card>}
      <SectionHeader>管理・履歴</SectionHeader>
      <Card>
        <NavigationRow title="メンバー" description="追加・名前の変更・相手ごとの明細" count={`${s.members.length}人`} onClick={() => openSection('members')} /><Divider />
        <NavigationRow title="共有の招待・承認" description={pendingInvitations ? `招待が${pendingInvitations}件届いています` : '招待を送る・共有状況を確認する'} badge={pendingInvitations || undefined} onClick={() => openSection('sharing')} /><Divider />
        <NavigationRow title="清算履歴" description="受け取った記録を確認する" count={s.settlements.length} onClick={() => openSection('history')} />
      </Card>
      </>}

      {section === 'sharing' && <SplitInvitations />}
      {section === 'members' && <>
      {s.members.length > 0 ? <Card>{s.members.map((member, index) => {
        const balance = s.balances.find((row) => row.memberId === member.id)
        return <Box key={member.id}>{index > 0 && <Divider />}<Stack spacing={1} sx={{ p: 3 }}>
          <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" gap={1}>
            <Typography fontWeight={600}>{member.name}</Typography>
            <IonBadge className="ledger-status-badge" color={member.linkedUid ? 'primary' : 'medium'}>{member.linkedUid ? '共有中' : '自分だけ'}</IonBadge>
          </Stack>
          <Typography variant="body2" color="text.secondary">{receivedBalanceText(balance?.remaining ?? 0)}</Typography>
          <Stack direction="row" justifyContent="flex-end" spacing={0.5}>
            {balance && <Button variant="outline" aria-label={`${member.name}の明細`} sx={{ width: 'auto' }} onClick={() => openMemberDetail(balance.memberId)}>明細</Button>}
            {balance && <Button variant="text" sx={{ width: 'auto' }} onClick={() => setSettleMemberId(balance.memberId)}>清算</Button>}
            <LedgerIconButton label={`${member.name}を編集`} icon={createOutline} onClick={() => { setRenameTarget(member); setRenameText(member.name) }} />
            <LedgerIconButton label={`${member.name}を削除`} icon={trashOutline} color="danger" onClick={() => setPendingMemberDelete(member)} />
          </Stack>
        </Stack></Box>
      })}</Card> : <Typography color="text.secondary">まだメンバーはいません。</Typography>}

      <Card sx={{ mt: 1.5 }}><CardContent><Stack spacing={1.5}><Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}><Field label="メンバーの表示名" value={newMember} onChange={(event) => setNewMember(event.target.value)} /><Button startIcon={<IonIcon icon={personAddOutline} aria-hidden="true" />} onClick={async () => { if (await s.addMember(newMember)) setNewMember('') }} sx={{ width: { sm: 'auto' }, flexShrink: 0 }}>追加</Button></Stack><Typography variant="caption" color="text.secondary">追加しただけでは共有しません。「共有の招待・承認」から相手のアカウント名を指定して招待できます。</Typography></Stack></CardContent></Card>
      <HelpText>支出の登録画面で「他の人の負担」を入れると各人の割当に積み上がります。受け取ったら「清算」で記録すると残額が減ります。</HelpText>
      <Button variant="text" onClick={() => openSection('sharing')}>共有の招待・承認へ</Button>
      </>}

      {section === 'memberDetail' && (detailBalance
        ? <SplitMemberDetail key={detailBalance.memberId} balance={detailBalance} onSettle={() => setSettleMemberId(detailBalance.memberId)} />
        : <Typography color="text.secondary">メンバーが見つかりません。</Typography>)}

      {section === 'history' && <>
        {s.settlements.length ? <Card>
          <IonList className="ledger-list" role="list">
            {s.settlements.map((settlement, index) => (
              <IonItem key={settlement.id} role="listitem" lines={index === s.settlements.length - 1 ? 'none' : 'full'}>
                <IonLabel className="ion-text-wrap">
                  <h2>{s.memberName(settlement.memberId)}</h2>
                  <p>{formatDateTime(settlement.dateMillis)}{settlement.cashAccountId && ` ・ ${s.cashAccounts.find((account) => account.id === settlement.cashAccountId)?.name ?? '削除済みの口座・財布'}`}</p>
                  <Typography fontWeight={600} color="success.main">{yen(settlement.amountYen)}</Typography>
                </IonLabel>
                <span slot="end">
                  <LedgerIconButton label="取り消し" icon={trashOutline} color="danger" onClick={() => setPendingDelete(settlement)} />
                </span>
              </IonItem>
            ))}
          </IonList>
        </Card> : <Typography color="text.secondary">清算履歴はありません。</Typography>}
      </>}

      {renameTarget && <Modal title="メンバー名を編集" onClose={() => setRenameTarget(null)}><Field label="メンバーの表示名" autoFocus value={renameText} onChange={(event) => setRenameText(event.target.value)} /><Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>表示名のみ変更します。共有先は変わりません。</Typography><Stack direction="row" spacing={1.5} sx={{ mt: 3 }}><Button variant="outline" onClick={() => setRenameTarget(null)}>キャンセル</Button><Button onClick={async () => { if (await s.renameMember(renameTarget, renameText)) setRenameTarget(null) }}>保存</Button></Stack></Modal>}
      {pendingMemberDelete && <Modal title="メンバーを削除しますか？" onClose={() => setPendingMemberDelete(null)}><Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>{pendingMemberDelete.name} をメンバーから削除します。過去の支出記録は残りますが、以後このメンバーとの共有は更新されません。</Typography><Stack direction="row" spacing={1.5}><Button variant="outline" onClick={() => setPendingMemberDelete(null)}>やめる</Button><Button color="#D32F2F" onClick={async () => { await s.deleteMember(pendingMemberDelete); setPendingMemberDelete(null) }}>削除</Button></Stack></Modal>}
      {settleTarget && <SettlementDialog target={settleTarget} onClose={() => setSettleMemberId(null)} />}
      {pendingDelete && <Modal title="取り消しますか？" onClose={() => setPendingDelete(null)}><Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>{s.memberName(pendingDelete.memberId)} の清算 {yen(pendingDelete.amountYen)} を取り消します。</Typography><Stack direction="row" spacing={1.5}><Button variant="outline" onClick={() => setPendingDelete(null)}>やめる</Button><Button color="#D32F2F" onClick={async () => { await s.deleteSettlement(pendingDelete); setPendingDelete(null) }}>取り消す</Button></Stack></Modal>}
    </Screen>
  )
}

function HelpText({ children }: { children: React.ReactNode }) { return <Typography variant="caption" color="text.secondary" sx={{ display: 'block', px: 0.5, py: 1 }}>{children}</Typography> }
