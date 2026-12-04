import { IonChip, IonIcon, IonItem, IonLabel } from '@ionic/react'
import useAutocomplete from '@mui/material/useAutocomplete'
import { chevronDown, close, closeCircleOutline } from 'ionicons/icons'
import { useMemo, useState } from 'react'
import {
  MAX_PAYMENT_NETWORK_LENGTH,
  MAX_PAYMENT_NETWORKS,
  PAYMENT_NETWORKS,
  paymentNetworkKey,
  paymentNetworkLabel,
  type PaymentNetwork,
} from '../paymentNetworks'

type Props = {
  value: PaymentNetwork[]
  options?: PaymentNetwork[]
  onChange: (value: PaymentNetwork[]) => void
}

export function PaymentNetworkSelect({ value, options = [], onChange }: Props) {
  const [inputValue, setInputValue] = useState('')
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const limitLength = (text: string) => Array.from(text).slice(0, MAX_PAYMENT_NETWORK_LENGTH).join('')
  const choices = useMemo(() => {
    const seen = new Set<string>()
    return [...PAYMENT_NETWORKS, ...options, ...value].filter((item) => {
      const key = paymentNetworkKey(item)
      if (!key || seen.has(key)) return false
      seen.add(key)
      return true
    })
  }, [options, value])

  const commit = (raw: string) => {
    const replaceIndex = editingKey === null ? -1 : value.findIndex((item) => paymentNetworkKey(item) === editingKey)
    const next = limitLength(raw.trim())
    if (!next) {
      setInputValue('')
      setEditingKey(null)
      return
    }
    const current = [...value]
    const duplicateIndex = current.findIndex((item, index) => index !== replaceIndex && paymentNetworkKey(item) === paymentNetworkKey(next))
    if (replaceIndex >= 0 && replaceIndex < current.length) {
      if (duplicateIndex === -1) current[replaceIndex] = next
    } else if (duplicateIndex === -1 && current.length < MAX_PAYMENT_NETWORKS) {
      current.push(next)
    }
    onChange(current)
    setInputValue('')
    setEditingKey(null)
  }

  const autocomplete = useAutocomplete<PaymentNetwork, true, false, true>({
    multiple: true,
    freeSolo: true,
    openOnFocus: true,
    open: pickerOpen,
    onOpen: () => setPickerOpen(true),
    onClose: () => setPickerOpen(false),
    options: choices,
    value,
    inputValue,
    getOptionLabel: paymentNetworkLabel,
    isOptionEqualToValue: (option, selected) => paymentNetworkKey(option) === paymentNetworkKey(selected),
    filterSelectedOptions: true,
    onInputChange: (_, next, reason) => { if (reason !== 'reset') setInputValue(limitLength(next)) },
    onChange: (_, nextValues, reason, details) => {
      if (reason === 'removeOption' || reason === 'clear') {
        onChange(nextValues as PaymentNetwork[])
        setEditingKey(null)
        setInputValue('')
        return
      }
      const selected = details?.option
      if (typeof selected === 'string' && selected.trim()) commit(selected)
    },
  })
  const { onBlur, ...inputProps } = autocomplete.getInputProps()
  const helpId = `${autocomplete.id}-help`

  return <div className="payment-network" {...autocomplete.getRootProps()}>
    <label {...autocomplete.getInputLabelProps()}>支払方式（任意・複数選択）</label>
    <IonItem className="payment-network-input" lines="none" ref={autocomplete.setAnchorEl}>
      <div className="payment-network-entry">
        <div className="payment-network-tags">{value.map((tag, index) => {
          const { key, onDelete, ...itemProps } = autocomplete.getItemProps({ index })
          const label = paymentNetworkLabel(tag)
          return <IonChip key={key} outline>
            <button {...itemProps} type="button" aria-label={`${label}を編集`} onClick={() => {
              setEditingKey(paymentNetworkKey(tag))
              setInputValue(tag)
              requestAnimationFrame(() => document.getElementById(autocomplete.id)?.focus())
            }}>{label}</button>
            <button type="button" aria-label={`${label}を削除`} onClick={onDelete}><IonIcon icon={close} aria-hidden="true" /></button>
          </IonChip>
        })}</div>
        <div className="payment-network-controls">
          <input {...inputProps} placeholder={value.length >= MAX_PAYMENT_NETWORKS ? '上限に達しています' : '例: QUICPay、Suica'} aria-describedby={helpId}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229 || !inputValue.trim()) return
              const input = event.currentTarget
              const activeId = input.getAttribute('aria-activedescendant')
              // After filtering, the autocomplete can retain a highlight for an option that has disappeared.
              if (autocomplete.popupOpen && activeId && input.ownerDocument.getElementById(activeId)?.getAttribute('role') === 'option') return
              event.preventDefault()
              event.stopPropagation()
              commit(inputValue)
              setPickerOpen(false)
            }}
            onBlur={(event) => { onBlur?.(event); if (inputValue.trim()) commit(inputValue); else setEditingKey(null) }} />
          {autocomplete.dirty && <button {...autocomplete.getClearProps()} type="button" aria-label="クリア"><IonIcon icon={closeCircleOutline} aria-hidden="true" /></button>}
          <button {...autocomplete.getPopupIndicatorProps()} type="button" aria-label={autocomplete.popupOpen ? '候補を閉じる' : '候補を開く'} aria-expanded={autocomplete.popupOpen}><IonIcon icon={chevronDown} aria-hidden="true" /></button>
        </div>
      </div>
    </IonItem>
    {autocomplete.popupOpen && autocomplete.groupedOptions.length > 0 && <ul className="payment-network-options" {...autocomplete.getListboxProps()}>
      {autocomplete.groupedOptions.map((option, index) => {
        const { key, ...optionProps } = autocomplete.getOptionProps({ option: option as PaymentNetwork, index })
        return <li key={key} {...optionProps}><IonItem lines="none"><IonLabel>{paymentNetworkLabel(option as PaymentNetwork)}</IonLabel></IonItem></li>
      })}
    </ul>}
    <p id={helpId} className="payment-network-help">選択、または入力して Enter で追加。選んだ名前を押すと編集できます（最大{MAX_PAYMENT_NETWORKS}件・各{MAX_PAYMENT_NETWORK_LENGTH}文字）。同じ方式を複数カードに登録すると自動選択しません。</p>
  </div>
}
