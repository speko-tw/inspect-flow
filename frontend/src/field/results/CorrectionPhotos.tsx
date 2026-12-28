import type { RefObject } from 'react'

import { Button } from '../../components/Button'
import { PhotoReportReferences } from '../evidence/PhotoReportReferences'
import { PhotoThumb } from '../evidence/PhotoThumb'
import { photoImageUrl } from '../evidence/evidenceApi'
import type { FieldPhoto } from '../evidence/types'
import type { fieldAttributesFor } from './fieldErrorText'
import {
  PhotoReplacementEditor,
  type FieldPhotoReplacementDraft,
} from './PhotoReplacementEditor'
import type { PreparedFieldPhotoReplacement } from './photoCorrectionsApi'
import type { Point } from './resultTypes'

/**
 * 更正模式下的檢查項目照片：可改註記，或替換現場版；
 * 替換時改顯示編修器。
 */
export function CorrectionPhotos({
  taskId,
  correctionPhotos,
  points,
  saving,
  captionDrafts,
  replacementPhoto,
  replacementEditorRef,
  fieldAttributes,
  fieldError,
  updateCaptionDraft,
  setReplacementPhoto,
  setReplacementDraft,
  setPendingReplacement,
}: {
  taskId: string
  correctionPhotos: FieldPhoto[]
  points: Point[]
  saving: boolean
  captionDrafts: Record<string, string>
  replacementPhoto: FieldPhoto | null
  replacementEditorRef: RefObject<HTMLDivElement | null>
  fieldAttributes: (path: string) => ReturnType<typeof fieldAttributesFor>
  fieldError: (key: string) => string
  updateCaptionDraft: (photoId: string, value: string) => void
  setReplacementPhoto: (photo: FieldPhoto | null) => void
  setReplacementDraft: (draft: FieldPhotoReplacementDraft | null) => void
  setPendingReplacement: (value: PreparedFieldPhotoReplacement | null) => void
}) {
  return (
    <div className="field-correction-photos">
      {correctionPhotos.map((photo) => (
        <article className="field-correction-photo" key={photo.id}>
          <PhotoThumb
            alt={photo.caption || '現場照片'}
            height={photo.height}
            labels={photo.labels}
            layer={photo.layer}
            render={photo.layer_render}
            src={photoImageUrl(taskId, photo.id, photo, 640)}
            timezone={photo.label_timezone}
            width={photo.width}
          />
          <p>{photo.caption || '未填註記'}</p>
          <small>
            {photo.is_overview
              ? '整體照片（不計入檢查項目覆蓋）'
              : `佐證檢查項目：${photo.point_ids
                  .map(
                    (id) =>
                      points.find((point) => point.pointId === id)?.sequence,
                  )
                  .filter((sequence): sequence is number => sequence != null)
                  .map((sequence) => `檢查項目 ${sequence}`)
                  .join('、')}`}
          </small>
          <label className="field-result-input">
            照片註記
            <input
              {...fieldAttributes(`/photos/${photo.id}/caption`)}
              disabled={saving}
              maxLength={500}
              value={captionDrafts[photo.id] ?? photo.caption ?? ''}
              onChange={(event) =>
                updateCaptionDraft(photo.id, event.target.value)
              }
            />
            {fieldError(`/photos/${photo.id}/caption`) && (
              <small id={`/photos/${photo.id}/caption-error`}>
                {fieldError(`/photos/${photo.id}/caption`)}
              </small>
            )}
          </label>
          <PhotoReportReferences photo={photo} />
          {!replacementPhoto && !photo.report_references?.length && (
            <Button
              disabled={saving}
              type="button"
              variant="secondary"
              onClick={() => {
                setReplacementPhoto(photo)
                setReplacementDraft(null)
                setPendingReplacement(null)
              }}
            >
              替換現場版
            </Button>
          )}
        </article>
      ))}
      {replacementPhoto && (
        <div ref={replacementEditorRef} tabIndex={-1}>
          <PhotoReplacementEditor
            key={replacementPhoto.id}
            taskId={taskId}
            photo={replacementPhoto}
            saving={saving}
            onPrepared={(next) => {
              setReplacementDraft(next)
              setPendingReplacement(null)
            }}
            onCancel={() => {
              setReplacementPhoto(null)
              setReplacementDraft(null)
              setPendingReplacement(null)
            }}
          />
        </div>
      )}
    </div>
  )
}
