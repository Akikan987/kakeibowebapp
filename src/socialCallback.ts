export type SocialOutcome = 'complete' | 'cancelled' | 'error'

/** The server returns only an outcome in the URL; codes and account data never appear there. */
export function socialOutcome(search: string): SocialOutcome | null {
  const value = new URLSearchParams(search).get('social')
  return value === 'complete' || value === 'cancelled' || value === 'error' ? value : null
}

export function socialFailureMessage(outcome: SocialOutcome): string {
  if (outcome === 'cancelled') return '認証をキャンセルしました。ログインや連携はしていません。'
  if (outcome === 'error') return '認証が中断されたか、期限が切れました。同じブラウザで、もう一度お試しください。'
  return ''
}
