import { ProjectReadonlyNotice } from '../projects/lifecycle'
import { SuggestedAssignee } from '../ui/SuggestedAssignee'
import { useCallback, useContext, useEffect, useState } from 'react'
import {
  UNSAFE_DataRouterContext,
  useLocation,
  useNavigate,
} from 'react-router'

import { EmptyState } from '../components/EmptyState'
import { Card } from '../components/Card'
import { InfoRow } from '../components/InfoRow'
import { ResourceState } from '../components/layout/LayoutPatterns'
import AccessDeniedPage from '../components/layout/AccessDeniedPage'
import { isNotFound } from '../http'
import { BackLink } from '../layout/BackLink'
import { ROUTES } from '../routes'
import { StatusBadge } from '../ui/Badge'
import { ConfirmBox } from '../ui/ConfirmBox'
import { formatInspectionStandard } from '../ui/inspectionStandard'
import {
  fetchFieldTaskDetail,
  FieldApiError,
  type FieldTaskDetail,
} from './api'
import EvidenceSection from './evidence/EvidenceSection'
import type { CaptureTarget } from './evidence/CoverageList'
import type {
  CaptureSource,
  Coverage,
  FieldPhoto,
  PhotoManagementScope,
} from './evidence/types'
import { formatFieldTime } from './fieldTime'
import StartAction, { type TaskListChange } from './StartAction'
import { personLabel } from './startMessages'
import FieldResults from './results/FieldResults'
import { UnsavedLeaveBox, useUnsavedNavigationGuard } from '../ui/navigation'

/** 路由只支援一個 blocker；任務的兩種草稿必須共同攔截。 */
/** 任務內結果與照片共用一個導覽阻擋器，依照片草稿類型保留警告。 */
export function TaskLeaveBox({
  dirty,
  photoKind,
}: {
  dirty: boolean
  photoKind: 'upload' | 'edit' | null
}) {
  const popMessage =
    photoKind === 'upload'
      ? '照片尚未上傳，請勿關閉頁面。離開後，還沒上傳的照片會消失，無法找回。要離開嗎？'
      : photoKind === 'edit'
        ? '修改尚未儲存，離開後這次的修改會消失；照片本身不受影響。要離開嗎？'
        : undefined
  const guard = useUnsavedNavigationGuard(dirty, popMessage)
  if (photoKind && guard.pending) {
    const editing = photoKind === 'edit'
    return (
      <ConfirmBox
        cancelLabel="繼續編輯"
        confirmLabel="捨棄變更"
        headingLevel={3}
        onCancel={guard.stay}
        onConfirm={guard.leave}
        title={editing ? '修改尚未儲存' : '照片尚未上傳'}
        variant="danger"
      >
        <p>
          {editing
            ? '離開後，這次的修改會消失；照片本身不受影響。'
            : '照片尚未上傳，請勿關閉頁面。離開後，還沒上傳的照片會消失，無法找回。'}
        </p>
      </ConfirmBox>
    )
  }
  if (photoKind) return null
  return (
    <>
      <UnsavedLeaveBox guard={guard} />
    </>
  )
}

/**
 * 顯示 Field Task 的唯讀快照與地點，遵守 FUI-R03、IP-R10。
 *
 * @returns Task 詳情與可用的開始查核操作。
 */
export default function TaskDetail({
  taskId,
  homePath = ROUTES.fieldTasks.path,
  onListChange,
}: {
  taskId: string
  /** 這個帳號的落點（`landing.ts`）；找不到任務時的「回首頁」。 */
  homePath?: string
  onListChange?: (change: TaskListChange) => void
}) {
  const inDataRouter = useContext(UNSAFE_DataRouterContext) !== null
  const [resultDirty, setResultDirty] = useState(false)
  const [photoDirty, setPhotoDirty] = useState<'upload' | 'edit' | null>(null)
  const [coverage, setCoverage] = useState<Coverage | null>(null)
  const [photos, setPhotos] = useState<FieldPhoto[]>([])
  const [photoRefreshKey, setPhotoRefreshKey] = useState(0)
  const [photoScope, setPhotoScope] = useState<PhotoManagementScope | null>(
    null,
  )
  const [photoHost, setPhotoHost] = useState<HTMLElement | null>(null)
  const [photoFlowActive, setPhotoFlowActive] = useState(false)
  const [resultScreen, setResultScreen] = useState<'list' | 'work'>('list')
  const [photoNotice, setPhotoNotice] = useState<{
    target: CaptureTarget
    originTarget: CaptureTarget
    text: string
  } | null>(null)
  const [capturePhoto, setCapturePhoto] = useState<
    ((target: CaptureTarget, source: CaptureSource) => void) | null
  >(null)
  const onCoverageChange = useCallback((next: Coverage) => {
    setCoverage(next)
  }, [])
  const onPhotoCorrected = useCallback((corrected: FieldPhoto) => {
    setPhotos((current) =>
      current.map((photo) => (photo.id === corrected.id ? corrected : photo)),
    )
    setPhotoRefreshKey((current) => current + 1)
  }, [])
  const onCaptureReady = useCallback(
    (
      capture: ((target: CaptureTarget, source: CaptureSource) => void) | null,
    ) => {
      setCapturePhoto(capture ? () => capture : null)
    },
    [],
  )
  const captureFromResult = useCallback(
    (target: CaptureTarget, source: CaptureSource) => {
      setPhotoNotice(null)
      capturePhoto?.(target, source)
    },
    [capturePhoto],
  )
  const onPhotoUploaded = useCallback(
    (target: CaptureTarget, originTarget: CaptureTarget) => {
      setPhotoNotice({ target, originTarget, text: '照片已上傳。' })
    },
    [],
  )
  const onResultScreenChange = useCallback(
    (next: 'list' | 'work') => {
      if (next !== resultScreen) setPhotoNotice(null)
      setResultScreen(next)
    },
    [resultScreen],
  )
  const [actionFeedback, setActionFeedback] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()
  const [task, setTask] = useState<FieldTaskDetail | null>(null)
  const [error, setError] = useState<'missing' | 'forbidden' | 'other' | null>(
    null,
  )
  const [retry, setRetry] = useState(0)
  const back = `${ROUTES.fieldTasks.path}/${location.search}`
  const heading = task?.name ?? ''

  useEffect(() => {
    let active = true
    fetchFieldTaskDetail(taskId)
      .then((detail) => {
        if (active) setTask(detail)
      })
      .catch((cause: unknown) => {
        if (!active) return
        if (cause instanceof FieldApiError && cause.status === 401) {
          navigate(ROUTES.login.path, {
            state: { from: location.pathname + location.search },
          })
          return
        }
        // Field 詳情以 404 隱藏不可見任務，任務 id 格式不對是 422，兩者都
        // 顯示找不到；403 僅防禦其他閘道拒絕。
        setError(
          isNotFound(cause)
            ? 'missing'
            : cause instanceof FieldApiError && cause.status === 403
              ? 'forbidden'
              : 'other',
        )
      })
    return () => {
      active = false
    }
  }, [location.pathname, location.search, navigate, retry, taskId])

  return (
    <>
      {inDataRouter && (
        <TaskLeaveBox
          dirty={resultDirty || photoDirty !== null}
          photoKind={photoDirty}
        />
      )}
      <BackLink to={back} state={{ restoreTaskList: true }}>
        返回任務
      </BackLink>
      {!task && !error && (
        <ResourceState
          state="loading"
          title="載入任務詳情中"
          message="正在取得任務需求與操作狀態。"
        />
      )}
      {error === 'forbidden' ? (
        <AccessDeniedPage />
      ) : error === 'missing' ? (
        <EmptyState
          kind="empty"
          subject="任務"
          title="找不到這筆任務"
          description="任務不存在，或你目前無法查看這筆任務。"
          action={{
            label: '前往我的首頁',
            onClick: () => navigate(homePath),
          }}
        />
      ) : error ? (
        <EmptyState
          kind="error"
          subject="任務詳情"
          description="請稍後再試。"
          action={{
            label: '重新載入',
            onClick: () => {
              setError(null)
              setRetry((value) => value + 1)
            },
          }}
        />
      ) : null}
      {task && (
        <>
          <Card
            hidden={photoFlowActive}
            className={[
              'field-detail-hero',
              task.status === 'IN_PROGRESS' || task.status === 'COMPLETED'
                ? 'is-compact'
                : '',
              (resultScreen === 'work' || photoFlowActive) &&
              (task.status === 'IN_PROGRESS' || task.status === 'COMPLETED')
                ? 'is-work-screen'
                : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            <div className="field-detail-heading">
              <p className="field-detail-project">{task.project_name}</p>
              <h1>{heading}</h1>
              <ProjectReadonlyNotice state={task.project_lifecycle_state} />
              {/* UDS-R31、T29-1：狀態標籤一律在標題下方同一列。 */}
              <span className="field-detail-badges">
                <StatusBadge status={task.status} />
                {/* CMV-AC33：頁頭與結果區使用同一個共用「有缺失」標示。 */}
                {task.status === 'COMPLETED' && task.has_defects && (
                  <StatusBadge status="HAS_DEFECTS" />
                )}
              </span>
            </div>
            {task.status === 'IN_PROGRESS' || task.status === 'COMPLETED' ? (
              <p className="field-detail-compact-meta">
                {task.location.zone_name ?? task.location.location_text ?? ''}
                {task.status === 'IN_PROGRESS' && (
                  <span>實際開始者：{personLabel(task.started_by)}</span>
                )}
                {task.status === 'COMPLETED' && (
                  <>
                    <span>
                      完成人：{personLabel(task.completed_by ?? null)}
                    </span>
                    <span>
                      實際檢查人：{task.actual_inspector ?? '未記錄'}
                      {task.proxy_entry ? '（代登）' : ''}
                    </span>
                  </>
                )}
                {task.suggested_assignee && (
                  <span>
                    建議指派：
                    <SuggestedAssignee
                      person={task.suggested_assignee}
                      status={task.status}
                      archived={Boolean(
                        task.plan_archived ||
                        (task.project_lifecycle_state &&
                          task.project_lifecycle_state !== 'ACTIVE'),
                      )}
                    />
                  </span>
                )}
              </p>
            ) : (
              <div className="field-detail-summary">
                {(task.location.zone_name || task.location.location_text) && (
                  <InfoRow
                    className="field-detail-meta"
                    label="查核地點"
                    value={
                      <span className="field-detail-values">
                        {task.location.zone_name && (
                          <span>分區：{task.location.zone_name}</span>
                        )}
                        {task.location.location_text && (
                          <span>補充地點：{task.location.location_text}</span>
                        )}
                      </span>
                    }
                  />
                )}
                <InfoRow
                  className="field-detail-meta"
                  label="建議指派"
                  value={
                    <span className="field-detail-values">
                      <span>
                        <SuggestedAssignee
                          person={task.suggested_assignee}
                          status={task.status}
                          archived={Boolean(
                            task.plan_archived ||
                            (task.project_lifecycle_state &&
                              task.project_lifecycle_state !== 'ACTIVE'),
                          )}
                        />
                      </span>
                      {task.status === 'PENDING' &&
                        (!task.project_lifecycle_state ||
                          task.project_lifecycle_state === 'ACTIVE') &&
                        task.suggested_assignee &&
                        !task.suggested_assignee.is_me && (
                          <small>
                            你也可以協助開始此任務；會記錄實際開始者。
                          </small>
                        )}
                    </span>
                  }
                />
                <InfoRow
                  className="field-detail-meta"
                  label="派送時間"
                  value={formatFieldTime(task.dispatched_at)}
                />
              </div>
            )}
          </Card>
          <section
            aria-label="任務操作"
            className="field-action-panel"
            data-condensed={
              task.status === 'IN_PROGRESS' || task.status === 'COMPLETED'
            }
            hidden={
              photoFlowActive ||
              Boolean(
                task.project_lifecycle_state &&
                task.project_lifecycle_state !== 'ACTIVE',
              ) ||
              (task.status === 'COMPLETED' && !actionFeedback)
            }
          >
            <h2 className="visually-hidden">任務操作</h2>
            <Card className="field-action-card">
              <StartAction
                task={task}
                compact={
                  task.status === 'IN_PROGRESS' || task.status === 'COMPLETED'
                }
                title={heading}
                back={back}
                onTask={setTask}
                onFeedbackChange={setActionFeedback}
                onListChange={onListChange}
                onUnauthorized={() =>
                  navigate(ROUTES.login.path, {
                    state: { from: location.pathname + location.search },
                  })
                }
              />
            </Card>
          </section>
          {(task.status === 'IN_PROGRESS' || task.status === 'COMPLETED') && (
            <div hidden={photoFlowActive}>
              <FieldResults
                coverage={coverage}
                photos={photos}
                taskId={task.id}
                photoFlowActive={photoFlowActive}
                onCapture={
                  task.status === 'IN_PROGRESS' &&
                  !task.plan_archived &&
                  (!task.project_lifecycle_state ||
                    task.project_lifecycle_state === 'ACTIVE')
                    ? captureFromResult
                    : undefined
                }
                onScreenChange={onResultScreenChange}
                onPhotoScopeChange={setPhotoScope}
                onPhotoHostChange={setPhotoHost}
                onPhotoCorrected={onPhotoCorrected}
                photoNotice={photoNotice}
                onUnsavedChange={inDataRouter ? setResultDirty : undefined}
                task={task}
                onCompleted={() => {
                  onListChange?.({ id: task.id, completed: true })
                  setTask((current) =>
                    current ? { ...current, status: 'COMPLETED' } : current,
                  )
                  void fetchFieldTaskDetail(task.id)
                    .then(setTask)
                    .catch(() => {
                      // 完成端點已確認狀態；詳情讀取失敗時保留目前畫面。
                    })
                }}
              />
            </div>
          )}
          {(task.status === 'PENDING' || task.status === 'CANCELLED') && (
            <section className="field-requirements" aria-label="查核需求">
              <h2>查核需求</h2>
              <p>開始查核前先確認各項標準與所需資料。</p>
              {task.items.map((item, itemIndex) => (
                <Card
                  className="field-detail-item"
                  key={`${item.title}-${itemIndex}`}
                >
                  <h3>{item.title}</h3>
                  {item.instruction && <p>{item.instruction}</p>}
                  {item.inspection_points.map((point, pointIndex) => {
                    const photoCount = point.evidence_requirements
                      .filter(
                        (row) => row.evidence_type === 'photo' && row.required,
                      )
                      .reduce((total, row) => total + row.min_count, 0)
                    return (
                      <section
                        className="field-detail-point field-requirement-point"
                        key={`${point.sequence}-${pointIndex}`}
                      >
                        <h4>
                          項次 {point.sequence}：{point.title}
                        </h4>
                        <p>{formatInspectionStandard(point)}</p>
                        {point.instruction && <p>{point.instruction}</p>}
                        <p>
                          實測欄位：
                          {point.measurement_fields.length
                            ? point.measurement_fields
                                .map((field) =>
                                  field.unit
                                    ? `${field.name}（${field.unit}）`
                                    : field.name,
                                )
                                .join('、')
                            : '無需實測值'}
                        </p>
                        <p>
                          照片需求：
                          {photoCount ? `至少 ${photoCount} 張` : '無需照片'}
                        </p>
                      </section>
                    )
                  })}
                </Card>
              ))}
            </section>
          )}
          <EvidenceSection
            onUnsavedChange={inDataRouter ? setPhotoDirty : undefined}
            location={task.location}
            planArchived={Boolean(task.plan_archived)}
            projectReadonly={Boolean(
              task.project_lifecycle_state &&
              task.project_lifecycle_state !== 'ACTIVE',
            )}
            projectName={task.project_name}
            onCaptureReady={onCaptureReady}
            onCoverageChange={onCoverageChange}
            onFlowActiveChange={setPhotoFlowActive}
            onUploadSuccess={onPhotoUploaded}
            onPhotosChange={setPhotos}
            photoRefreshKey={photoRefreshKey}
            presentation={
              task.status === 'PENDING' || task.status === 'CANCELLED'
                ? 'full'
                : photoFlowActive
                  ? 'workflow'
                  : photoScope
                    ? 'scoped'
                    : 'feedback'
            }
            photoScope={photoScope}
            photoHost={photoHost}
            status={task.status}
            taskId={task.id}
          />
        </>
      )}
    </>
  )
}
