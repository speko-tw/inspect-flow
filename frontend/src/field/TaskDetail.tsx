import { SuggestedAssignee } from '../ui/SuggestedAssignee'
import { useContext, useEffect, useState } from 'react'
import {
  Link,
  UNSAFE_DataRouterContext,
  useLocation,
  useNavigate,
} from 'react-router'

import { Button } from '../components/Button'
import { Card } from '../components/Card'
import { InfoRow } from '../components/InfoRow'
import { SectionHeader } from '../components/SectionHeader'
import { ResourceState } from '../components/layout/LayoutPatterns'
import AccessDeniedPage from '../components/layout/AccessDeniedPage'
import { isNotFound } from '../http'
import { BackLink } from '../layout/BackLink'
import { ROUTES } from '../routes'
import { StatusBadge } from '../ui/Badge'
import { formatInspectionStandard } from '../ui/inspectionStandard'
import {
  fetchFieldTaskDetail,
  FieldApiError,
  type FieldTaskDetail,
} from './api'
import EvidenceSection from './evidence/EvidenceSection'
import StartAction, { type TaskListChange } from './StartAction'
import FieldResults from './results/FieldResults'
import { UnsavedLeaveBox, useUnsavedNavigationGuard } from '../ui/navigation'

/** 路由只支援一個 blocker；任務的兩種草稿必須共同攔截。 */
function TaskLeaveBox({ dirty, photos }: { dirty: boolean; photos: boolean }) {
  const guard = useUnsavedNavigationGuard(
    dirty,
    photos
      ? '照片或修改尚未儲存，離開後尚未儲存的內容會消失。要離開嗎？'
      : undefined,
  )
  return (
    <>
      {guard.pending && photos && (
        <p>照片或修改尚未儲存，離開後尚未儲存的內容會消失。</p>
      )}
      <UnsavedLeaveBox guard={guard} />
    </>
  )
}

function displayTime(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat('zh-TW', {
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(date)
}

function fieldLabel(field: { name: string; unit: string | null }) {
  return `${field.name}${field.unit ? `（${field.unit}）` : ''}`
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
  const [photoDirty, setPhotoDirty] = useState(false)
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
        <TaskLeaveBox dirty={resultDirty || photoDirty} photos={photoDirty} />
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
      ) : error ? (
        <section
          className="field-notice field-notice-error field-detail-error"
          role="alert"
        >
          <h1>
            {error === 'missing' ? '找不到這筆任務' : '無法載入任務詳情'}
          </h1>
          <p>
            {error === 'missing'
              ? '任務不存在，或你目前無法查看這筆任務。'
              : '請稍後再試。'}
          </p>
          {error === 'other' && (
            <Button
              variant="secondary"
              type="button"
              className="field-inline-action"
              onClick={() => {
                setError(null)
                setRetry((value) => value + 1)
              }}
            >
              重試
            </Button>
          )}
          {error === 'missing' ? (
            <Link className="btn" to={homePath}>
              回首頁
            </Link>
          ) : (
            <Link className="btn" to={back} state={{ restoreTaskList: true }}>
              返回任務清單
            </Link>
          )}
        </section>
      ) : null}
      {task && (
        <>
          <Card className="field-detail-hero">
            <div className="field-detail-heading">
              <div>
                <p className="field-detail-project">{task.project_name}</p>
                <h1>{heading}</h1>
              </div>
              <span className="field-detail-badges">
                <StatusBadge status={task.status} />
                {/* CMV-AC33：頁頭與結果區使用同一個共用「有缺失」標示。 */}
                {task.status === 'COMPLETED' && task.has_defects && (
                  <StatusBadge status="HAS_DEFECTS" />
                )}
              </span>
            </div>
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
                        archived={Boolean(task.plan_archived)}
                      />
                    </span>
                    {task.status === 'PENDING' &&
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
                value={displayTime(task.dispatched_at)}
              />
            </div>
          </Card>
          <section
            className="field-action-panel"
            aria-label="任務操作"
            hidden={task.status === 'COMPLETED' && !actionFeedback}
          >
            <h2 className="visually-hidden">任務操作</h2>
            <Card className="field-action-card">
              <StartAction
                task={task}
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
            <FieldResults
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
          )}
          <EvidenceSection
            onUnsavedChange={inDataRouter ? setPhotoDirty : undefined}
            location={task.location}
            planArchived={Boolean(task.plan_archived)}
            projectName={task.project_name}
            status={task.status}
            taskId={task.id}
          />
          <SectionHeader
            className="field-section-head"
            title="查核需求"
            description="建立任務時的需求"
          />
          {task.items.map((item, itemIndex) => (
            <article className="field-detail-item" key={itemIndex}>
              <Card className="field-detail-item-card">
                <h3>{item.title}</h3>
                {item.instruction && <p>{item.instruction}</p>}
                {item.inspection_points.map((point, pointIndex) => {
                  const photos = point.evidence_requirements
                    .filter(
                      (row) => row.evidence_type === 'photo' && row.required,
                    )
                    .reduce((total, row) => total + row.min_count, 0)
                  return (
                    <section className="field-detail-point" key={pointIndex}>
                      <span className="field-point-number">
                        項次 {point.sequence}
                      </span>
                      <h4>{point.title}</h4>
                      {point.instruction && <p>{point.instruction}</p>}
                      <dl className="field-detail-req">
                        <div>
                          <dt>實測欄位</dt>
                          <dd>
                            {point.measurement_fields.length
                              ? point.measurement_fields
                                  .map(fieldLabel)
                                  .join('、')
                              : '無需實測值'}
                          </dd>
                        </div>
                        <div>
                          <dt>判定標準</dt>
                          <dd>{formatInspectionStandard(point)}</dd>
                        </div>
                        <div>
                          <dt>照片需求</dt>
                          <dd>{photos ? `至少 ${photos} 張` : '無需照片'}</dd>
                        </div>
                      </dl>
                    </section>
                  )
                })}
              </Card>
            </article>
          ))}
        </>
      )}
    </>
  )
}
