import { useState } from 'react'
import { createPortal } from 'react-dom'

import { ConfirmBox } from '../../../ui/ConfirmBox'
import { useModalInert } from '../../../ui/useModalInert'
import type { InspectionType } from '../../../sheets'
import type { EditorRow } from './model'

/** 新增檢查表在這台裝置暫存的內容（IP-R35：依專案與使用者隔離，保留一天）。 */
export interface ChecklistDraft {
  title: string
  inspectionType: InspectionType | ''
  system: string
  instruction: string
  rows: EditorRow[]
}

/** 讀回來的資料可能被舊版或手動改壞：格式不對就當作沒有草稿。 */
export function isChecklistDraft(value: unknown): value is ChecklistDraft {
  if (!value || typeof value !== 'object') return false
  const draft = value as Partial<ChecklistDraft>
  return (
    typeof draft.title === 'string' &&
    ['', 'INTAKE', 'BUILD', 'TEST'].includes(String(draft.inspectionType)) &&
    typeof draft.system === 'string' &&
    typeof draft.instruction === 'string' &&
    Array.isArray(draft.rows) &&
    draft.rows.length > 0 &&
    new Set(draft.rows.map((row) => row?.id)).size === draft.rows.length &&
    draft.rows.every(
      (row) =>
        row &&
        typeof row.id === 'string' &&
        /^[A-Za-z0-9_-]{1,100}$/.test(row.id) &&
        typeof row.title === 'string' &&
        typeof row.standard === 'string' &&
        typeof row.unit === 'string' &&
        typeof row.photos === 'string' &&
        typeof row.instruction === 'string' &&
        Array.isArray(row.fields),
    )
  )
}

/**
 * 找到暫存草稿時必須先選擇的 modal：以 portal 掛在 body，並讓其餘畫面
 * inert，焦點不會跑到底層表單。
 */
export function RestoreDraftDialog({
  onContinue,
  onDiscard,
}: {
  onContinue: () => void
  onDiscard: () => void
}) {
  const [root, setRoot] = useState<HTMLDivElement | null>(null)
  useModalInert(true, root)
  return createPortal(
    <ConfirmBox
      cancelLabel="繼續編輯"
      confirmLabel="捨棄草稿"
      modal
      onCancel={onContinue}
      onConfirm={onDiscard}
      role="dialog"
      rootRef={setRoot}
      title="找到暫存的草稿"
      variant="danger"
    >
      <p>草稿只保存在這台裝置。要繼續編輯，或捨棄這份草稿？</p>
    </ConfirmBox>,
    document.body,
  )
}
