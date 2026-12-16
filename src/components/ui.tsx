import { useId, useLayoutEffect, useRef, useState, type ComponentProps, type CSSProperties, type InputHTMLAttributes, type ReactNode } from 'react'
import { IonButton, IonCard, IonIcon, IonItem, IonModal, IonToast } from '@ionic/react'
import { calculatorOutline, checkmarkCircleOutline, chevronBack, chevronForward, closeOutline } from 'ionicons/icons'
import { styled, type SxProps, type Theme } from '@mui/material/styles'
import { registerModalBackHandler } from '../sectionNavigation'
import { AmountCalculator } from './AmountCalculator'
import './ui.css'

const StyledCard = styled(IonCard)({})
const StyledButton = styled(IonButton)({})
const StyledField = styled('div')({})

export const yen = (v: number) => `¥${v.toLocaleString('ja-JP')}`

export const formatDate = (ms: number) => {
  const d = new Date(ms)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

export const formatDateTime = (ms: number) => {
  if (!ms) return '―'
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export const toLocalInput = (ms: number) => {
  if (!Number.isFinite(new Date(ms).getTime())) return ''
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}
export const fromLocalInput = (s: string) => new Date(s).getTime()

export function Screen({ children }: { children: ReactNode }) {
  return <div className="ledger-screen">{children}</div>
}

export function LargeTitle({ children }: { children: ReactNode }) {
  return <h1 className="ledger-screen-title">{children}</h1>
}

export function SectionHeader({ children }: { children: ReactNode }) {
  return <h2 className="ledger-section-title">{children}</h2>
}

export function Card({ className, variant, ...props }: ComponentProps<typeof StyledCard> & { variant?: 'outlined' }) {
  return <StyledCard {...props} className={`ledger-card${className ? ` ${className}` : ''}`} data-outlined={variant} />
}

export function Divider() {
  return <hr className="ledger-divider" />
}

export function Notice({ children, tone = 'info', action, onClose, sx }: {
  children: ReactNode
  tone?: 'info' | 'warning' | 'error' | 'success'
  action?: ReactNode
  onClose?: () => void
  sx?: SxProps<Theme>
}) {
  return <StyledField className="ledger-notice" data-tone={tone} sx={sx}>
    <div role={tone === 'error' || tone === 'warning' ? 'alert' : 'status'}>{children}</div>
    {(action || onClose) && <div className="ledger-notice-actions">
      {action}
      {onClose && <IonButton fill="clear" aria-label="閉じる" onClick={onClose}><IonIcon slot="icon-only" icon={closeOutline} aria-hidden="true" /></IonButton>}
    </div>}
  </StyledField>
}

export function MonthSwitcher({ year, month, onPrevious, onNext, sx }: {
  year: number
  month: number
  onPrevious: () => void
  onNext: () => void
  sx?: SxProps<Theme>
}) {
  return (
    <Card sx={sx}>
      <div className="ledger-month-switcher">
        <IonButton fill="clear" onClick={onPrevious} aria-label="前の月"><IonIcon slot="icon-only" icon={chevronBack} aria-hidden="true" /></IonButton>
        <span aria-live="polite">{year}年{month}月</span>
        <IonButton fill="clear" onClick={onNext} aria-label="次の月"><IonIcon slot="icon-only" icon={chevronForward} aria-hidden="true" /></IonButton>
      </div>
    </Card>
  )
}

type FieldProps = {
  label: string
  inputRef?: React.Ref<HTMLInputElement>
  sx?: SxProps<Theme>
  error?: boolean
  helperText?: ReactNode
  onCalculate?: (value: string) => void
  calculatorAllowNegative?: boolean
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'size'>

export function Field({ label, inputRef, sx, error, helperText, onCalculate, calculatorAllowNegative = false, ...props }: FieldProps) {
  const generatedId = useId()
  const inputId = props.id ?? generatedId
  const hintId = `${inputId}-hint`
  const describedBy = [props['aria-describedby'], helperText && hintId].filter(Boolean).join(' ') || undefined
  const [calculatorOpen, setCalculatorOpen] = useState(false)
  return (
    <>
      <StyledField className="ledger-field" data-invalid={error || undefined} data-disabled={props.disabled || undefined} sx={sx}>
        <IonItem className="ledger-field-item" lines="none">
          <div className="ledger-field-control">
            <label htmlFor={inputId}>{label}{props.required && <span aria-hidden="true"> *</span>}</label>
            <input {...props} id={inputId} ref={inputRef} aria-invalid={error || props['aria-invalid']} aria-describedby={describedBy} />
          </div>
          {onCalculate && <IonButton slot="end" fill="clear" type="button" aria-label={`${label}を電卓で計算`} disabled={props.disabled || props.readOnly} onClick={() => setCalculatorOpen(true)}>
            <IonIcon slot="icon-only" icon={calculatorOutline} aria-hidden="true" />
          </IonButton>}
        </IonItem>
        {helperText && <div id={hintId} className="ledger-field-hint" role={error ? 'alert' : undefined}>{helperText}</div>}
      </StyledField>
      {calculatorOpen && onCalculate && <AmountCalculator label={label} initial={String(props.value ?? '')} allowNegative={calculatorAllowNegative} onApply={onCalculate} onClose={() => setCalculatorOpen(false)} />}
    </>
  )
}

export function Button({
  children,
  variant = 'primary',
  color,
  size,
  startIcon,
  endIcon,
  className,
  style,
  ...props
}: {
  children: ReactNode
  variant?: 'primary' | 'outline' | 'text'
  color?: string
  startIcon?: ReactNode
  endIcon?: ReactNode
  size?: 'small' | 'medium' | 'large'
} & Omit<ComponentProps<typeof StyledButton>, 'color' | 'size'>) {
  return (
    <StyledButton
      {...props}
      className={`ledger-button${className ? ` ${className}` : ''}`}
      fill={variant === 'primary' ? 'solid' : variant === 'outline' ? 'outline' : 'clear'}
      size={size === 'medium' ? 'default' : size}
      style={color && variant === 'primary' ? { ...style, '--background': color, '--color': '#fff' } as CSSProperties : style}
    >
      {startIcon && <span className="ledger-button-icon" slot="start" aria-hidden="true">{startIcon}</span>}
      {children}
      {endIcon && <span className="ledger-button-icon" slot="end" aria-hidden="true">{endIcon}</span>}
    </StyledButton>
  )
}

export function Modal({
  title,
  children,
  onClose,
  dismissible = true,
  presentation = 'dialog',
}: {
  title: string
  children: ReactNode
  onClose: () => void
  dismissible?: boolean
  presentation?: 'dialog' | 'sheet'
}) {
  const modal = useRef<HTMLIonModalElement>(null)
  const requestClose = () => { if (dismissible) void modal.current?.dismiss() }
  const close = useRef(requestClose)
  close.current = requestClose
  useLayoutEffect(() => registerModalBackHandler(() => close.current()), [])
  return (
    <IonModal key={title} ref={modal} isOpen className={presentation === 'sheet' ? 'ledger-modal ledger-modal--sheet' : 'ledger-modal'}
      animated={!window.matchMedia('(prefers-reduced-motion: reduce)').matches}
      canDismiss={dismissible} backdropDismiss={dismissible} htmlAttributes={{ 'aria-label': title }} onDidDismiss={onClose}>
      <div className="ledger-dialog">
        <div className="ledger-dialog-heading">
          <h2>{title}</h2>
          {dismissible && <IonButton fill="clear" aria-label="閉じる" onClick={requestClose}><IonIcon slot="icon-only" icon={closeOutline} aria-hidden="true" /></IonButton>}
        </div>
        <div className="ledger-dialog-content">{children}</div>
      </div>
    </IonModal>
  )
}

export function Toast({
  text,
  kind,
  onDone,
  action,
}: {
  text: string
  kind: 'ok' | 'error'
  onDone: () => void
  action?: { label: string; onClick: () => void }
}) {
  return (
    <IonToast isOpen className="ledger-toast" positionAnchor="kakeibo-toast-anchor" message={text}
      icon={kind === 'ok' ? checkmarkCircleOutline : undefined} color={kind === 'error' ? 'danger' : undefined}
      animated={!window.matchMedia('(prefers-reduced-motion: reduce)').matches} onDidDismiss={onDone}
      buttons={[
        ...(action ? [{ text: action.label, handler: action.onClick }] : []),
        { icon: closeOutline, role: 'cancel', htmlAttributes: { 'aria-label': '閉じる' } },
      ]}
    />
  )
}
