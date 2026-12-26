import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { matchPath, useLocation, useNavigate } from 'react-router'

import { BottomBar } from '../../../components/BottomBar'
import { Button } from '../../../components/Button'
import { Card } from '../../../components/Card'
import { keepTogether } from '../../../components/NoBreak'
import { BackLink } from '../../../layout/BackLink'
import { SESSION_EXPIRED_EVENT } from '../../../http'
import { ROUTES, routePath } from '../../../routes'
import type { CompleteBody } from '../../../sheets'
import { ConfirmBox } from '../../../ui/ConfirmBox'
import { Notice } from '../../../ui/Notice'
import {
  UnsavedLeaveBox,
  useUnsavedNavigationGuard,
} from '../../../ui/navigation'
import { CompletedSheetResults } from './CompletedSheetResults'
import type { TaskListChange } from '../../StartAction'
import EvidenceSection from '../../evidence/EvidenceSection'
import type { CaptureTarget } from '../../evidence/CoverageList'
import { updatePhoto } from '../../evidence/evidenceApi'
import type { CaptureSource, FieldPhoto } from '../../evidence/types'
import { useUploadCounts } from '../../uploadQueue/UploadQueueProvider'
import { resultLabel, severityLabel } from '../resultCopy'
import { findFirstErrorField } from '../errorFocus'
import {
  answerFrom,
  completionBody,
  remaining,
  standardText,
  taiwanToday,
} from './answer'
import { SheetAnswerForm } from './SheetAnswerForm'
import { SheetPointList } from './SheetPointList'
import { SheetReview } from './SheetReview'
import { useSheetFlow, type SheetFlow } from './useSheetFlow'
import './sheet-flow.css'

type Capture = (target: CaptureTarget, source: CaptureSource) => void

/** T32：用查驗單契約提供項目清單、逐項填寫與完成前檢視。 */
export default function SheetResultsRoute({
  taskId,
  onListChange,
}: {
  taskId: string
  onListChange?: (change: TaskListChange) => void
}) {
  const flow = useSheetFlow(taskId)
  if (!flow.sheet)
    return (
      <section className="sheet-flow">
        <BackLink to={ROUTES.fieldTasks.path}>返回我的查驗單</BackLink>
        {flow.error ? (
          <Notice variant="error">
            {flow.error}
            <Button
              disabled={flow.saving}
              onClick={() =>
                void flow.run(async () => {
                  await flow.reload()
                })
              }
            >
              重新載入
            </Button>
          </Notice>
        ) : (
          <p role="status">正在載入查驗單…</p>
        )}
      </section>
    )
  // 完成後只掛載既有更正流程，避免同時註冊兩個導覽阻擋器。
  // 背景狀態更新不能卸載尚有新輸入的表單；原頁會停用寫入。
  if (flow.sheet.status === 'COMPLETED' && !flow.hasEdits())
    return <CompletedSheetResults sheet={flow.sheet} />
  return (
    <SheetWork
      taskId={taskId}
      flow={{ ...flow, sheet: flow.sheet }}
      onListChange={onListChange}
    />
  )
}

/** 同一張單換項目不卸載；不同單由外層 key 隔離輸入與過期回應。 */
function SheetWork({
  taskId,
  flow,
  onListChange,
}: {
  taskId: string
  flow: SheetFlow & { sheet: NonNullable<SheetFlow['sheet']> }
  onListChange?: (change: TaskListChange) => void
}) {
  const {
    sheet,
    groups,
    edits,
    saving,
    error,
    notice,
    errors,
    conflict,
    reload,
    check,
    precheck,
    comparison,
    reloadAfterPhoto,
  } = flow
  const location = useLocation()
  const navigate = useNavigate()
  const fill = matchPath(ROUTES.fieldSheetFill.path, location.pathname)
  const review = Boolean(
    matchPath(ROUTES.fieldSheetReview.path, location.pathname),
  )
  const [listOpen, setListOpen] = useState(false)
  const list = listOpen || (!fill && !review)
  const pointId = listOpen ? undefined : fill?.params.pointId
  const point = sheet?.points.find((p) => p.point_id === pointId)
  const value = point
    ? (edits[point.point_id]?.value ?? answerFrom(point))
    : null
  const groupId = groups.find((g) =>
    g.points.some((p) => p.point_id === pointId),
  )?.item_id
  const overviewGroupId =
    list && sheet.points.length > 0 ? groups[0]?.item_id : undefined
  const [photos, setPhotos] = useState<FieldPhoto[]>([])
  const [photoHost, setPhotoHost] = useState<HTMLElement | null>(null)
  const [photoFlow, setPhotoFlow] = useState(false)
  const [photoDirty, setPhotoDirty] = useState<'upload' | 'edit' | null>(null)
  const [capture, setCapture] = useState<Capture | null>(null)
  const [photoRefresh, setPhotoRefresh] = useState(0)
  const [undoPhoto, setUndoPhoto] = useState<{
    photoId: string
    pointId: string
  } | null>(null)
  const [completionBaseline] = useState<CompleteBody>(() => ({
    inspection_date: taiwanToday(),
    proxy_entry: new URLSearchParams(location.search).get('proxy') === '1',
  }))
  const [completion, setCompletion] =
    useState<CompleteBody>(completionBaseline)
  const completionDirty =
    JSON.stringify(completion) !== JSON.stringify(completionBaseline)

  const [sessionPaused, setSessionPaused] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const errorBox = useRef<HTMLDivElement>(null)
  const focusPath = useRef<string | undefined>(undefined)
  const skipErrorFocus = useRef(false)
  const counts = useUploadCounts(taskId)
  const pending = counts.pending + counts.uploading + counts.failed
  const readyCapture = useCallback((next: Capture | null) => {
    setCapture(() => next)
  }, [])
  const photoScope = useMemo(
    () =>
      groupId && pointId
        ? { itemId: groupId, pointId }
        : overviewGroupId
          ? { itemId: overviewGroupId, pointId: null }
          : null,
    [groupId, pointId, overviewGroupId],
  )
  const guard = useUnsavedNavigationGuard(
    flow.dirty || saving || photoDirty !== null || completionDirty,
    photoDirty
      ? '照片仍在編輯，離開後尚未上傳的內容會消失。確定離開？'
      : undefined,
  )
  const back = `${ROUTES.fieldTasks.path}${location.search}`

  useEffect(() => {
    const expired = () => setSessionPaused(true)
    window.addEventListener(SESSION_EXPIRED_EVENT, expired)
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, expired)
  }, [])
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    heading.current?.scrollIntoView?.({ block: 'start' })
    const path = focusPath.current
    if (path) {
      const field = findFirstErrorField([path])
      field?.focus({ preventScroll: true })
      field?.scrollIntoView?.({ block: 'center' })
      focusPath.current = undefined
    }
  }, [pointId, review])
  useEffect(() => {
    if (skipErrorFocus.current) {
      skipErrorFocus.current = false
      return
    }
    if (!error) return
    const target = findFirstErrorField(Object.keys(errors)) ?? errorBox.current
    target?.focus({ preventScroll: true })
    target?.scrollIntoView?.({ block: 'center' })
  }, [error, errors])
  useEffect(() => {
    if (!review) return
    let active = true
    void precheck()
      .then((result) => {
        if (active && !result.ready) setConfirming(false)
      })
      .catch(() => {
        /* 明確的重讀按鈕保留為重試入口。 */
      })
    return () => {
      active = false
    }
  }, [precheck, review, taskId])

  function goPoint(nextId: string, path?: string) {
    setListOpen(false)
    setUndoPhoto(null)
    focusPath.current = path
    navigate(
      routePath(ROUTES.fieldSheetFill, { id: taskId, pointId: nextId }) +
        location.search,
    )
  }
  function safelyGoPoint(nextId: string, path?: string) {
    void flow.run(async () => {
      if (await flow.persistAll())
        guard.allowNavigation(() => goPoint(nextId, path))
    })
  }
  function openPointList() {
    void flow.run(async () => {
      if (await flow.persistAll()) setListOpen(true)
    })
  }
  async function refreshPhotos() {
    setPhotoRefresh((n) => n + 1)
    await reload()
  }
  const uploaded = useCallback(() => {
    setSessionPaused(false)
    reloadAfterPhoto()
  }, [reloadAfterPhoto])

  const editable =
    sheet.status === 'IN_PROGRESS' &&
    sheet.project_lifecycle_state === 'ACTIVE' &&
    sheet.allowed_actions.includes('fill') &&
    sheet.points.length > 0
  const left = remaining(sheet)
  const lastPhoto = photos.find(
    (photo) =>
      photo.id === sheet.last_photo?.id &&
      !photo.is_overview &&
      photo.item_id === groupId &&
      photo.point_ids.length > 0,
  )

  function saveLeave() {
    void flow.run(async () => {
      if (!(await flow.persistAll())) return
      const latest = await reload()
      if (!latest || flow.hasEdits()) {
        flow.setNotice('你後來的新輸入仍保留，請再儲存一次。')
        return
      }
      const leave = () =>
        navigate(back, {
          state: {
            restoreTaskList: true,
            sheetSaved: {
              id: latest.id,
              name: latest.name,
              remaining: remaining(latest),
            },
          },
        })
      if (completionDirty) leave()
      else guard.allowNavigation(leave)
    })
  }
  function finishPath() {
    void flow.run(async () => {
      if (!(await flow.persistAll())) return
      const latest = await reload()
      if (!latest || flow.hasEdits()) {
        flow.setNotice('你後來的新輸入仍保留，請再儲存一次。')
        return
      }
      const checked = await flow.precheck()
      if (flow.hasEdits()) {
        flow.setNotice('你後來的新輸入仍保留，請再儲存一次。')
        return
      }
      if (remaining(latest) > 0 || !checked.ready) {
        const first =
          latest.points.find((point) =>
            checked.problems.some(
              (problem) => problem.point_id === point.point_id,
            ),
          )?.point_id ??
          latest.points.find(
            (p) =>
              p.draft ||
              p.needs_refill ||
              !p.result ||
              (p.result.outcome !== 'NA' &&
                p.photo_count < Math.max(1, p.min_photos)),
          )?.point_id
        flow.setNotice(`還有 ${remaining(latest)} 項要補，已帶你到第一項`)
        if (first) guard.allowNavigation(() => goPoint(first))
      } else
        guard.allowNavigation(() =>
          navigate(
            routePath(ROUTES.fieldSheetReview, { id: taskId }) +
              location.search,
          ),
        )
    })
  }
  function requestFinish() {
    const invalid: Record<string, string> = {}
    if (
      !completion.inspection_date ||
      completion.inspection_date > taiwanToday()
    )
      invalid['/inspection_date'] = 'field.invalid'
    if (completion.proxy_entry) {
      if (
        !completion.actual_inspector_identity_type ||
        (completion.actual_inspector_identity_type === 'PROJECT_MEMBER' &&
          !completion.actual_inspector_project_member_id)
      )
        invalid['/actual_inspector_project_member_id'] = 'field.required'
      if (completion.actual_inspector_identity_type === 'EXTERNAL') {
        const name = completion.actual_inspector?.trim() ?? ''
        if (!name) invalid['/actual_inspector'] = 'field.required'
        else if (Array.from(name).length > 100)
          invalid['/actual_inspector'] = 'field.too_long'
      }
    }
    flow.setErrors(invalid)
    if (Object.keys(invalid).length) flow.setError('請檢查標示的欄位。')
    else setConfirming(true)
  }
  function finish() {
    void flow.run(async () => {
      if (pending > 0) {
        flow.setError(`還有 ${pending} 張照片未上傳，請傳完後再完成。`)
        setConfirming(false)
        return
      }
      if (flow.hasEdits()) {
        flow.setError('還有新輸入尚未保存，請回到該項儲存後再完成。')
        setConfirming(false)
        return
      }
      const latest = await flow.precheck()
      if (!latest.ready) {
        setConfirming(false)
        return
      }
      try {
        await flow.complete(taskId, completionBody(completion))
      } catch (cause) {
        setConfirming(false)
        throw cause
      }
      setConfirming(false)
      onListChange?.({ id: taskId, completed: true })
      // 完成成功是權威，GET 失敗也不能再次開放填寫。
      guard.allowNavigation(() =>
        navigate(back, {
          state: {
            restoreTaskList: true,
            notice:
              `已完成查驗：${sheet.name}` +
              (latest.summary.fail_count > 0
                ? `。有 ${latest.summary.fail_count} 項不符合，` +
                  '已登記為缺失，請工程師處理。'
                : ''),
          },
        }),
      )
    })
  }

  return (
    <section className="sheet-flow">
      <UnsavedLeaveBox guard={guard} />
      <div hidden={photoFlow} className="sheet-work-content">
        <BackLink
          to={`/sheets/${encodeURIComponent(taskId)}${location.search}`}
        >
          返回這張單
        </BackLink>
        <header className="sheet-flow-heading">
          <h1 ref={heading} tabIndex={-1}>
            {sheet.name}
          </h1>
          <p className="sheet-context">
            {sheet.project_name}
            {' · '}
            {groups.find((group) => group.item_id === groupId)?.title ??
              groups[0]?.title}
            {'｜'}
            {sheet.zone?.name ?? '未指定位置'}
            {sheet.location_text ? ` · ${sheet.location_text}` : ''}
          </p>
          <p className="sheet-progress">
            已填齊 {sheet.progress.complete_count}／
            {sheet.progress.point_count} 項<span>還要補 {left} 項</span>
          </p>
        </header>
        {pending > 0 && (
          <Notice autoReveal={false} variant="warning">
            還有 {pending} 張照片未上傳，還要補 {left} 項。
            {counts.failed > 0
              ? '有照片傳不上去，請到照片區重送。'
              : '離開填寫頁後會繼續上傳；請勿重新整理或關閉分頁。'}
          </Notice>
        )}
        {notice && <Notice preserveInputFocus>{notice}</Notice>}
        {error && (
          <div
            role="alert"
            tabIndex={-1}
            ref={errorBox}
            className="field-result-error"
          >
            {error}
          </div>
        )}
        {conflict && (
          <Notice variant="warning" autoReveal={false}>
            {sheet.points
              .filter((p) => edits[p.point_id])
              .map((p) => (
                <p key={p.point_id}>
                  {p.title}：這項內容已更新。
                  重新載入後保留你的輸入，請比對後再儲存。
                </p>
              ))}
            <Button
              disabled={saving}
              onClick={() => void flow.run(flow.reloadConflict)}
            >
              載入最新版本，保留我的輸入
            </Button>
          </Notice>
        )}
        {comparison && (
          <section className="sheet-latest" aria-label="最新已保存內容">
            <h2>最新已保存內容（供核對）</h2>
            {comparison.points
              .filter((p) => edits[p.point_id])
              .map((p) => {
                const saved = p.draft ?? p.result
                return (
                  <div key={p.point_id}>
                    <h3>{p.title}</h3>
                    <p>
                      {saved?.outcome
                        ? resultLabel(saved.outcome)
                        : '尚未判定'}
                      {saved?.severity
                        ? ` · ${severityLabel(saved.severity)}`
                        : ''}
                    </p>
                    {saved?.measurements.map((m) => (
                      <p key={m.field_id}>
                        {
                          p.measurement_fields.find(
                            (f) => f.field_id === m.field_id,
                          )?.name
                        }
                        ：{m.value}
                      </p>
                    ))}
                    <p>
                      {saved?.comment}
                      {saved?.na_reason}
                    </p>
                  </div>
                )
              })}
          </section>
        )}
        {!editable && sheet.points.length > 0 && (
          <Notice variant="warning">
            目前不能填寫這張查驗單。
            {sheet.status === 'PENDING' &&
              '請返回這張單，從統一的開始填寫入口進入。'}
          </Notice>
        )}
        {fill && !listOpen && !point && (
          <Notice variant="error">
            找不到這個檢查項目。
            <Button onClick={() => setListOpen(true)}>返回項目清單</Button>
          </Notice>
        )}
        {point && value && (
          <>
            <Card className="sheet-answer-card">
              <div className="sheet-point-topline">
                <p>
                  第 {point.sequence}／{sheet.progress.point_count} 項
                </p>
                <Button disabled={saving} onClick={openPointList}>
                  項目清單
                </Button>
              </div>
              <h2>{point.title}</h2>
              {(point.numeric_standard || point.text_standard?.text) && (
                <p className="sheet-standard">標準：{standardText(point)}</p>
              )}
              {point.instruction && <p>{point.instruction}</p>}
              <section className="sheet-photo-first" aria-label="項目照片">
                <h3>先拍照</h3>
                <p>
                  {keepTogether(
                    value.outcome === 'NA'
                      ? '不適用的項目不用拍照'
                      : `每一項至少要有 ${Math.max(1, point.min_photos)}` +
                          ' 張照片涵蓋。' +
                          `本項還差 ${Math.max(
                            0,
                            Math.max(1, point.min_photos) - point.photo_count,
                          )} 張。`,
                  )}
                </p>
                <p>同一張照片可以涵蓋多個項目；先拍照，其他可以晚點補。</p>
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
                              ...new Set([
                                ...lastPhoto.point_ids,
                                point.point_id,
                              ]),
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
                          const photo = photos.find(
                            (p) => p.id === undoPhoto?.photoId,
                          )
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
                    登入已過期。現在加入的照片會先等待，使用原帳號重新登入後才上傳。
                    請勿重新整理或關閉分頁。
                  </Notice>
                )}
                <div ref={setPhotoHost} />
              </section>
              <fieldset className="sheet-inputs" disabled={!editable}>
                <legend className="visually-hidden">填寫檢查結果</legend>
                <SheetAnswerForm
                  point={point}
                  value={value}
                  errors={errors}
                  onChange={(next) => {
                    skipErrorFocus.current = true
                    flow.update(point.point_id, next)
                  }}
                />
              </fieldset>
            </Card>
            <nav className="sheet-fill-navigation" aria-label="逐項切換">
              <Button
                disabled={saving || sheet.points[0]?.point_id === pointId}
                onClick={() => {
                  const previous =
                    sheet.points[sheet.points.indexOf(point) - 1]
                  if (previous) safelyGoPoint(previous.point_id)
                }}
              >
                上一項
              </Button>
              {sheet.points.indexOf(point) + 1 < sheet.points.length && (
                <Button
                  disabled={saving || !editable || conflict}
                  onClick={() =>
                    void flow.run(async () => {
                      if (await flow.persist(point.point_id))
                        guard.allowNavigation(() =>
                          goPoint(
                            sheet.points[sheet.points.indexOf(point) + 1]!
                              .point_id,
                          ),
                        )
                    })
                  }
                >
                  暫存，下一項
                </Button>
              )}
            </nav>
          </>
        )}
        {list && (
          <>
            <SheetPointList
              sheet={sheet}
              disabled={saving || !editable}
              open={safelyGoPoint}
              bulkNa={(ids) =>
                void flow.run(async () => {
                  if (await flow.persistAll()) await flow.bulkNa(ids)
                })
              }
            />
            {overviewGroupId && sheet.points.length > 0 && (
              <section className="sheet-overview" aria-label="整體照片">
                <h2>整體照片</h2>
                <p>補充現場全貌；每個檢查項目仍要有照片涵蓋。</p>
                <Button
                  disabled={!capture || !editable || saving}
                  onClick={() =>
                    capture?.(
                      {
                        itemId: overviewGroupId,
                        pointIds: [],
                        overview: true,
                      },
                      'camera',
                    )
                  }
                >
                  加整體照片
                </Button>
                <div ref={setPhotoHost} />
              </section>
            )}
          </>
        )}
        {review && (
          <SheetReview
            sheet={sheet}
            check={check}
            errors={errors}
            disabled={saving || confirming || !editable}
            value={completion}
            onChange={(next) => {
              setCompletion(next)
            }}
            open={safelyGoPoint}
            retry={() =>
              void flow.run(async () => {
                await flow.precheck()
              })
            }
          />
        )}
        {confirming && (
          <ConfirmBox
            title="確認完成這張查驗單？"
            confirmLabel="確認完成查驗"
            cancelLabel="取消"
            busy={saving}
            onCancel={() => setConfirming(false)}
            onConfirm={finish}
          >
            <p>完成後判定與嚴重度不能直接改；其他修改會留下更正紀錄。</p>
            <p>
              {check?.summary.fail_count
                ? `這張單有 ${check.summary.fail_count} 項不符合，完成後會標示「有缺失」。`
                : '這張單沒有不符合項目。'}
            </p>
          </ConfirmBox>
        )}
        {review &&
          sheet.points.length > 0 &&
          (confirming || !check?.ready || pending > 0) && (
            <p id="sheet-finish-reason">
              {confirming
                ? '請先回答上方的確認。'
                : pending > 0
                  ? '還有照片未上傳，請傳完後再確認完成。'
                  : '還有項目要補，請先處理完成前檢視列出的缺漏。'}
            </p>
          )}
        {editable && (
          <BottomBar aria-label="查驗單操作" split="content">
            <Button
              disabled={saving || conflict || confirming}
              onClick={saveLeave}
            >
              暫存離開
            </Button>
            <Button
              disabled={
                saving ||
                conflict ||
                confirming ||
                (review && (!check?.ready || pending > 0))
              }
              variant="primary"
              aria-describedby={
                review && (confirming || !check?.ready || pending > 0)
                  ? 'sheet-finish-reason'
                  : undefined
              }
              onClick={review ? requestFinish : finishPath}
            >
              {review ? '確認完成' : `完成查驗（還剩 ${left} 項）`}
            </Button>
          </BottomBar>
        )}
      </div>
      <EvidenceSection
        taskId={taskId}
        status={sheet.status === 'DRAFT' ? 'CANCELLED' : sheet.status}
        projectName={sheet.project_name}
        projectReadonly={sheet.project_lifecycle_state !== 'ACTIVE'}
        location={{
          zone_name: sheet.zone?.name ?? null,
          location_text: sheet.location_text,
        }}
        onUnsavedChange={setPhotoDirty}
        onCaptureReady={readyCapture}
        onFlowActiveChange={setPhotoFlow}
        onPhotosChange={setPhotos}
        onUploadSuccess={uploaded}
        photoRefreshKey={photoRefresh}
        photoScope={photoScope}
        photoHost={photoHost}
        presentation={
          photoFlow ? 'workflow' : photoScope ? 'scoped' : 'feedback'
        }
      />
    </section>
  )
}
