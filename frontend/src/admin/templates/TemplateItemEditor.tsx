import { Fragment, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'

import { TemplatePointPaste } from './TemplatePointPaste'
import { BottomBar } from '../../components/BottomBar'
import { FormField } from '../../components/forms/FormPatterns'
import { keepTogether } from '../../components/NoBreak'

import { RequiredMark } from '../../ui/Form'
import { blockImeEnter } from '../../ui/submitGuard'
import { formatInspectionStandard } from '../../ui/inspectionStandard'
import { MeasurementFieldEditor } from './MeasurementFieldEditor'
import { NumericStandardEditor } from './NumericStandardEditor'
import type { InspectionPoint, MeasurementField, TemplateItem } from './api'

type Selection = { type: 'category' | 'system' | 'item'; id: string }
type Mode = 'create-item' | 'edit-item'
type FocusRequest = { id: number; key: string }

// 點位錯誤 key 的身分：專案項目編輯（stable）要用不隨增刪檢查項目而位移的
// 識別，否則刪除前一檢查項目後，伺服器欄位錯誤會被對到別的檢查項目；範本維持索引。
function errorIdentity(
  point: InspectionPoint,
  index: number,
  stable: boolean,
): string {
  return String(stable ? (point.clientKey ?? point.id ?? index) : index)
}

type Props = {
  itemDraft: TemplateItem | null
  errors: Record<string, string>
  focusRequest: FocusRequest | null
  requestError: string
  dirty: boolean
  setGuard: (selection: Selection | null) => void
  selected: Selection | null
  systemId: string
  selectedCategory?: { name: string }
  selectedSystem?: { name: string }
  mode: Mode
  resetMode: () => void
  saveItem: (event: FormEvent<HTMLFormElement>) => Promise<number[] | null>
  readOnly: boolean
  updateDraft: (changes: Partial<TemplateItem>) => void
  /** 貼上後完整寫回檢查項目，必填以免頁面漏接而遺失整批內容。 */
  replacePoints: (points: InspectionPoint[]) => void
  updatePoint: (index: number, changes: Partial<InspectionPoint>) => void
  updateField: (
    pointIndex: number,
    fieldIndex: number,
    changes: Partial<MeasurementField>,
  ) => void
  addPoint: () => void
  removePoint: (index: number) => void
  updateNumeric: (
    index: number,
    changes: Partial<NonNullable<InspectionPoint['numeric_standard']>>,
  ) => void
  photoDraft: Record<string, string>
  setPhotoDraft: (
    updater: (current: Record<string, string>) => Record<string, string>,
  ) => void
  clearPointServerErrors: (index: number) => void
  confirmField: string
  setConfirmField: (value: string) => void
  /** 依 IP-R13 鎖定檢查項目與欄位的增減；專案項目選「不要」重查時才為 true。 */
  structureLocked?: boolean
  /** 結構鎖定時顯示在檢查項目區的說明，讓使用者知道還能改什麼。 */
  structureLockReason?: string
  /** 覆寫標題上方的麵包屑；專案項目頁不屬於範本庫，需自訂。 */
  contextLabel?: string
  /** 覆寫標題文字；專案內直接新增時沒有「系統」可寫進預設標題。 */
  heading?: string
  /** 頁面已有自己的 h2 時不再重複標題（專案項目修改頁只留一個 h2）。 */
  hideHeading?: boolean
  /** 儲存鈕文字；專案項目頁是「儲存變更」而非「儲存檢查表」。 */
  saveLabel?: string
  /** 呼叫端展開確認時只停用儲存，不把整份草稿改成唯讀。 */
  saveDisabled?: boolean
  /** 未知結果或寫入中停用欄位，但保留整份表單與操作列。 */
  interactionDisabled?: boolean
  /** 範本庫以既有表單操作列呈現；其他呼叫端維持原 inline 版型。 */
  actionsLayout?: 'inline' | 'bottom-bar'
  /** 同一筆交易送出中，保留操作並呈現忙碌狀態。 */
  saveBusy?: boolean
  /** 由已遷移頁選用原生必填語意；錯誤仍由既有驗證處理。 */
  nameRequired?: boolean
  /** 搭配 `cancelHref` 的返回連結文字；專案項目頁用來離開編輯頁。 */
  cancelLabel?: string
  /** 有值時取消改成導覽連結，離開前由外層的未儲存攔截處理。 */
  cancelHref?: string
  /** AC42：由呼叫端保留離開編輯頁時的目的地等脈絡，預設不傳。 */
  cancelState?: unknown
  /** 以 clientKey／id 而非索引組錯誤 key，避免刪除檢查項目後錯誤錯位。 */
  stablePointErrorKeys?: boolean
  /**
   * TPL-R18／TPL-R22：以 422 事件的遞增 id 與錯誤 key 快照展開所有
   * 錯誤檢查項目；輸入期間即時驗證不得改變卡片展開狀態。
   */
  expandPointsWithErrors?: { id: number; keys: string[] }
  /** TPL-AC36：由建議頁選擇初始展開檢查項目；null 表示全部收合。 */
  initialOpenPoint?: number | null
  /** T19 才傳入重排操作；正式範本與結構鎖定流程不受影響。 */
  movePoint?: (from: number, to: number) => void
  moveField?: (point: number, from: number, to: number) => void
}

/**
 * 呈現檢查項目、實測欄位、標準與預覽，並依 TPL-R16、TPL-R18 顯示欄位錯誤、
 * 聚焦第一個錯誤；驗證由各頁面提供。專案項目頁重用此元件，頁面專屬
 * 導覽與錯誤身分由 props 傳入。
 */
export function TemplateItemEditor({
  itemDraft,
  errors,
  focusRequest,
  requestError,
  dirty,
  setGuard,
  selected,
  systemId,
  selectedCategory,
  selectedSystem,
  mode,
  resetMode,
  saveItem,
  readOnly,
  updateDraft,
  replacePoints,
  updatePoint,
  updateField,
  addPoint,
  removePoint,
  updateNumeric,
  photoDraft,
  setPhotoDraft,
  clearPointServerErrors,
  confirmField,
  setConfirmField,
  structureLocked = false,
  structureLockReason,
  contextLabel,
  heading,
  hideHeading = false,
  saveLabel = '儲存檢查表',
  saveDisabled = false,
  interactionDisabled = false,
  actionsLayout = 'inline',
  saveBusy = false,
  nameRequired = false,
  cancelLabel = '取消',
  cancelHref,
  cancelState,
  stablePointErrorKeys = false,
  initialOpenPoint = 0,
  expandPointsWithErrors,
  movePoint,
  moveField,
}: Props) {
  const [openPoint, setOpenPoint] = useState<number | null>(initialOpenPoint)
  const [errorOpen, setErrorOpen] = useState<Set<number>>(new Set())
  const completedFocusRequest = useRef(0)
  const scheduledFocusRequest = useRef(0)
  const inputError = (key: string) => errors[key]
  const errorPoints = new Set(
    Object.keys(errors)
      .filter((key) => key.startsWith('point:'))
      .map((key) => key.split(':')[1]),
  )
  const pointErrorIdentity = (point: InspectionPoint, index: number) =>
    errorIdentity(point, index, stablePointErrorKeys)
  const pointKey = (point: InspectionPoint, index: number) =>
    `point:${pointErrorIdentity(point, index)}`
  const updatePointAndPreserveErrors = (
    index: number,
    changes: Partial<InspectionPoint>,
  ) => {
    updatePoint(index, changes)
  }
  const updateFieldAndPreserveErrors = (
    pointIndex: number,
    fieldIndex: number,
    changes: Partial<MeasurementField>,
  ) => {
    updateField(pointIndex, fieldIndex, changes)
  }
  const updateNumericAndPreserveErrors = (
    index: number,
    changes: Partial<NonNullable<InspectionPoint['numeric_standard']>>,
  ) => {
    updateNumeric(index, changes)
  }
  const updatePhotoDraftAndPreserveErrors = (
    pointIndex: number,
    updater: (current: Record<string, string>) => Record<string, string>,
  ) => {
    setPhotoDraft(updater)
    clearPointServerErrors(pointIndex)
  }
  const focusPointTitle = (index: number) => {
    window.setTimeout(() => {
      document.getElementById(`point-${index}-title`)?.focus()
    }, 0)
  }
  const fieldForError = (key: string): HTMLElement | null => {
    // 範圍錯誤沒有單一輸入框；聚焦下限欄能讓使用者直接修正區間。
    const fieldKey = key.endsWith(':range')
      ? key.slice(0, -':range'.length) + ':lower'
      : key
    return document.querySelector<HTMLElement>(
      `[data-error-key="${fieldKey}"]`,
    )
  }
  const draftPoints = itemDraft?.inspection_points
  useEffect(() => {
    if (!focusRequest || focusRequest.id <= completedFocusRequest.current) {
      return
    }
    const field = fieldForError(focusRequest.key)
    if (!field) {
      completedFocusRequest.current = focusRequest.id
      return
    }
    const card = field.closest('details')
    if (card && !card.open) {
      const pointIndex = draftPoints?.findIndex(
        (point, index) =>
          `point:${errorIdentity(point, index, stablePointErrorKeys)}` ===
          focusRequest.key.split(':').slice(0, 2).join(':'),
      )
      if (
        pointIndex !== undefined &&
        pointIndex >= 0 &&
        scheduledFocusRequest.current !== focusRequest.id
      ) {
        const index = pointIndex
        scheduledFocusRequest.current = focusRequest.id
        window.setTimeout(() => {
          setErrorOpen((current) => new Set([...current, index]))
        }, 0)
        return
      }
      if (pointIndex !== undefined) return
    }
    field.scrollIntoView?.({ block: 'center' })
    field.focus()
    completedFocusRequest.current = focusRequest.id
  }, [draftPoints, errorOpen, focusRequest, stablePointErrorKeys])
  // 422 事件快照只在新儲存失敗時展開；輸入時即時驗證不改變手風琴狀態。
  const [seenExpansionRequestId, setSeenExpansionRequestId] = useState<
    number | null
  >(null)
  if (
    expandPointsWithErrors &&
    seenExpansionRequestId !== expandPointsWithErrors.id
  ) {
    setSeenExpansionRequestId(expandPointsWithErrors.id)
    const withErrors = (draftPoints ?? []).flatMap((point, index) => {
      const prefix = `point:${errorIdentity(point, index, stablePointErrorKeys)}:`
      return expandPointsWithErrors.keys.some((key) => key.startsWith(prefix))
        ? [index]
        : []
    })
    if (withErrors.length > 0) {
      setErrorOpen((current) => new Set([...current, ...withErrors]))
    }
  }
  if (!itemDraft) return null
  const onlyPoint = itemDraft.inspection_points[0]
  const replaceEmpty =
    itemDraft.inspection_points.length === 1 &&
    !onlyPoint.id &&
    !onlyPoint.title.trim() &&
    !onlyPoint.instruction.trim() &&
    !onlyPoint.text_standard &&
    !onlyPoint.numeric_standard &&
    !onlyPoint.measurement_fields.length &&
    (photoDraft['0'] ?? '1') === '1'
  const pasteOffset = replaceEmpty ? 0 : itemDraft.inspection_points.length
  const alert =
    Object.keys(errors).length > 0
      ? `尚有 ${Object.keys(errors).length} 處要修正`
      : ''
  const requestErrorNode = requestError ? (
    <p className="field-error" role="alert" tabIndex={-1}>
      {requestError}
    </p>
  ) : null
  const actionControls = (
    <>
      {cancelHref ? (
        <Link
          aria-label={cancelLabel}
          aria-disabled={saveBusy || undefined}
          tabIndex={saveBusy ? -1 : undefined}
          onClick={(event) => {
            if (saveBusy) event.preventDefault()
          }}
          className="btn"
          state={cancelState}
          to={cancelHref}
        >
          {cancelLabel}
        </Link>
      ) : (
        <button
          disabled={saveBusy}
          onClick={() => {
            if (dirty) {
              setGuard(selected ?? { type: 'system', id: systemId })
            } else resetMode()
          }}
          type="button"
        >
          取消
        </button>
      )}
      <button
        className="btn-primary"
        aria-label={saveLabel}
        aria-busy={saveBusy}
        disabled={readOnly || saveDisabled || saveBusy}
        type="submit"
      >
        {saveBusy ? '正在儲存檢查表…' : saveLabel}
      </button>
    </>
  )
  return (
    <form
      aria-label="檢查表編輯器"
      className="tpl-editor"
      noValidate={nameRequired}
      onKeyDown={(event) => {
        if (blockImeEnter(event)) return
        if (event.key !== 'Escape') return
        if (actionsLayout === 'bottom-bar' && saveBusy) return
        if (dirty) {
          setGuard(selected ?? { type: 'system', id: systemId })
        } else {
          resetMode()
        }
      }}
      onSubmit={(event) => {
        if (saveDisabled || saveBusy) {
          event.preventDefault()
          return
        }
        void saveItem(event).then((invalidPoints) => {
          if (invalidPoints !== null) {
            setErrorOpen(new Set(invalidPoints))
          }
        })
      }}
    >
      <div className="tpl-editor-heading">
        <div>
          <p
            className={
              actionsLayout === 'bottom-bar'
                ? undefined
                : 'tpl-crumb muted-text'
            }
          >
            {contextLabel ??
              `範本庫 / ${selectedCategory?.name} / ${selectedSystem?.name}`}
          </p>
          {!hideHeading && (
            <h2>
              {heading ??
                (mode === 'create-item'
                  ? `在「${selectedSystem?.name}」新增檢查表`
                  : `編輯「${itemDraft.title || '未命名檢查表'}」`)}
            </h2>
          )}
        </div>
        {actionsLayout !== 'bottom-bar' &&
          (cancelHref ? (
            <Link
              aria-label={cancelLabel}
              aria-disabled={saveBusy || undefined}
              tabIndex={saveBusy ? -1 : undefined}
              onClick={(event) => {
                if (saveBusy) event.preventDefault()
              }}
              className="btn"
              state={cancelState}
              to={cancelHref}
            >
              {cancelLabel}
            </Link>
          ) : (
            <button
              aria-label="取消編輯"
              onClick={() => {
                if (dirty) {
                  setGuard(selected ?? { type: 'system', id: systemId })
                } else resetMode()
              }}
              type="button"
            >
              取消
            </button>
          ))}
      </div>
      {alert && (
        <div className="tpl-error-summary" role="alert">
          <p>{alert}</p>
          <ul>
            {Object.entries(errors).map(([key, message]) => (
              <li key={key}>
                <button
                  onClick={() => {
                    window.setTimeout(() => {
                      const field = fieldForError(key)
                      const card = field?.closest('details')
                      if (card) card.open = true
                      field?.scrollIntoView?.({ block: 'center' })
                      field?.focus()
                    }, 0)
                  }}
                  type="button"
                >
                  {message}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {readOnly && (
        <p className="tpl-hint muted-text">
          以下內容是尚未儲存的草稿，僅供唯讀查看。
        </p>
      )}
      <fieldset
        className="tpl-editor-body"
        disabled={
          readOnly ||
          (actionsLayout === 'bottom-bar' && (interactionDisabled || saveBusy))
        }
      >
        <>
          <section className="tpl-card" aria-labelledby="tpl-basic-title">
            <h3 id="tpl-basic-title">基本資料</h3>
            <label htmlFor="item-title">
              檢查表名稱 <RequiredMark />
            </label>
            <input
              aria-invalid={Boolean(inputError('title'))}
              aria-required="true"
              required={nameRequired}
              data-error-key="title"
              id="item-title"
              onChange={(event) => updateDraft({ title: event.target.value })}
              value={itemDraft.title}
            />
            {inputError('title') && (
              <p className="field-error">{inputError('title')}</p>
            )}
            <label htmlFor="item-instruction">項目說明</label>
            <textarea
              id="item-instruction"
              onChange={(event) =>
                updateDraft({ instruction: event.target.value })
              }
              value={itemDraft.instruction}
            />
          </section>
          <section className="tpl-card" aria-labelledby="tpl-points-title">
            <h3 id="tpl-points-title">檢查項目</h3>
            {structureLocked && structureLockReason && (
              <p className="tpl-hint muted-text" role="status">
                {structureLockReason}
              </p>
            )}
            <p
              className={
                actionsLayout === 'bottom-bar'
                  ? 'field-hint muted-text'
                  : 'tpl-hint muted-text'
              }
            >
              {actionsLayout === 'bottom-bar'
                ? '每張卡片一個步驟；實測欄位可不新增。'
                : '每張卡片是一個現場查核步驟。實測欄位可以留空。'}
            </p>
            {itemDraft.inspection_points.map((point, index) => {
              const pointErrorKey = pointKey(point, index)
              const pointTitleError = inputError(`${pointErrorKey}:title`)
              const pointInstructionError = inputError(
                `${pointErrorKey}:instruction`,
              )
              return (
                <details
                  className="tpl-point-card"
                  key={point.id ?? point.clientKey ?? index}
                  open={openPoint === index || errorOpen.has(index)}
                >
                  <summary
                    onClick={(event) => {
                      event.preventDefault()
                      const isOpen =
                        openPoint === index || errorOpen.has(index)
                      const opening = !isOpen
                      if (opening) {
                        setOpenPoint(index)
                        setErrorOpen(
                          (current) =>
                            new Set(
                              [...current].filter((pointIndex) =>
                                errorPoints.has(
                                  pointErrorIdentity(
                                    itemDraft.inspection_points[pointIndex],
                                    pointIndex,
                                  ),
                                ),
                              ),
                            ),
                        )
                      } else {
                        setErrorOpen((current) => {
                          const next = new Set(current)
                          next.delete(index)
                          return next
                        })
                        if (openPoint === index) setOpenPoint(null)
                      }
                      if (opening) focusPointTitle(index)
                    }}
                  >
                    <span>
                      檢查項目 {index + 1}：{point.title || '未命名檢查項目'}
                    </span>
                    <span
                      className={
                        actionsLayout === 'bottom-bar'
                          ? undefined
                          : 'tpl-point-summary muted-text'
                      }
                    >
                      {actionsLayout === 'bottom-bar'
                        ? pointHeaderSummary(
                            point,
                            photoDraft[String(index)] ?? '1',
                          )
                        : pointSummary(
                            point,
                            photoDraft[String(index)] ?? '1',
                          )}
                    </span>
                    {Array.from(Object.keys(errors)).filter((key) =>
                      key.startsWith(`${pointErrorKey}:`),
                    ).length > 0 && (
                      <span className="tpl-point-errors">
                        待修正{' '}
                        {
                          Object.keys(errors).filter((key) =>
                            key.startsWith(`${pointErrorKey}:`),
                          ).length
                        }
                      </span>
                    )}
                  </summary>
                  {movePoint && (
                    <div
                      className="suggestion-actions"
                      aria-label="檢查項目排序"
                    >
                      {([-1, 1] as const).map((direction) => (
                        <button
                          key={direction}
                          type="button"
                          disabled={
                            structureLocked ||
                            index + direction < 0 ||
                            index + direction >=
                              itemDraft.inspection_points.length
                          }
                          onClick={() => {
                            const to = index + direction
                            movePoint(index, to)
                            setOpenPoint(to)
                            setErrorOpen(new Set())
                            focusPointTitle(to)
                          }}
                        >
                          {direction < 0 ? '上移檢查項目' : '下移檢查項目'}
                        </button>
                      ))}
                    </div>
                  )}
                  {actionsLayout === 'bottom-bar' ? (
                    <div className="form-pattern-group-fields">
                      <FormField
                        error={pointTitleError}
                        id={`point-${index}-title`}
                        label="檢查項目標題"
                        required
                      >
                        {(control) => (
                          <input
                            {...control}
                            aria-invalid={Boolean(pointTitleError)}
                            data-error-key={`${pointErrorKey}:title`}
                            onChange={(event) =>
                              updatePointAndPreserveErrors(index, {
                                title: event.target.value,
                              })
                            }
                            value={point.title}
                          />
                        )}
                      </FormField>
                      <FormField
                        error={pointInstructionError}
                        id={`point-${index}-instruction`}
                        label="說明"
                      >
                        {(control) => (
                          <textarea
                            {...control}
                            aria-invalid={Boolean(pointInstructionError)}
                            data-error-key={`${pointKey(point, index)}:instruction`}
                            onChange={(event) =>
                              updatePointAndPreserveErrors(index, {
                                instruction: event.target.value,
                              })
                            }
                            value={point.instruction}
                          />
                        )}
                      </FormField>
                    </div>
                  ) : (
                    <>
                      <label htmlFor={`point-${index}-title`}>
                        檢查項目標題 <RequiredMark />
                      </label>
                      <input
                        aria-invalid={Boolean(pointTitleError)}
                        data-error-key={`${pointErrorKey}:title`}
                        id={`point-${index}-title`}
                        onChange={(event) =>
                          updatePointAndPreserveErrors(index, {
                            title: event.target.value,
                          })
                        }
                        value={point.title}
                      />
                      {pointTitleError && (
                        <p className="field-error">{pointTitleError}</p>
                      )}
                      <label htmlFor={`point-${index}-instruction`}>
                        說明
                      </label>
                      <textarea
                        aria-invalid={Boolean(pointInstructionError)}
                        data-error-key={`${pointKey(point, index)}:instruction`}
                        id={`point-${index}-instruction`}
                        onChange={(event) =>
                          updatePointAndPreserveErrors(index, {
                            instruction: event.target.value,
                          })
                        }
                        value={point.instruction}
                      />
                      {pointInstructionError && (
                        <p className="field-error">{pointInstructionError}</p>
                      )}
                    </>
                  )}
                  <div className="tpl-actions">
                    <button
                      disabled={structureLocked}
                      onClick={() => {
                        removePoint(index)
                        setErrorOpen((current) => {
                          const next = new Set<number>()
                          current.forEach((pointIndex) => {
                            if (pointIndex < index) next.add(pointIndex)
                            if (pointIndex > index) next.add(pointIndex - 1)
                          })
                          return next
                        })
                        setOpenPoint((current) => {
                          if (current === null) return null
                          if (current > index) return current - 1
                          if (current === index) return null
                          return current
                        })
                      }}
                      type="button"
                    >
                      移除此檢查項目
                    </button>
                  </div>
                  <MeasurementFieldEditor
                    confirmField={confirmField}
                    errors={errors}
                    point={point}
                    pointIndex={index}
                    errorPointKey={pointErrorKey}
                    setConfirmField={setConfirmField}
                    updateField={updateFieldAndPreserveErrors}
                    updatePoint={updatePointAndPreserveErrors}
                    structureLocked={structureLocked}
                    moveField={moveField}
                  />
                  <NumericStandardEditor
                    errors={errors}
                    point={point}
                    pointIndex={index}
                    errorPointKey={pointErrorKey}
                    updateNumeric={updateNumericAndPreserveErrors}
                    updatePoint={updatePointAndPreserveErrors}
                    structureLocked={structureLocked}
                  />
                  <section className="tpl-point-section" aria-label="照片需求">
                    <h4>照片需求</h4>
                    <label htmlFor={`photos-${index}`}>
                      至少照片數 <RequiredMark />
                    </label>
                    <input
                      aria-invalid={Boolean(
                        inputError(`${pointErrorKey}:photos`),
                      )}
                      data-error-key={`${pointKey(point, index)}:photos`}
                      disabled={structureLocked}
                      id={`photos-${index}`}
                      inputMode="numeric"
                      min="1"
                      onChange={(event) => {
                        updatePhotoDraftAndPreserveErrors(
                          index,
                          (current) => ({
                            ...current,
                            [String(index)]: event.target.value,
                          }),
                        )
                      }}
                      value={photoDraft[String(index)] ?? '1'}
                    />
                    {inputError(`${pointErrorKey}:photos`) && (
                      <p className="field-error">
                        {inputError(`${pointErrorKey}:photos`)}
                      </p>
                    )}
                  </section>
                </details>
              )
            })}
            {errors.points && (
              <p
                className="field-error"
                data-error-key="points"
                role="alert"
                tabIndex={-1}
              >
                {errors.points}
              </p>
            )}
            <TemplatePointPaste
              count={pasteOffset}
              disabled={readOnly || structureLocked || saveBusy}
              onAppend={(points) => {
                const offset = pasteOffset
                replacePoints([
                  ...(replaceEmpty ? [] : itemDraft.inspection_points),
                  ...points,
                ])
                setPhotoDraft((current) => ({
                  ...current,
                  ...Object.fromEntries(
                    points.map((point, index) => [
                      String(offset + index),
                      String(point.evidence_requirements[0]?.min_count ?? 1),
                    ]),
                  ),
                }))
                setOpenPoint(offset)
                focusPointTitle(offset)
              }}
            />
            <button
              disabled={structureLocked}
              onClick={() => {
                const index = itemDraft.inspection_points.length
                addPoint()
                setOpenPoint(index)
                setErrorOpen(
                  (current) =>
                    new Set(
                      [...current].filter((pointIndex) =>
                        Boolean(
                          itemDraft.inspection_points[pointIndex] &&
                          errorPoints.has(
                            pointErrorIdentity(
                              itemDraft.inspection_points[pointIndex],
                              pointIndex,
                            ),
                          ),
                        ),
                      ),
                    ),
                )
                focusPointTitle(index)
              }}
              type="button"
            >
              新增檢查項目
            </button>
          </section>
          <section className="tpl-card tpl-live-preview" aria-label="預覽">
            <h3>預覽：每個檢查項目的白話摘要</h3>
            <p>
              <strong className="tpl-preview-title">
                {itemDraft.title || '（尚未命名）'}
              </strong>
              共 {itemDraft.inspection_points.length} 個檢查項目
            </p>
            <ol>
              {itemDraft.inspection_points.map((point, index) => (
                <li key={point.id ?? point.clientKey ?? index}>
                  <strong className="tpl-preview-point">
                    {actionsLayout === 'bottom-bar'
                      ? `檢查項目 ${index + 1}：${point.title || '未命名檢查項目'}`
                      : `檢查項目 ${index + 1}`}
                  </strong>
                  {actionsLayout === 'bottom-bar' ? (
                    <span className="tpl-preview-summary">
                      {keepTogether(
                        pointHeaderSummary(
                          point,
                          photoDraft[String(index)] ?? '1',
                        ),
                      )}
                    </span>
                  ) : (
                    pointSummary(point, photoDraft[String(index)] ?? '1')
                  )}
                </li>
              ))}
            </ol>
          </section>
        </>
      </fieldset>
      {actionsLayout === 'bottom-bar' ? (
        <>
          {requestErrorNode}
          <BottomBar
            aria-label="表單操作"
            className="tpl-editor-library-actions"
            desktopSticky
          >
            {actionControls}
          </BottomBar>
        </>
      ) : (
        <div className="tpl-editor-footer">
          {requestErrorNode}
          {actionControls}
        </div>
      )}
    </form>
  )
}

function pointHeaderSummary(point: InspectionPoint, photos: string) {
  const fields = point.measurement_fields
    .map((field) => {
      const name = field.name.trim() || '？'
      return `${name}${field.unit?.trim() ? `（${field.unit}）` : ''}`
    })
    .join('、')
  const standard = formatInspectionStandard(point, {
    requireCompleteInterval: true,
  })
  const parts = [
    fields ? `量測 ${fields}` : '',
    standard,
    `照片 ${photos.trim() || '？'} 張`,
  ].filter(Boolean)
  return parts.map((part, index) => (
    <Fragment key={index}>
      {index > 0 ? '｜' : null}
      {keepTogether(part)}
    </Fragment>
  ))
}

function pointSummary(point: InspectionPoint, photos: string): string {
  const fields = point.measurement_fields
    .map((field) => {
      const name = field.name.trim() || '？'
      return `${name}${field.unit?.trim() ? `（${field.unit}）` : ''}`
    })
    .join('、')
  const standard = formatInspectionStandard(point, {
    requireCompleteInterval: true,
  })
  return [
    `${point.title.trim() || '？'}`,
    `量測 ${fields || '無實測欄位'}`,
    standard,
    `照片 ${photos.trim() || '？'} 張`,
  ].join('｜')
}
