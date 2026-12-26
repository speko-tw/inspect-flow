import type { Dispatch, SetStateAction } from 'react'
import { Button } from '../../../components/Button'
import { keepTogether } from '../../../components/NoBreak'
import { Notice } from '../../../ui/Notice'
import type { SheetPoint } from '../../../sheets'
import type { CaptureTarget } from '../../evidence/CoverageList'
import type { CaptureSource, FieldPhoto } from '../../evidence/types'
import { updatePhoto } from '../../evidence/evidenceApi'
import type { SheetAnswer } from './answer'
import type { SheetFlow } from './useSheetFlow'

type Undo = { photoId: string; pointId: string } | null
/** 項目照片操作區；上傳佇列與輸入保存由外層維持跨項目生命週期。 */
export function SheetPhotoSection({
  point,
  value,
  capture,
  groupId,
  editable,
  saving,
  lastPhoto,
  undoPhoto,
  setUndoPhoto,
  flow,
  taskId,
  refreshPhotos,
  photos,
  sessionPaused,
  setPhotoHost,
}: {
  point: SheetPoint
  value: SheetAnswer
  capture: ((target: CaptureTarget, source: CaptureSource) => void) | null
  groupId?: string
  editable: boolean
  saving: boolean
  lastPhoto?: FieldPhoto
  undoPhoto: Undo
  setUndoPhoto: Dispatch<SetStateAction<Undo>>
  flow: SheetFlow
  taskId: string
  refreshPhotos: () => Promise<void>
  photos: FieldPhoto[]
  sessionPaused: boolean
  setPhotoHost: Dispatch<SetStateAction<HTMLElement | null>>
}) {
  return (
    <section className="sheet-photo-first" aria-label="項目照片">
      <p className="sheet-photo-prompt">
        <strong>先拍照：</strong>
        {value.outcome === 'NA' ? (
          '不適用的項目不用拍照。'
        ) : (
          <>
            {keepTogether(`至少 ${Math.max(1, point.min_photos)} 張`)}
            ，可共用， 其他稍後補。
            {point.photo_count < Math.max(1, point.min_photos) &&
              `本項還差 ${Math.max(1, point.min_photos) - point.photo_count} 張。`}
          </>
        )}
      </p>
      <div className="sheet-choice-row">
        <Button
          disabled={!capture || !groupId || !editable || saving}
          onClick={() =>
            capture?.(
              {
                itemId: groupId!,
                pointIds: [point.point_id],
                overview: false,
              },
              'camera',
            )
          }
        >
          拍照
        </Button>
        <Button
          disabled={!capture || !groupId || !editable || saving}
          onClick={() =>
            capture?.(
              {
                itemId: groupId!,
                pointIds: [point.point_id],
                overview: false,
              },
              'library',
            )
          }
        >
          從相簿選擇
        </Button>
        {point.photo_count === 0 && lastPhoto && editable && (
          <Button
            disabled={saving}
            onClick={() =>
              void flow.run(async () => {
                await updatePhoto(taskId, lastPhoto.id, {
                  caption: lastPhoto.caption,
                  point_ids: [
                    ...new Set([...lastPhoto.point_ids, point.point_id]),
                  ],
                })
                setUndoPhoto({
                  photoId: lastPhoto.id,
                  pointId: point.point_id,
                })
                await refreshPhotos()
              })
            }
          >
            沿用上一張照片
          </Button>
        )}
        {undoPhoto?.pointId === point.point_id && editable && (
          <Button
            disabled={saving}
            onClick={() =>
              void flow.run(async () => {
                const photo = photos.find((p) => p.id === undoPhoto?.photoId)
                if (!photo) throw new Error('photo missing')
                await updatePhoto(taskId, photo.id, {
                  caption: photo.caption,
                  point_ids: photo.point_ids.filter(
                    (id) => id !== undoPhoto.pointId,
                  ),
                })
                setUndoPhoto(null)
                await refreshPhotos()
              })
            }
          >
            取消沿用
          </Button>
        )}
      </div>
      {sessionPaused && (
        <Notice variant="warning" autoReveal={false}>
          登入已過期。請用新分頁登入原帳號，現在加入的照片會先等待，回來後才上傳。
          請勿重新整理或關閉分頁。
        </Notice>
      )}
      <div ref={setPhotoHost} />
    </section>
  )
}
