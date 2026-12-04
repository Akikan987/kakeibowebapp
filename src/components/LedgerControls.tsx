import { IonButton, IonIcon } from '@ionic/react'
import './LedgerControls.css'

export function LedgerIconButton({ label, icon, onClick, color }: {
  label: string
  icon: string
  onClick: () => void
  color?: 'danger'
}) {
  return (
    <IonButton type="button" fill="clear" color={color} className="ledger-icon-button" aria-label={label} onClick={onClick}>
      <IonIcon slot="icon-only" icon={icon} aria-hidden="true" />
    </IonButton>
  )
}
