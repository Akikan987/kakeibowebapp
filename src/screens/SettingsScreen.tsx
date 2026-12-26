import { useEffect, useRef, useState } from 'react'
import { IonAvatar, IonButton, IonChip, IonIcon, IonItem, IonLabel, IonList, IonReorder, IonReorderGroup, IonSegment, IonSegmentButton } from '@ionic/react'
import { arrowDown, arrowUp, desktopOutline, moonOutline, personOutline, sunnyOutline } from 'ionicons/icons'
import EditRoundedIcon from '@mui/icons-material/EditRounded'
import EmailRoundedIcon from '@mui/icons-material/EmailRounded'
import PhotoCameraRoundedIcon from '@mui/icons-material/PhotoCameraRounded'
import { visuallyHidden } from '@mui/utils'
import { Alert, Box, CardContent, Stack, Typography } from '@mui/material'
import { Button, Card, Divider, Field, Modal, Screen, SectionHeader, formatDateTime } from '../components/ui'
import { NavigationRow, SectionPageHeader, useSectionNavigation } from '../components/SectionNavigation'
import { BackupImport } from '../components/BackupImport'
import { AccountSecurity } from '../components/AccountSecurity'
import { refreshAppShell, storageStatus } from '../offline'
import { useStore } from '../store'
import type { Category } from '../types'
import { SocialLogin } from '../components/SocialLogin'
import { SecondFactorField, secondFactorReady, useSecondFactorNeed } from '../components/SecondFactorField'
import { EmailVerification } from '../components/EmailVerification'
import { FinancialImport } from '../components/FinancialImport'
import { GmailImport } from '../components/GmailImport'
import { NativeSettings } from '../components/NativeIntegration'
import type { ExpenseDraft } from '../entries/draft'
import { useAppTheme, type AppThemeMode } from '../theme'
import './SettingsScreen.css'

function ProfileAvatar({ url, name, large }: { url?: string; name?: string; large?: boolean }) {
  return <IonAvatar className={`settings-avatar${large ? ' settings-avatar-large' : ''}`}>
    {url ? <img src={url} alt={`${name ?? 'ユーザー'}のプロフィール画像`} /> : <IonIcon icon={personOutline} aria-hidden="true" />}
  </IonAvatar>
}

type SettingsSection = 'index' | 'account' | 'appearance' | 'categories' | 'integrations' | 'data' | 'danger' | 'security'
const sectionTitles: Record<SettingsSection, string> = {
  index: '設定',
  account: 'アカウント',
  appearance: '表示テーマ',
  categories: '品目',
  integrations: '連携・通知',
  data: 'データ管理',
  danger: 'アカウントの削除',
  security: 'ログインとセキュリティ',
}

export function SettingsScreen({ onImport, onOpenGmailCandidates, requestedSection, requestRevision, onParentChange }: {
  onImport: (draft: ExpenseDraft, eventId?: string, gmailCandidateId?: string) => void
  onOpenGmailCandidates: () => void
  requestedSection?: 'index' | 'integrations' | 'data'
  requestRevision?: number
  onParentChange: (label: string | null) => void
}) {
  const s = useStore()
  const appTheme = useAppTheme()
  const { section, parentSection, openSection } = useSectionNavigation<SettingsSection>('index')
  const [newCategory, setNewCategory] = useState('')
  const [reorderingCategories, setReorderingCategories] = useState(false)
  const [categoryOrderMessage, setCategoryOrderMessage] = useState('')
  const [renameTarget, setRenameTarget] = useState<Category | null>(null)
  const [renameText, setRenameText] = useState('')
  const [confirmCategoryDeletion, setConfirmCategoryDeletion] = useState(false)
  const avatarRef = useRef<HTMLInputElement>(null)
  const [avatarBusy, setAvatarBusy] = useState(false)
  const [nameDialogOpen, setNameDialogOpen] = useState(false)
  const [nicknameDraft, setNicknameDraft] = useState('')
  const [emailDialogOpen, setEmailDialogOpen] = useState(false)
  const [emailStep, setEmailStep] = useState<'request' | 'confirm'>('request')
  const [emailDraft, setEmailDraft] = useState('')
  const [currentPassword, setCurrentPassword] = useState('')
  const [emailCode, setEmailCode] = useState('')
  const [profileBusy, setProfileBusy] = useState(false)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [deletePassword, setDeletePassword] = useState('')
  const [identityCode, setIdentityCode] = useState('')
  const identityNeed = useSecondFactorNeed(s.account?.token, emailDialogOpen || deleteDialogOpen)
  const [deleteConfirmation, setDeleteConfirmation] = useState('')
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [storage, setStorage] = useState<{ persisted: boolean; usageMb: number | null } | null>(null)
  const [appUpdateBusy, setAppUpdateBusy] = useState(false)
  const [appUpdateError, setAppUpdateError] = useState('')

  useEffect(() => {
    if (section === 'data') void storageStatus().then(setStorage)
  }, [section])
  useEffect(() => {
    if (s.account?.token) void s.refreshAccountProfile()
  }, [s.account?.uid, s.account?.token, s.refreshAccountProfile])
  useEffect(() => {
    openSection(requestedSection ?? 'index')
  }, [requestedSection, requestRevision, openSection])
  useEffect(() => {
    setRenameTarget(null)
    setRenameText('')
    setNewCategory('')
    setReorderingCategories(false)
    setCategoryOrderMessage('')
    setConfirmCategoryDeletion(false)
    setNameDialogOpen(false)
    setNicknameDraft('')
    setEmailDialogOpen(false)
    setEmailStep('request')
    setEmailDraft('')
    setCurrentPassword('')
    setEmailCode('')
    setDeleteDialogOpen(false)
    setDeletePassword('')
    setDeleteConfirmation('')
    setAppUpdateError('')
  }, [section])

  const move = (from: number, to: number, focusedButton?: HTMLButtonElement) => {
    if (from === to || from < 0 || from >= s.categories.length || to < 0 || to >= s.categories.length) return
    const next = [...s.categories]
    const [item] = next.splice(from, 1)
    next.splice(to, 0, item)
    setCategoryOrderMessage(`「${item.name}」を${to + 1}番目に移動しました`)
    void s.reorderCategories(next)
    if (focusedButton) requestAnimationFrame(() => focusedButton.focus({ preventScroll: true }))
  }

  return (
    <Screen>
      {section === 'index' ? <>
        <Typography component="h1" sx={visuallyHidden}>設定</Typography>
        <Card sx={{ mt: 2, mb: 2 }}><CardContent>
          <Stack direction="row" spacing={1.5} alignItems="center">
            <ProfileAvatar url={s.account?.avatarDataUrl} name={s.account?.nickname} />
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Typography fontWeight={700} noWrap>{s.loggedIn && s.account ? s.account.nickname : 'アカウントなしで利用中'}</Typography>
              <Typography variant="body2" color="text.secondary">{s.loggedIn && s.account ? s.syncing ? '同期中…' : s.hasPendingChanges ? '未同期の変更があります' : '変更は自動で同期されます' : '記録はこの端末に保存されます'}</Typography>
            </Box>
          </Stack>
          {s.loggedIn && s.account && <Box sx={{ mt: 1.5 }}>
            <Typography variant="caption" color="text.secondary">最終同期: {formatDateTime(s.lastSync)}</Typography>
            {s.syncProblem && <Alert severity="error" sx={{ mt: 1 }}>{s.syncProblem}</Alert>}
            {!s.syncProblem && s.hasPendingChanges && <IonChip className="settings-sync-status" color={s.syncError ? 'danger' : 'warning'}>{s.syncError ? '未同期の変更があります（接続を確認してください）' : '未同期の変更があります'}</IonChip>}
          </Box>}
        </CardContent></Card>
        <Card sx={{ overflow: 'hidden' }}>
          <NavigationRow title="アカウント" description="プロフィール、ログイン、同期" onClick={() => openSection('account')} />
          <Divider />
          <NavigationRow title="表示テーマ" description="自動・ライト・ダーク" onClick={() => openSection('appearance')} />
          <Divider />
          <NavigationRow title="品目" description={`${s.categories.length}件・並び替えや編集`} onClick={() => openSection('categories')} />
          <Divider />
          <NavigationRow title="連携・通知" description="Gmail・AI・この端末への通知" onClick={() => openSection('integrations')} />
          <Divider />
          <NavigationRow title="データ管理" description="端末保存・更新・バックアップ" onClick={() => openSection('data')} />
        </Card>
      </> : <>
        <SectionPageHeader title={sectionTitles[section]} parentLabel={sectionTitles[parentSection]} onParentChange={onParentChange} />

        {section === 'account' && <>
          <SectionHeader>プロフィール・同期</SectionHeader>
          <Card><CardContent>
            {s.loggedIn && s.account ? <Stack spacing={2}>
              <Stack direction="row" spacing={2} alignItems="center">
                <ProfileAvatar url={s.account.avatarDataUrl} name={s.account.nickname} large />
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Typography variant="h6" noWrap>{s.account.nickname}</Typography>
                  <Typography variant="caption" color="text.secondary">UID: {s.account.uid}</Typography>
                  <Stack direction="row" spacing={0.5} sx={{ mt: 0.75, flexWrap: 'wrap' }}>
                    <Button size="small" variant="outline" startIcon={<PhotoCameraRoundedIcon />} disabled={avatarBusy} onClick={() => avatarRef.current?.click()}>{avatarBusy ? '変更中…' : '画像を変更'}</Button>
                    {s.account.avatarDataUrl && <IonButton fill="clear" size="small" color="danger" disabled={avatarBusy} onClick={async () => { setAvatarBusy(true); try { await s.updateAvatar(null) } finally { setAvatarBusy(false) } }}>画像を削除</IonButton>}
                  </Stack>
                </Box>
              </Stack>
              <input ref={avatarRef} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" hidden onChange={async (event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (!file) return
                setAvatarBusy(true)
                try { await s.updateAvatar(file) } finally { setAvatarBusy(false) }
              }} />
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                <Button variant="outline" startIcon={<EditRoundedIcon />} onClick={() => { setNicknameDraft(s.account?.nickname ?? ''); setNameDialogOpen(true) }}>名前を変更</Button>
                <Button variant="outline" startIcon={<EmailRoundedIcon />} onClick={() => { setEmailDraft(s.account?.email ?? ''); setCurrentPassword(''); setIdentityCode(''); setEmailCode(''); setEmailStep('request'); setEmailDialogOpen(true) }}>メールを変更</Button>
              </Stack>
              <EmailVerification
                key={`${s.account.uid}:${s.account.email}:${s.account.token}`}
                email={s.account.email}
                emailVerified={s.account.emailVerified}
                refreshProfile={s.refreshAccountProfile}
                requestVerification={s.requestCurrentEmailVerification}
                confirmVerification={s.confirmCurrentEmailVerification}
              />
              <Box>{s.account.email && <Typography variant="body2" color="text.secondary">{s.account.email}</Typography>}{s.account.phone && <Typography variant="body2" color="text.secondary">電話: {s.account.phone}</Typography>}<Typography variant="body2" color="text.secondary">最終同期: {formatDateTime(s.lastSync)}</Typography>{s.hasPendingChanges && <IonChip className="settings-sync-status" color={s.syncError ? 'danger' : 'warning'}>{s.syncError ? '未同期の変更があります（接続を確認してください）' : '未同期の変更があります'}</IonChip>}<Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>記録の変更はオンライン時に自動で同期されます。</Typography></Box>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}><Button variant="text" onClick={() => void s.logout()} sx={{ color: 'error.main' }}>ログアウト</Button><Button variant="text" onClick={() => void s.logoutAll()} sx={{ color: 'error.main' }}>すべての端末からログアウト</Button></Stack>
              <SocialLogin token={s.account.token} />
            </Stack> : <Stack spacing={2}><Typography variant="body2" color="text.secondary">この端末のみでオフライン利用中です。</Typography><Button onClick={s.backToAuth}>ログイン / 新規登録</Button><Typography variant="caption" color="text.secondary">登録すると、今のデータもサーバーに同期され、他の端末からも使えます。</Typography></Stack>}
          </CardContent></Card>
          {s.loggedIn && <Card sx={{ mt: 1.5, overflow: 'hidden' }}>
            <NavigationRow title="ログインとセキュリティ" description="パスキー・2段階認証" onClick={() => openSection('security')} />
            <Divider />
            <NavigationRow title="アカウントと全データを削除" description="取り消せない操作" badge="注意" onClick={() => openSection('danger')} />
          </Card>}
        </>}

        {section === 'appearance' && <>
          <SectionHeader>表示テーマ</SectionHeader>
          <Card><CardContent>
            <IonSegment className="settings-theme" value={appTheme.mode} onIonChange={(event) => { if (event.detail.value) appTheme.setMode(event.detail.value as AppThemeMode) }} aria-label="表示テーマ">
              <IonSegmentButton value="system" aria-label="端末に合わせる"><IonIcon icon={desktopOutline} aria-hidden="true" /><IonLabel>自動</IonLabel></IonSegmentButton>
              <IonSegmentButton value="light" aria-label="ライト"><IonIcon icon={sunnyOutline} aria-hidden="true" /><IonLabel>ライト</IonLabel></IonSegmentButton>
              <IonSegmentButton value="dark" aria-label="ダーク"><IonIcon icon={moonOutline} aria-hidden="true" /><IonLabel>ダーク</IonLabel></IonSegmentButton>
            </IonSegment>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>現在は{appTheme.resolvedMode === 'dark' ? 'ダーク' : 'ライト'}表示です。上部のステータスバーにも反映されます。</Typography>
          </CardContent></Card>
        </>}

        {section === 'categories' && <>
          <Card><CardContent><Box component="form" className="settings-category-add" onSubmit={async (event) => {
            event.preventDefault()
            if (reorderingCategories || !newCategory.trim()) return
            await s.addCategory(newCategory)
            setNewCategory('')
          }}>
            <Field label="新しい品目" value={newCategory} disabled={reorderingCategories} onChange={(event) => setNewCategory(event.target.value)} />
            <Button type="submit" disabled={reorderingCategories || !newCategory.trim()}>追加</Button>
          </Box></CardContent></Card>
          <Stack direction="row" alignItems="baseline" justifyContent="space-between">
            <SectionHeader>{s.categories.length}件の品目</SectionHeader>
            {(reorderingCategories || s.categories.length > 1) && <Button variant="text" onClick={() => {
              setReorderingCategories(!reorderingCategories)
              setCategoryOrderMessage('')
            }}>{reorderingCategories ? '完了' : '並び替え'}</Button>}
          </Stack>
          {reorderingCategories && <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>ドラッグまたは上下のボタンで順番を変更できます。</Typography>}
          <Card sx={{ overflow: 'hidden' }}>
            {s.categories.length === 0 ? <CardContent><Typography color="text.secondary">品目がありません</Typography></CardContent> : reorderingCategories ? <IonList className="settings-list"><IonReorderGroup disabled={s.categories.length < 2} onIonReorderEnd={(event) => {
              const { from, to, complete } = event.detail
              void complete(false)
              move(from, to)
            }}>{s.categories.map((category, index) => <IonItem key={category.id}>
              <IonLabel>{category.name}</IonLabel>
              <div className="settings-category-move" slot="end">
                <button type="button" aria-disabled={index === 0} onClick={(event) => move(index, index - 1, event.currentTarget)} aria-label={`${category.name}を上へ`}><IonIcon icon={arrowUp} aria-hidden="true" /></button>
                <button type="button" aria-disabled={index === s.categories.length - 1} onClick={(event) => move(index, index + 1, event.currentTarget)} aria-label={`${category.name}を下へ`}><IonIcon icon={arrowDown} aria-hidden="true" /></button>
              </div>
              <IonReorder slot="end" aria-hidden="true" />
            </IonItem>)}</IonReorderGroup></IonList> : s.categories.map((category, index) => <div key={category.id}>
              {index > 0 && <Divider />}
              <NavigationRow title={category.name} onClick={() => {
                setRenameTarget(category)
                setRenameText(category.name)
                setConfirmCategoryDeletion(false)
              }} />
            </div>)}
          </Card>
          <Typography className="settings-category-announcement" role="status">{categoryOrderMessage}</Typography>
        </>}

        {section === 'integrations' && <>
          <GmailImport key={`gmail:${s.account?.uid ?? 'offline'}`} mode="settings" onImport={onImport} onOpenCandidates={onOpenGmailCandidates} />
          <FinancialImport key={s.account?.uid ?? 'offline'} onImport={onImport} />
          <NativeSettings />
        </>}

        {section === 'data' && <>
          <SectionHeader>この端末の保存状態</SectionHeader>
          <Card><CardContent>
            <Typography variant="body2" color="text.secondary">記録はこの端末の中にも保存されるので、サーバーが止まっていても使えます。</Typography>
            {storage && <Stack spacing={1} sx={{ mt: 2 }}><Stack direction="row" justifyContent="space-between" spacing={2}><Typography variant="body2" color="text.secondary">自動削除</Typography><Typography variant="body2" textAlign="right">{storage.persisted ? 'されません（永続）' : '空き容量が減るとあり得ます'}</Typography></Stack>{storage.usageMb != null && <Stack direction="row" justifyContent="space-between"><Typography variant="body2" color="text.secondary">使用容量</Typography><Typography variant="body2">{storage.usageMb} MB</Typography></Stack>}</Stack>}
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>ホーム画面に追加しておくと、より確実に残り、アプリのように起動できます。</Typography>
            <Button variant="outline" disabled={appUpdateBusy} sx={{ mt: 2 }} onClick={async () => {
              setAppUpdateBusy(true)
              setAppUpdateError('')
              try { await refreshAppShell() } catch (error) {
                setAppUpdateError(error instanceof Error ? error.message : '更新できませんでした')
                setAppUpdateBusy(false)
              }
            }}>{appUpdateBusy ? '更新中…' : 'アプリを最新版に更新'}</Button>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>画面が古い・表示がおかしいときに、アプリ本体だけを再取得します。ログイン情報と家計簿データは削除しません。</Typography>
            {appUpdateError && <Typography variant="caption" color="error.main" sx={{ display: 'block', mt: 1 }}>{appUpdateError}</Typography>}
          </CardContent></Card>
          <SectionHeader>家計簿のバックアップ</SectionHeader>
          <Card><IonList className="settings-list">
            <IonItem button detail onClick={s.exportCsv}><IonLabel>CSVファイルにエクスポート</IonLabel></IonItem>
            <IonItem button detail onClick={s.exportJson}><IonLabel>JSONバックアップをエクスポート</IonLabel></IonItem>
            <BackupImport key={s.account?.uid ?? "guest"} />
          </IonList></Card>
        </>}

        {section === 'security' && s.account?.token && <AccountSecurity key={s.account.uid} token={s.account.token} />}
        {section === 'danger' && s.loggedIn && <>
          <SectionHeader>アカウントの削除</SectionHeader>
          <Card><CardContent><Typography variant="body2" color="text.secondary">アカウント、明細、決済方法、割り勘、予算など、サーバーとこの端末にある自分の全データを削除します。この操作は元に戻せません。</Typography><IonButton fill="clear" color="danger" style={{ marginTop: 16 }} onClick={() => { setDeletePassword(''); setIdentityCode(''); setDeleteConfirmation(''); setDeleteDialogOpen(true) }}>アカウントと全データを削除</IonButton></CardContent></Card>
        </>}
      </>}

      {section === 'categories' && renameTarget && <Modal title="品目を編集" onClose={() => setRenameTarget(null)}>
        {confirmCategoryDeletion ? <Stack spacing={2}>
          <Typography tabIndex={-1} ref={(element) => { element?.focus() }} sx={{ overflowWrap: 'anywhere' }}>「{renameTarget.name}」を削除しますか？</Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <Button variant="outline" onClick={() => setConfirmCategoryDeletion(false)}>キャンセル</Button>
            <Button color="#D32F2F" onClick={async () => { await s.deleteCategory(renameTarget); setRenameTarget(null) }}>削除</Button>
          </Stack>
        </Stack> : <Stack spacing={2}>
          <Field label="名前" autoFocus value={renameText} onChange={(event) => setRenameText(event.target.value)} />
          <Button disabled={!renameText.trim() || renameTarget.name === renameText.trim()} onClick={async () => { await s.renameCategory(renameTarget, renameText); setRenameTarget(null) }}>保存</Button>
          <IonButton fill="clear" color="danger" onClick={() => setConfirmCategoryDeletion(true)}>品目を削除</IonButton>
        </Stack>}
      </Modal>}
      {section === 'account' && nameDialogOpen && <Modal title="プロフィール名を変更" onClose={() => setNameDialogOpen(false)}>
        <Stack spacing={2}>
          <Field label="ニックネーム" autoFocus value={nicknameDraft} onChange={(event) => setNicknameDraft(event.target.value)} />
          <Typography variant="caption" color="text.secondary">割り勘で相手が検索するときにも使われる名前です。</Typography>
          <Stack direction="row" spacing={1.5}>
            <Button variant="outline" onClick={() => setNameDialogOpen(false)}>キャンセル</Button>
            <Button disabled={profileBusy} onClick={async () => {
              setProfileBusy(true)
              try { if (await s.updateNickname(nicknameDraft)) setNameDialogOpen(false) }
              finally { setProfileBusy(false) }
            }}>変更</Button>
          </Stack>
        </Stack>
      </Modal>}
      {section === 'account' && emailDialogOpen && <Modal title="メールアドレスを変更" onClose={() => setEmailDialogOpen(false)}>
        <Stack spacing={2}>{emailStep === 'request' ? <>
          <Typography variant="body2" color="text.secondary">本人確認のため現在のパスワードを確認し、新しいメールアドレスへ6桁コードを送ります。</Typography>
          <Field label="新しいメールアドレス" type="email" value={emailDraft} onChange={(event) => setEmailDraft(event.target.value)} />
          <Field label="現在のパスワード" type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} />
          <SecondFactorField need={identityNeed} value={identityCode} onChange={setIdentityCode} />
          <Stack direction="row" spacing={1.5}>
            <Button variant="outline" onClick={() => setEmailDialogOpen(false)}>キャンセル</Button>
            <Button disabled={profileBusy || !currentPassword || !secondFactorReady(identityNeed, identityCode)} onClick={async () => {
              setProfileBusy(true)
              try { if (await s.requestEmailChange(emailDraft, currentPassword, identityCode)) { setIdentityCode(''); setEmailStep('confirm') } }
              finally { setProfileBusy(false) }
            }}>コードを送る</Button>
          </Stack>
        </> : <>
          <Typography variant="body2" color="text.secondary">{emailDraft} に送った6桁コードを入力してください。確認が完了するまで現在のメールアドレスは変わりません。</Typography>
          <Field label="確認コード" inputMode="numeric" autoFocus value={emailCode} onChange={(event) => setEmailCode(event.target.value.replace(/[^0-9]/g, '').slice(0, 6))} />
          <Stack direction="row" spacing={1.5}>
            <Button variant="outline" onClick={() => setEmailStep('request')}>戻る</Button>
            <Button disabled={profileBusy || emailCode.length !== 6} onClick={async () => {
              setProfileBusy(true)
              try { if (await s.confirmEmailChange(emailCode)) setEmailDialogOpen(false) }
              finally { setProfileBusy(false) }
            }}>変更を確定</Button>
          </Stack>
        </>}</Stack>
      </Modal>}
      {section === 'danger' && deleteDialogOpen && <Modal title="アカウントを完全に削除" dismissible={!deleteBusy} onClose={() => setDeleteDialogOpen(false)}>
        <Stack spacing={2}>
          <Typography color="error.main" fontWeight={700}>すべての端末からログアウトされ、保存済みデータは復元できません。</Typography>
          <Typography variant="body2" color="text.secondary">実行するには現在のパスワードと「削除」を入力してください。</Typography>
          <Field label="現在のパスワード" type="password" value={deletePassword} onChange={(event) => setDeletePassword(event.target.value)} />
          <SecondFactorField need={identityNeed} value={identityCode} onChange={setIdentityCode} />
          <Field label="確認のため「削除」と入力" value={deleteConfirmation} onChange={(event) => setDeleteConfirmation(event.target.value)} />
          <Stack direction="row" spacing={1.5}>
            <Button variant="outline" disabled={deleteBusy} onClick={() => setDeleteDialogOpen(false)}>キャンセル</Button>
            <Button color="#D32F2F" disabled={deleteBusy || !deletePassword || deleteConfirmation !== '削除' || !secondFactorReady(identityNeed, identityCode)} onClick={async () => {
              setDeleteBusy(true)
              try { if (await s.deleteAccount(deletePassword, identityCode)) setDeleteDialogOpen(false) }
              finally { setDeleteBusy(false) }
            }}>{deleteBusy ? '削除中…' : '完全に削除'}</Button>
          </Stack>
        </Stack>
      </Modal>}
    </Screen>
  )
}
