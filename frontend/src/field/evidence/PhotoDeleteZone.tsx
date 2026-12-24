import { useRef } from 'react'

import { Button } from '../../components/Button'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { FormError } from '../../ui/Form'
import type { DeleteState } from './PhotoList'
import { PhotoReportReferences } from './PhotoReportReferences'
import { photoIdentity, targetOf } from './PhotoList'
import type { CoverageItem, FieldPhoto } from './types'

/**
 * 修改頁底部的「危險操作」區（UDS-R26、危險操作矩陣）。
 *
 * 刪除照片是軟刪除（FEV-R10）：觸發鈕為外框紅、只放在照片的修改頁，
 * 確認框先說明對象與後果，預設焦點在取消。只有本人在進行中的任務才會
 * 進到修改頁，鎖定的照片根本沒有入口，原因由頁面上方的任務狀態訊息說明。
 */
export function PhotoDeleteZone({
  photo,
  item,
  deleting,
  disabled,
  onAsk,
  onCancel,
  onConfirm,
}: {
  photo: FieldPhoto
  item: CoverageItem
  deleting: DeleteState | null
  /** 修改頁儲存中時不得同時刪除。 */
  disabled: boolean
  onAsk: (photo: FieldPhoto) => void
  onCancel: () => void
  onConfirm: (photo: FieldPhoto) => Promise<void>
}) {
  const trigger = useRef<HTMLButtonElement | null>(null)
  const confirming = deleting?.photoId === photo.id ? deleting : null
  const target = targetOf(photo, item)
  return (
    <section
      aria-labelledby="evidence-danger-title"
      className="evidence-danger"
    >
      <h3 id="evidence-danger-title">危險操作</h3>
      <PhotoReportReferences photo={photo} />
      {!photo.report_references?.length && (
        <div className="evidence-danger-row">
          <p>刪除後這張照片不再計入「已拍幾張」，現場清單也看不到。</p>
          <Button
            aria-label={`刪除照片，${photoIdentity(photo)}`}
            disabled={disabled || Boolean(confirming?.busy)}
            onClick={(event) => {
              trigger.current = event.currentTarget
              onAsk(photo)
            }}
            type="button"
            variant="danger"
          >
            刪除照片
          </Button>
        </div>
      )}
      {confirming && !photo.report_references?.length && (
        <ConfirmBox
          busy={confirming.busy}
          cancelLabel="取消"
          confirmLabel="確認刪除"
          headingLevel={3}
          onCancel={() => {
            onCancel()
            trigger.current?.focus({ preventScroll: true })
          }}
          onConfirm={() => onConfirm(photo)}
          title="刪除這張照片？"
          variant="danger"
        >
          <p>
            要刪除{photoIdentity(photo)}（{target}）？
          </p>
          {photo.caption?.trim() && <p>註記：{photo.caption}</p>}
          <p>
            刪除後這張照片不再計入「已拍幾張」，現場清單也看不到；需要時請重新拍攝。
          </p>
          {confirming.error && (
            <FormError focusRequest={1} tabIndex={-1}>
              {confirming.error}
            </FormError>
          )}
        </ConfirmBox>
      )}
    </section>
  )
}
