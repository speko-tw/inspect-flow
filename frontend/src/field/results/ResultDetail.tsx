import type { ReactNode, RefObject } from 'react'

import { Button } from '../../components/Button'
import { Card } from '../../components/Card'
import { Notice } from '../../ui/Notice'
import type { FieldCorrection } from '../api'
import type { FieldPhoto } from '../evidence/types'
import { CorrectionEditor } from './CorrectionEditor'
import { CorrectionHistory } from './CorrectionHistory'
import { CorrectionPhotos } from './CorrectionPhotos'
import type { fieldAttributesFor } from './fieldErrorText'
import type { FieldPhotoReplacementDraft } from './PhotoReplacementEditor'
import type { PreparedFieldPhotoReplacement } from './photoCorrectionsApi'
import { resultLabel, severityLabel } from './resultCopy'
import type { Draft, DetailPoint, Point } from './resultTypes'

/**
 * 已作答檢查項目的唯讀詳情：判定與實測值、照片，並讓有權限的人進入更正；
 * 下方是這個檢查項目的更正紀錄。更正草稿與錯誤狀態由上層持有。
 */
export function ResultDetail({
  taskId,
  current,
  points,
  draft,
  saving,
  editing,
  notice,
  canCorrectResults,
  canReadCorrections,
  correctionPhotos,
  captionDrafts,
  replacementPhoto,
  replacementEditorRef,
  correctionReason,
  correctionReasonRequired,
  correctionTextPath,
  correctionChanged,
  correctionBarHidden,
  correctionDirty,
  discardAction,
  discardBox,
  corrections,
  correctionsError,
  photoHostRef,
  screenHeadingRef,
  fieldAttributes,
  fieldError,
  updateDraft,
  updateCaptionDraft,
  updateCorrectionReason,
  setDiscardAction,
  setReplacementPhoto,
  setReplacementDraft,
  setPendingReplacement,
  startCorrection,
  cancelCorrection,
  saveCorrection,
  leaveDetail,
  loadCorrections,
}: {
  taskId: string
  current: DetailPoint
  points: Point[]
  draft: Draft
  saving: boolean
  editing: boolean
  notice: string
  canCorrectResults: boolean
  canReadCorrections: boolean
  correctionPhotos: FieldPhoto[]
  captionDrafts: Record<string, string>
  replacementPhoto: FieldPhoto | null
  replacementEditorRef: RefObject<HTMLDivElement | null>
  correctionReason: string
  correctionReasonRequired: boolean
  correctionTextPath: string
  correctionChanged: boolean
  correctionBarHidden: boolean
  correctionDirty: boolean
  discardAction: 'cancel' | 'back' | null
  discardBox: ReactNode
  corrections: FieldCorrection[]
  correctionsError: boolean
  photoHostRef: (host: HTMLElement | null) => void
  screenHeadingRef: RefObject<HTMLHeadingElement | null>
  fieldAttributes: (path: string) => ReturnType<typeof fieldAttributesFor>
  fieldError: (key: string) => string
  updateDraft: (update: (value: Draft) => Draft) => void
  updateCaptionDraft: (photoId: string, value: string) => void
  updateCorrectionReason: (reason: string) => void
  setDiscardAction: (action: 'cancel' | 'back' | null) => void
  setReplacementPhoto: (photo: FieldPhoto | null) => void
  setReplacementDraft: (draft: FieldPhotoReplacementDraft | null) => void
  setPendingReplacement: (value: PreparedFieldPhotoReplacement | null) => void
  startCorrection: (result: DetailPoint['result']) => void
  cancelCorrection: () => void
  saveCorrection: () => Promise<void>
  leaveDetail: () => void
  loadCorrections: () => Promise<void>
}) {
  return (
    <>
      <Button
        variant="text"
        disabled={saving}
        onClick={() => {
          if (saving) return
          if (correctionDirty) {
            setDiscardAction('back')
            return
          }
          leaveDetail()
        }}
      >
        返回查核結果
      </Button>
      {discardAction === 'back' && discardBox}
      <Card className="field-result-detail">
        <h2 ref={screenHeadingRef} tabIndex={-1}>
          檢查項目 {current.sequence}：{current.title}
        </h2>
        <p>
          判定：{resultLabel(current.result.outcome)}
          {current.result.outcome === 'FAIL' && current.result.severity
            ? `｜嚴重度：${severityLabel(current.result.severity)}`
            : ''}
        </p>
        {current.result.comment && <p>註解：{current.result.comment}</p>}
        {current.result.na_reason && (
          <p>不適用原因：{current.result.na_reason}</p>
        )}
        {current.result.measurements.map((measurement) => {
          const field = current.fields.find(
            (row) => row.id === measurement.field_id,
          )
          return (
            <p key={measurement.field_id}>
              {field?.name ?? '實測值'}：{measurement.value}
              {measurement.unit ? ` ${measurement.unit}` : ''}
            </p>
          )
        })}
        <section
          aria-label="檢查項目照片"
          className="field-result-photos"
          ref={photoHostRef}
          tabIndex={-1}
        >
          {editing && correctionPhotos.length > 0 && (
            <CorrectionPhotos
              taskId={taskId}
              correctionPhotos={correctionPhotos}
              points={points}
              saving={saving}
              captionDrafts={captionDrafts}
              replacementPhoto={replacementPhoto}
              replacementEditorRef={replacementEditorRef}
              fieldAttributes={fieldAttributes}
              fieldError={fieldError}
              updateCaptionDraft={updateCaptionDraft}
              setReplacementPhoto={setReplacementPhoto}
              setReplacementDraft={setReplacementDraft}
              setPendingReplacement={setPendingReplacement}
            />
          )}
        </section>
        {canCorrectResults && <p>更正會留下紀錄，且不會重新查核。</p>}
        {!editing && notice === '已儲存更正。' && <Notice>{notice}</Notice>}
        {canCorrectResults &&
          (editing ? (
            <CorrectionEditor
              current={current}
              draft={draft}
              saving={saving}
              correctionReason={correctionReason}
              correctionReasonRequired={correctionReasonRequired}
              correctionTextPath={correctionTextPath}
              correctionChanged={correctionChanged}
              correctionBarHidden={correctionBarHidden}
              discardAction={discardAction}
              discardBox={discardBox}
              fieldAttributes={fieldAttributes}
              fieldError={fieldError}
              updateDraft={updateDraft}
              updateCorrectionReason={updateCorrectionReason}
              cancelCorrection={cancelCorrection}
              saveCorrection={saveCorrection}
            />
          ) : (
            <Button
              variant="primary"
              onClick={() => startCorrection(current.result)}
            >
              更正這一項
            </Button>
          ))}
      </Card>
      {canReadCorrections && (
        <CorrectionHistory
          corrections={corrections}
          correctionsError={correctionsError}
          current={current}
          loadCorrections={loadCorrections}
        />
      )}
    </>
  )
}
