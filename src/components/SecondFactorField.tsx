import { useEffect, useState } from 'react'
import { apiSecurityStatus } from '../api'
import { Field } from './ui'

export type SecondFactorNeed = 'checking' | 'required' | 'none' | 'unknown'

/** Asks the server only while the dialog is open; the server makes the final check. */
export function useSecondFactorNeed(token: string | undefined, open: boolean): SecondFactorNeed {
  const [need, setNeed] = useState<SecondFactorNeed>('checking')
  useEffect(() => {
    if (!open || !token) return
    let active = true
    setNeed('checking')
    void apiSecurityStatus(token)
      .then((status) => { if (active) setNeed(status.totp_enabled ? 'required' : 'none') })
      .catch(() => { if (active) setNeed('unknown') })
    return () => { active = false }
  }, [token, open])
  return need
}

export const secondFactorReady = (need: SecondFactorNeed, code: string) =>
  need === 'none' || need === 'unknown' || (need === 'required' && code.trim() !== '')

export function SecondFactorField({ need, value, onChange }: {
  need: SecondFactorNeed
  value: string
  onChange: (code: string) => void
}) {
  if (need !== 'required' && need !== 'unknown') return null
  return <Field
    label={need === 'required' ? '認証コードまたは復旧コード' : '認証コード（2段階認証を使っている場合）'}
    autoComplete="one-time-code"
    value={value}
    onChange={(event) => onChange(event.target.value.slice(0, 32))}
  />
}
