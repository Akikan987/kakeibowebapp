import { useEffect, useRef, type ComponentProps, type ReactNode } from 'react'
import { IonButton, IonIcon, IonInput } from '@ionic/react'
import { alertCircleOutline, checkmarkCircleOutline, closeOutline, informationCircleOutline, warningOutline } from 'ionicons/icons'
import './AuthUi.css'

type AuthInputProps = Omit<ComponentProps<typeof IonInput>, 'className' | 'fill' | 'labelPlacement' | 'onIonInput' | 'ref'> & {
  onValueChange?: (value: string) => void
  normalizeValue?: (value: string) => string
}

export function sixDigitCode(value: string) {
  return value.replace(/\D/g, '').slice(0, 6)
}

export function AuthInput({ autofocus, errorText, onValueChange, normalizeValue, ...props }: AuthInputProps) {
  const input = useRef<HTMLIonInputElement>(null)
  useEffect(() => {
    if (autofocus) void input.current?.setFocus()
  }, [autofocus])
  return <IonInput
    {...props}
    ref={input}
    className={errorText ? 'auth-input ion-invalid ion-touched' : 'auth-input'}
    fill="outline"
    labelPlacement="stacked"
    autofocus={autofocus}
    errorText={errorText}
    onIonInput={onValueChange && ((event) => {
      const typed = event.detail.value ?? ''
      const value = normalizeValue?.(typed) ?? typed
      // Ionic owns the native input and React may skip a render when normalization leaves state unchanged.
      if (value !== typed) event.target.value = value
      onValueChange(value)
    })}
  />
}

const noticeIcons = {
  danger: alertCircleOutline,
  info: informationCircleOutline,
  success: checkmarkCircleOutline,
  warning: warningOutline,
}

export function AuthNotice({ kind, children, onClose, action }: {
  kind: keyof typeof noticeIcons
  children: ReactNode
  onClose?: () => void
  action?: ReactNode
}) {
  return <div className="auth-notice" data-kind={kind} role={kind === 'danger' || kind === 'warning' ? 'alert' : 'status'}>
    <IonIcon icon={noticeIcons[kind]} aria-hidden="true" />
    <div className="auth-notice-body">{children}{action}</div>
    {onClose && <IonButton type="button" fill="clear" aria-label="閉じる" onClick={onClose}>
      <IonIcon slot="icon-only" icon={closeOutline} aria-hidden="true" />
    </IonButton>}
  </div>
}
