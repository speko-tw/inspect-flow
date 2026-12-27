import type { RefObject } from 'react'

import { BottomBar } from '../../components/BottomBar'
import { Button } from '../../components/Button'
import { RequiredMark } from '../../ui/Form'
import { Notice } from '../../ui/Notice'
import { formatInspectionStandard } from '../../ui/inspectionStandard'
import type { FieldTaskDetail } from '../api'
import type { CaptureTarget } from '../evidence/CoverageList'
import { PhotoThumb } from '../evidence/PhotoThumb'
import { photoImageUrl } from '../evidence/evidenceApi'
import type { CaptureSource, Coverage, FieldPhoto } from '../evidence/types'
import { photoCountText } from '../fieldTime'
import type { fieldAttributesFor } from './fieldErrorText'
import { resultCopy, resultLabel } from './resultCopy'
import { sameDraft } from './resultDraft'
import type { Draft, PhotoNotice, Point, ResultScreen } from './resultTypes'

/**
 * 逐項作答畫面：標題與查核標準、實測值、判定（符合／不符合／不適用）、
 * 不符合時的嚴重度與註解、檢查項目照片，以及底部的返回與儲存。
 * 草稿與錯誤狀態都由上層持有，這裡只負責呈現與回報操作。
 */
export function AnswerScreen({
  task,
  taskId,
  current,
  points,
  selected,
  draft,
  savedDraft,
  saving,
  answerFromCheck,
  completed,
  projectReadonly,
  photoFlowActive,
  photos,
  currentCoverage,
  currentPhotoCount,
  currentPhotoMinimum,
  photoNotice,
  photoOrigin,
  photoNoticeText,
  screenHeadingRef,
  photoHostRef,
  onPhotoHostChange,
  onCapture,
  fieldAttributes,
  fieldError,
  updateDraft,
  saveAnswer,
  setScreen,
  setError,
}: {
  task: FieldTaskDetail
  taskId: string | undefined
  current: Point
  points: Point[]
  selected: number
  draft: Draft
  savedDraft: Draft
  saving: boolean
  answerFromCheck: boolean
  completed: boolean
  projectReadonly: boolean
  photoFlowActive: boolean
  photos: FieldPhoto[]
  currentCoverage: Coverage['items'][number]['points'][number] | undefined
  currentPhotoCount: number
  currentPhotoMinimum: number
  photoNotice: PhotoNotice | null | undefined
  photoOrigin: CaptureTarget | undefined
  photoNoticeText: string
  screenHeadingRef: RefObject<HTMLHeadingElement | null>
  photoHostRef: (host: HTMLElement | null) => void
  onPhotoHostChange?: (host: HTMLElement | null) => void
  onCapture?: (target: CaptureTarget, source: CaptureSource) => void
  fieldAttributes: (path: string) => ReturnType<typeof fieldAttributesFor>
  fieldError: (key: string) => string
  updateDraft: (update: (value: Draft) => Draft) => void
  saveAnswer: () => Promise<void>
  setScreen: (screen: ResultScreen) => void
  setError: (message: string) => void
}) {
  return (
    <>
      <div className="field-result-heading">
        <div>
          <p>
            檢查項目 {current.sequence}／{points.length}
          </p>
          <h2 ref={screenHeadingRef} tabIndex={-1}>
            {current.title}
          </h2>
          <p>{current.itemTitle}</p>
        </div>
      </div>
      {current.standard && (
        <section className="field-result-standard" aria-label="查核標準">
          <h3>查核標準</h3>
          <p>{formatInspectionStandard(current.standard)}</p>
        </section>
      )}
      {current.instruction && <p>{current.instruction}</p>}
      {current.fields.length > 0 && (
        <fieldset
          className="field-result-fieldset"
          data-error-path="/measurements"
          tabIndex={-1}
        >
          <legend>實測值</legend>
          {current.fields.map((field, index) => {
            const path = `/measurements/${index}/value`
            return (
              <label className="field-result-input" key={field.id}>
                <span className="field-result-input-caption">
                  {field.name}
                  {field.unit ? `（${field.unit}）` : ''}
                  {draft.outcome === 'NA' ? (
                    <span>（選填）</span>
                  ) : (
                    <RequiredMark announce />
                  )}
                </span>
                <input
                  {...fieldAttributes(path)}
                  value={draft.measurements[field.id] ?? ''}
                  onChange={(event) =>
                    updateDraft((value) => ({
                      ...value,
                      measurements: {
                        ...value.measurements,
                        [field.id]: event.target.value,
                      },
                    }))
                  }
                />
                {field.field_type === 'number' && field.unit && (
                  <small>請換算成此單位：{field.unit}</small>
                )}
                {fieldError(path) && (
                  <small id={`${path}-error`}>{fieldError(path)}</small>
                )}
              </label>
            )
          })}
        </fieldset>
      )}
      <fieldset className="field-result-fieldset">
        <legend>
          <span>
            查核結果 <RequiredMark announce />
          </span>
        </legend>
        <div className="field-result-options">
          {(['PASS', 'FAIL', 'NA'] as const).map((outcome) => (
            <Button
              key={outcome}
              type="button"
              aria-pressed={draft.outcome === outcome}
              {...fieldAttributes('/outcome')}
              onClick={() => updateDraft((value) => ({ ...value, outcome }))}
            >
              {resultLabel(outcome)}
            </Button>
          ))}
        </div>
        {fieldError('/outcome') && (
          <small id="/outcome-error">{fieldError('/outcome')}</small>
        )}
      </fieldset>
      {draft.outcome === 'FAIL' && (
        <>
          <fieldset className="field-result-fieldset">
            <legend>
              <span>
                嚴重度 <RequiredMark announce />
              </span>
            </legend>
            <div className="field-result-options">
              {(
                [
                  ['MINOR', '輕微'],
                  ['MODERATE', '一般'],
                  ['SEVERE', '嚴重'],
                ] as const
              ).map(([severity, text]) => (
                <Button
                  key={severity}
                  type="button"
                  aria-pressed={draft.severity === severity}
                  {...fieldAttributes('/severity')}
                  onClick={() =>
                    updateDraft((value) => ({ ...value, severity }))
                  }
                >
                  {text}
                </Button>
              ))}
            </div>
            {fieldError('/severity') && (
              <small id="/severity-error">{fieldError('/severity')}</small>
            )}
          </fieldset>
          <label className="field-result-input">
            <span>
              註解 <RequiredMark announce />
            </span>
            <textarea
              {...fieldAttributes('/comment')}
              value={draft.comment}
              onChange={(event) =>
                updateDraft((value) => ({
                  ...value,
                  comment: event.target.value,
                }))
              }
            />
            {fieldError('/comment') && (
              <small id="/comment-error">{fieldError('/comment')}</small>
            )}
          </label>
        </>
      )}
      {draft.outcome === 'NA' && (
        <fieldset className="field-result-fieldset">
          <legend>
            不適用類型 <RequiredMark announce />
          </legend>
          <div className="field-result-options">
            {(
              [
                ['NONE', '無此項目'],
                ['CANNOT_MEASURE', '應查但無法量測'],
              ] as const
            ).map(([naKind, label]) => (
              <Button
                key={naKind}
                type="button"
                aria-pressed={draft.naKind === naKind}
                {...fieldAttributes('/na_kind')}
                onClick={() => updateDraft((value) => ({ ...value, naKind }))}
              >
                {label}
              </Button>
            ))}
          </div>
          {fieldError('/na_kind') && (
            <small id="/na_kind-error">{fieldError('/na_kind')}</small>
          )}
        </fieldset>
      )}
      {draft.outcome === 'NA' && draft.naKind === 'CANNOT_MEASURE' && (
        <label className="field-result-input">
          <span>
            不適用原因 <RequiredMark announce />
          </span>
          <textarea
            {...fieldAttributes('/na_reason')}
            value={draft.naReason}
            onChange={(event) =>
              updateDraft((value) => ({
                ...value,
                naReason: event.target.value,
              }))
            }
          />
          {fieldError('/na_reason') && (
            <small id="/na_reason-error">{fieldError('/na_reason')}</small>
          )}
        </label>
      )}
      <section
        className="field-result-photos"
        aria-label="檢查項目照片"
        ref={photoHostRef}
        tabIndex={-1}
      >
        <h3>檢查項目照片</h3>
        <p>
          {draft.outcome === 'NA'
            ? `已拍 ${currentPhotoCount} 張（選填）`
            : photoCountText(
                currentPhotoCount,
                currentPhotoMinimum,
                currentCoverage?.missing_count,
              )}
        </p>
        {photoNotice &&
          photoOrigin &&
          !photoOrigin.overview &&
          photoOrigin.itemId === current.itemId &&
          photoOrigin.pointIds.includes(current.pointId) && (
            <Notice preserveInputFocus>
              <p>{photoNoticeText}</p>
            </Notice>
          )}
        {!onPhotoHostChange && (
          <div className="field-result-photo-thumbs">
            {photos
              .filter(
                (photo) =>
                  !photo.is_overview &&
                  photo.item_id === current.itemId &&
                  photo.point_ids.includes(current.pointId),
              )
              .map((photo) => (
                <PhotoThumb
                  key={photo.id}
                  alt={`檢查項目 ${current.sequence} 照片標示預覽`}
                  height={photo.height}
                  labels={photo.labels}
                  layer={photo.layer}
                  render={photo.layer_render}
                  src={photoImageUrl(taskId ?? '', photo.id, photo, 640)}
                  timezone={photo.label_timezone}
                  width={photo.width}
                />
              ))}
          </div>
        )}
        {photos.some(
          (photo) =>
            !photo.is_overview &&
            photo.item_id === current.itemId &&
            photo.point_ids.includes(current.pointId),
        ) && <small>縮圖的工程標示僅供預覽，現場版照片本身不含標示。</small>}
        {!projectReadonly && !completed && task.status === 'IN_PROGRESS' && (
          <div
            className={[
              'field-result-photo-actions',
              'evidence-capture-pair',
            ].join(' ')}
          >
            <Button
              variant="secondary"
              disabled={!onCapture}
              onClick={() =>
                onCapture?.(
                  {
                    itemId: current.itemId,
                    pointIds: [current.pointId],
                    overview: false,
                  },
                  'camera',
                )
              }
            >
              拍照
            </Button>
            <Button
              variant="secondary"
              disabled={!onCapture}
              onClick={() =>
                onCapture?.(
                  {
                    itemId: current.itemId,
                    pointIds: [current.pointId],
                    overview: false,
                  },
                  'library',
                )
              }
            >
              從相簿選擇
            </Button>
          </div>
        )}
      </section>
      <BottomBar
        aria-label="作答操作"
        className="field-result-actions"
        hidden={photoFlowActive}
        desktopSticky
      >
        <Button
          aria-label="返回檢查項目清單"
          variant="secondary"
          onClick={() => {
            if (sameDraft(draft, savedDraft)) setScreen('list')
            else setError(resultCopy.unsavedError)
          }}
        >
          返回檢查項目清單
        </Button>
        <Button
          variant="primary"
          disabled={saving}
          onClick={() => void saveAnswer()}
        >
          {answerFromCheck
            ? '儲存並回完成前檢查'
            : selected + 1 < points.length
              ? '儲存並到下一項'
              : '儲存並檢查完成'}
        </Button>
      </BottomBar>
    </>
  )
}
