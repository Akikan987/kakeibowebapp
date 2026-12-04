import { IonItem } from '@ionic/react'
import { useId, type ReactNode, type Ref, type SelectHTMLAttributes } from 'react'
import './SelectField.css'

export function SelectField({ label, value, children, onChange, disabled, inline, selectRef, required, 'aria-invalid': ariaInvalid, 'aria-describedby': ariaDescribedBy }: {
  label: string
  value: string | number
  children: ReactNode
  onChange: (value: string) => void
  disabled?: boolean
  inline?: boolean
  selectRef?: Ref<HTMLSelectElement>
} & Pick<SelectHTMLAttributes<HTMLSelectElement>, 'required' | 'aria-invalid' | 'aria-describedby'>) {
  const id = useId()
  return <IonItem className={`ledger-select-field${inline ? ' ledger-select-field-inline' : ''}`} lines="none" data-invalid={ariaInvalid}>
    <div className="ledger-select-content">
      <label htmlFor={id}>{label}</label>
      <select id={id} ref={selectRef} value={value} disabled={disabled} required={required} aria-invalid={ariaInvalid} aria-describedby={ariaDescribedBy} onChange={(event) => onChange(event.currentTarget.value)}>
        {children}
      </select>
    </div>
  </IonItem>
}
