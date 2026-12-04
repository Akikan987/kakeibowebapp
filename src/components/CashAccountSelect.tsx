import type { Ref } from 'react'
import { useStore } from '../store'
import { SelectField } from './SelectField'

export function CashAccountSelect({ value, onChange, label = '記録する口座・財布', allowEmpty = true, selectRef, inline, onSelect }: {
  value: string
  onChange: (value: string) => void
  label?: string
  allowEmpty?: boolean
  selectRef?: Ref<HTMLSelectElement>
  inline?: boolean
  onSelect?: () => void
}) {
  const s = useStore()
  return <SelectField label={label} value={value} selectRef={selectRef} inline={inline} onChange={(next) => { onChange(next); onSelect?.() }}>
    {(allowEmpty || !value) && <option value="" disabled={!allowEmpty}>{allowEmpty ? '未指定（残高には反映しない）' : '選択してください'}</option>}
    {value && !s.cashAccounts.some((row) => row.id === value) && <option value={value} disabled>削除済みの口座</option>}
    {s.cashAccounts.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
  </SelectField>
}
