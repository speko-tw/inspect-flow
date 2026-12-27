import type { Dispatch, SetStateAction } from 'react'
import { Button } from '../../../components/Button'
import { keepTogether } from '../../../components/NoBreak'
import { Notice } from '../../../ui/Notice'
import type { SheetPoint } from '../../../sheets'
import type { CaptureTarget } from '../../evidence/CoverageList'
import type { CaptureSource, FieldPhoto } from '../../evidence/types'
import { HttpError } from '../../../http'
import { withFieldDeadline } from '../../requestDeadline'
import { fetchFieldPhotos, updatePhoto } from '../../evidence/evidenceApi'
import { markCameraIntent } from '../../evidence/cameraIntent'
import type { SheetAnswer } from './answer'
import type { SheetFlow } from './useSheetFlow'

type Undo = { photoId: string; pointId: string } | null
/** 項目照片操作區；上傳佇列與輸入保存由外層維持跨項目生命週期。 */
export function SheetPhotoSection({
  point,
  photos,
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
  sessionPaused,
  setPhotoHost,
}: {
  point: SheetPoint
  photos: FieldPhoto[]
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
  sessionPaused: boolean
  setPhotoHost: Dispatch<SetStateAction<HTMLElement | null>>
}) {
  // 與縮圖使用同一份照片及涵蓋關聯，避免快照計數落後於照片清單。
  const photoCount = photos.filter(
    (photo) => !photo.is_overview && photo.point_ids.includes(point.point_id),
  ).length
  function startCapture(source: CaptureSource) {
    flow.saveBeforeCapture()
    if (source === 'camera') markCameraIntent(taskId)
    capture?.(
      { itemId: groupId!, pointIds: [point.point_id], overview: false },
      source,
    )
  }
  return (
    <section className="sheet-photo-first" aria-label="項目照片">
      <p className="sheet-photo-prompt">
        {keepTogether(
          value.outcome === 'NA'
            ? '不適用的項目不用拍照'
            : `至少 ${Math.max(1, point.min_photos)} 張，已有 ${photoCount} 張`,
        )}
      </p>
      <div className="sheet-choice-row">
        <Button
          disabled={!capture || !groupId || !editable || saving}
          onClick={() => startCapture('camera')}
        >
          拍照
        </Button>
        <Button
          disabled={!capture || !groupId || !editable || saving}
          onClick={() => startCapture('library')}
        >
          從相簿選擇
        </Button>
        {photoCount === 0 && lastPhoto && editable && (
          <Button
            disabled={saving}
            onClick={() =>
              void flow.run(async () => {
                const latest = (
                  await withFieldDeadline(fetchFieldPhotos(taskId))
                ).find((photo) => photo.id === lastPhoto.id)
                if (!latest) throw new HttpError(404)
                await withFieldDeadline(
                  updatePhoto(taskId, lastPhoto.id, {
                    caption: latest.caption,
                    point_ids: [
                      ...new Set([...latest.point_ids, point.point_id]),
                    ],
                  }),
                  'PATCH',
                )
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
                const photo = (
                  await withFieldDeadline(fetchFieldPhotos(taskId))
                ).find((p) => p.id === undoPhoto?.photoId)
                if (!photo) throw new HttpError(404)
                await withFieldDeadline(
                  updatePhoto(taskId, photo.id, {
                    caption: photo.caption,
                    point_ids: photo.point_ids.filter(
                      (id) => id !== undoPhoto.pointId,
                    ),
                  }),
                  'PATCH',
                )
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
