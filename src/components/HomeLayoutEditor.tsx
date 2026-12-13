import { useLayoutEffect, useRef, useState } from 'react'
import { IonIcon } from '@ionic/react'
import { arrowDown, arrowUp } from 'ionicons/icons'
import { Button, Modal } from './ui'
import { initialHomeLayout, moveHomeSection, type HomeLayout, type HomeSection } from '../domain/homeLayout'

const labels: Record<HomeSection, string> = {
  recent: '最近の明細・Gmail候補',
  schedule: 'お金の予定・割り勘',
  month: '月の切り替え',
  balance: '月ごとの収支',
  daily: '日別の支出',
  categories: '品目別の支出',
}

export function HomeLayoutEditor({ layout, onClose, onSave }: {
  layout: HomeLayout
  onClose: () => void
  onSave: (layout: HomeLayout) => boolean
}) {
  const [draft, setDraft] = useState(layout)
  const [status, setStatus] = useState('')
  const [saveFailed, setSaveFailed] = useState(false)
  const moveFocus = useRef<HTMLButtonElement | null>(null)

  useLayoutEffect(() => {
    moveFocus.current?.focus({ preventScroll: true })
    moveFocus.current = null
  }, [draft.order])

  function move(section: HomeSection, direction: -1 | 1, button: HTMLButtonElement) {
    const order = moveHomeSection(draft.order, section, direction)
    if (order === draft.order) return
    moveFocus.current = button
    setDraft({ ...draft, order })
    setStatus(labels[section] + 'を' + (order.indexOf(section) + 1) + '番目に移動しました')
  }

  return <Modal title="ホームを編集" onClose={onClose}>
    <div className="home-layout-editor">
      <ol className="home-layout-editor__sections" aria-label="ホームの表示順">
        {draft.order.map((section, index) => <li key={section} data-home-layout-item={section}>
          {section === 'month'
            ? <span className="home-layout-editor__label">{labels[section]}</span>
            : <label className="home-layout-editor__label">
                <input type="checkbox" checked={!draft.hidden.includes(section)} onChange={(event) => {
                  const checked = event.target.checked
                  setDraft((previous) => ({
                    ...previous,
                    hidden: checked ? previous.hidden.filter((item) => item !== section) : [...previous.hidden, section],
                  }))
                }} />
                <span>{labels[section]}</span>
              </label>}
          <div className="home-layout-editor__moves">
            <button type="button" aria-label={labels[section] + 'を上に移動'} aria-disabled={index === 0}
              onClick={(event) => move(section, -1, event.currentTarget)}><IonIcon icon={arrowUp} aria-hidden="true" /></button>
            <button type="button" aria-label={labels[section] + 'を下に移動'} aria-disabled={index + 1 === draft.order.length}
              onClick={(event) => move(section, 1, event.currentTarget)}><IonIcon icon={arrowDown} aria-hidden="true" /></button>
          </div>
        </li>)}
      </ol>
      <p className="sr-only" role="status">{status}</p>
      <Button variant="text" onClick={() => {
        setDraft(initialHomeLayout())
        setStatus('初期設定に戻しました')
      }}>初期設定に戻す</Button>
      {saveFailed && <p className="home-layout-editor__error" role="alert">ホームの設定をこの端末に保存できませんでした。</p>}
      <div className="home-layout-editor__actions">
        <Button variant="outline" onClick={onClose}>キャンセル</Button>
        <Button onClick={() => { if (!onSave(draft)) setSaveFailed(true) }}>保存</Button>
      </div>
    </div>
  </Modal>
}
