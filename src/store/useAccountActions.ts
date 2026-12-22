import { rememberAccountDeletion } from '../accountDeletionNotice'
import { lockAndRevoke, type LogoutScope } from '../logoutStatus'
import { useCallback } from 'react'
import { ApiError, apiLogin, apiConfirmEmailChange, apiDeleteAccount, identityProblem, apiLogout, apiLogoutAll, apiRegister, apiRequestEmailChange, apiRequestReset, apiResetPassword, apiUpdateAvatar, apiUpdateNickname } from '../api'
import { forgetProgress } from '../sync/delta'
import { clearDrafts } from '../entries/draft'
import { prepareAvatar } from '../avatar'
import { ACCOUNT_KEY as LS_ACCOUNT, pageIsCurrent, pageMatches, prepareAccountLedger, pageSyncProgress, readAccount, requestGuestSignIn, restartLedgerPage } from '../ledgerSession'
import { clearLocalData } from '../db'
import type { Account } from '../types'
import { LS_OFFLINE, type StoreContext } from './context'

/** Sign-in, profile and sign-out. */
export function useAccountActions({
  account, setLoggingOut, setDebts, setAccount, setOfflineMode, setLastSync, setHasPendingChanges, setSyncError, logoutStarted, sessionEpoch, LS_LAST_SYNC, LS_DIRTY, clearLedgerView, notify, reload,
}: StoreContext) {
  // ---------------- 認証 ----------------

  const applyLogin = useCallback(
    async (acc: Account, isNewAccount = false) => {
      await prepareAccountLedger(acc, isNewAccount)
      if (!pageIsCurrent()) { restartLedgerPage(); return }
      const url = new URL(location.href)
      if (url.searchParams.has('social')) {
        url.searchParams.delete('social')
        history.replaceState(history.state, '', url)
      }
      localStorage.setItem(LS_ACCOUNT, JSON.stringify(acc))
      localStorage.setItem(LS_OFFLINE, '0')
      restartLedgerPage()
    },
    [],
  )

  const authErrorText = (err: unknown) => {
    if (err instanceof ApiError) {
      if (err.detail.includes('phone already used'))
        return 'この電話番号は既に使われています'
      if (err.detail.includes('email already used'))
        return 'このメールアドレスは既に使われています'
      if (err.detail.includes('nickname already used'))
        return 'このニックネームは既に使われています'
      if (err.status === 401) return 'ユーザー名またはパスワードが違います'
      return err.detail || `エラー (${err.status})`
    }
    return 'サーバーに接続できませんでした'
  }

  const login = useCallback(
    async (identifier: string, password: string) => {
      try {
        const acc = await apiLogin(identifier, password, true)
        if ('challenge' in acc) return acc
        await applyLogin(acc)
        notify('ログインしました')
      } catch (err) {
        notify(authErrorText(err), 'error')
      }
    },
    [applyLogin, notify],
  )

  const acceptSocialAccount = useCallback(async (acc: Account, isNewAccount = false) => {
    await applyLogin(acc, isNewAccount)
    notify('ログインしました')
  }, [applyLogin, notify])

  const register = useCallback(
    (email: string, nickname: string, password: string) =>
      apiRegister(email, nickname, password),
    [],
  )

  const updateAvatar = useCallback(
    async (file: File | null) => {
      if (!account?.token) {
        notify('プロフィール画像の変更にはログインが必要です', 'error')
        return false
      }
      try {
        const avatarDataUrl = file ? await prepareAvatar(file) : ''
        const savedAvatar = await apiUpdateAvatar(account.token, avatarDataUrl)
        if (!pageIsCurrent()) return false
        const updatedAccount = { ...account, avatarDataUrl: savedAvatar }
        localStorage.setItem(LS_ACCOUNT, JSON.stringify(updatedAccount))
        setAccount(updatedAccount)
        notify(file ? 'プロフィール画像を変更しました' : 'プロフィール画像を削除しました')
        return true
      } catch (err) {
        notify(
          err instanceof ApiError
            ? err.detail || 'プロフィール画像を変更できませんでした'
            : err instanceof Error
              ? err.message
              : 'プロフィール画像を変更できませんでした',
          'error',
        )
        return false
      }
    },
    [account, notify],
  )

  const updateNickname = useCallback(
    async (nickname: string) => {
      const trimmed = nickname.trim()
      if (!account?.token || !trimmed) return false
      try {
        const profile = await apiUpdateNickname(account.token, trimmed)
        if (!pageIsCurrent()) return false
        const updatedAccount = { ...account, ...profile }
        localStorage.setItem(LS_ACCOUNT, JSON.stringify(updatedAccount))
        setAccount(updatedAccount)
        notify('名前を変更しました')
        return true
      } catch (err) {
        notify(
          err instanceof ApiError && err.detail.includes('nickname already used')
            ? 'このニックネームは既に使われています'
            : err instanceof ApiError
              ? err.detail || '名前を変更できませんでした'
              : 'サーバーに接続できませんでした',
          'error',
        )
        return false
      }
    },
    [account, notify],
  )

  const requestEmailChange = useCallback(
    async (newEmail: string, currentPassword: string, code = '') => {
      if (!account?.token) return false
      try {
        await apiRequestEmailChange(account.token, newEmail.trim(), currentPassword, code.trim())
        notify('新しいメールアドレスに確認コードを送りました')
        return true
      } catch (err) {
        const text =
          identityProblem(err)
            ?? (err instanceof ApiError && err.detail.includes('email already used')
              ? 'このメールアドレスは既に使われています'
              : err instanceof ApiError && err.detail.includes('email unchanged')
                ? '現在と同じメールアドレスです'
                : err instanceof ApiError && err.detail.includes('invalid email')
                  ? 'メールアドレスの形式を確認してください'
                  : err instanceof ApiError && err.detail.includes('email send failed')
                    ? '確認メールを送信できませんでした'
                    : 'メールアドレスの変更を開始できませんでした')
        notify(text, 'error')
        return false
      }
    },
    [account, notify],
  )

  const confirmEmailChange = useCallback(
    async (code: string) => {
      if (!account?.token) return false
      try {
        const profile = await apiConfirmEmailChange(account.token, code.trim())
        if (!pageIsCurrent()) return false
        const updatedAccount = { ...account, ...profile }
        localStorage.setItem(LS_ACCOUNT, JSON.stringify(updatedAccount))
        setAccount(updatedAccount)
        notify('メールアドレスを変更しました')
        return true
      } catch (err) {
        notify(
          err instanceof ApiError && err.detail.includes('email already used')
            ? 'このメールアドレスは既に使われています'
            : '確認コードが違うか、期限が切れています',
          'error',
        )
        return false
      }
    },
    [account, notify],
  )

  const requestReset = useCallback(
    async (email: string) => {
      try {
        await apiRequestReset(email)
        notify('再設定コードをメールに送りました')
        return true
      } catch {
        notify('送信に失敗しました', 'error')
        return false
      }
    },
    [notify],
  )

  const resetPassword = useCallback(
    async (email: string, code: string, newPassword: string) => {
      try {
        await apiResetPassword(email, code, newPassword)
        notify('パスワードを再設定しました。ログインしてください')
        return true
      } catch {
        notify('再設定に失敗しました（コードの期限切れ/不一致）', 'error')
        return false
      }
    },
    [notify],
  )

  const enterOffline = useCallback(() => {
    if (!pageMatches(null) || !pageIsCurrent()) {
      setOfflineMode(false)
      notify('端末に保存された家計簿を開くにはログインしてください', 'error')
      return
    }
    localStorage.setItem(LS_OFFLINE, '1')
    setOfflineMode(true)
  }, [notify])

  const backToAuth = useCallback(() => {
    requestGuestSignIn()
    localStorage.setItem(LS_OFFLINE, '0')
    setOfflineMode(false)
  }, [])

  const lockLocalSession = useCallback(() => {
    if (!pageIsCurrent()) return
    // ローカルデータは消さない（未同期の変更を守る）
    const uid = readAccount()?.uid
    if (uid) clearDrafts(localStorage, uid)
    localStorage.removeItem(LS_ACCOUNT)
    localStorage.setItem(LS_OFFLINE, '0')
    sessionEpoch.current += 1
    setAccount(null)
    setOfflineMode(false)
    clearLedgerView()
  }, [clearLedgerView])

  const leaveAccount = useCallback(async (scope: LogoutScope) => {
    if (logoutStarted.current) return
    if (!pageIsCurrent()) { restartLedgerPage(); return }
    const token = account?.token
    if (!token) return
    logoutStarted.current = true
    setLoggingOut(true)
    await lockAndRevoke(scope, () => scope === 'all-devices' ? apiLogoutAll(token, account.uid) : apiLogout(token, account.uid), lockLocalSession)
    restartLedgerPage()
  }, [account, lockLocalSession])

  const logout = useCallback(() => leaveAccount('this-device'), [leaveAccount])
  const logoutAll = useCallback(() => leaveAccount('all-devices'), [leaveAccount])

  const deleteAccount = useCallback(
    async (currentPassword: string, code = '') => {
      const token = account?.token
      if (!token || !currentPassword) return false
      try {
        if (!pageIsCurrent()) { restartLedgerPage(); return false }
        const result = await apiDeleteAccount(token, currentPassword, account.uid, code.trim())
        rememberAccountDeletion(result)
        if (!pageIsCurrent()) { restartLedgerPage(); return true }
        await clearLocalData(null)
        await forgetProgress(pageSyncProgress())
        if (account?.uid) clearDrafts(localStorage, account.uid)
        localStorage.removeItem(LS_ACCOUNT)
        localStorage.removeItem(LS_LAST_SYNC)
        localStorage.removeItem(LS_DIRTY)
        localStorage.setItem(LS_OFFLINE, '0')
        sessionEpoch.current += 1
        setAccount(null)
        setOfflineMode(false)
        setLastSync(0)
        setHasPendingChanges(false)
        setSyncError(false)
        setDebts([])
        restartLedgerPage()
        notify('アカウントとサーバー上のデータを削除しました')
        return true
      } catch (err) {
        notify(
          identityProblem(err) ?? 'アカウントを削除できませんでした',
          'error',
        )
        return false
      }
    },
    [account, notify, reload],
  )

  return {
    login,
    acceptSocialAccount,
    register,
    updateAvatar,
    updateNickname,
    requestEmailChange,
    confirmEmailChange,
    requestReset,
    resetPassword,
    enterOffline,
    backToAuth,
    logout,
    logoutAll,
    deleteAccount,
  }
}
