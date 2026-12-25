import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'

import AccessDeniedPage from '../../components/layout/AccessDeniedPage'
import { errorDetailStrings, httpErrorMessage, isForbidden } from '../../http'
import { ROUTES } from '../../routes'
import { Notice } from '../../ui/Notice'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { ProjectSuggestionLink } from '../templates/suggestions'
import { DataTable, EmptyState, Tag } from '../../components'
import { formatInspectionStandard } from '../../ui/inspectionStandard'
import { revealElement } from '../../ui/reveal'
import { ManagementApiError } from '../api'
import { planningClient, type InspectionPlan } from '../planning/api'
import { setTaskDraftHandoff } from '../planning/taskDraftHandoff'
import {
  deleteProjectItem,
  listProjectItems,
  setProjectItemActive,
  type ProjectItemListData,
} from './api'
import {
  HIGHLIGHT_LABEL,
  readCreatedItemNotice,
  readHighlightSource,
  withoutCreatedItemNotice,
} from './createdItemNotice'
import {
  withoutTemplateSaveNotice,
  type ProjectItemsLocationState,
} from './templateSaveNotice'
import './ProjectItemLinks.css'
import '../projects/ProjectCards.css'

type TaskTarget = {
  kind: 'task-form' | 'new-plan' | 'list'
  to: string
  hint: string
}

function listTarget(projectId: string): TaskTarget {
  return {
    kind: 'list',
    to: `/projects/${projectId}/planning`,
    hint: '先選一個計畫，再新增任務。',
  }
}

type PlanOverview = {
  /** 還能新增任務的計畫：後端只擋封存，完成的計畫仍可新增。 */
  usable: InspectionPlan[]
  /** 專案裡所有計畫（含封存）的數量。 */
  total: number
}

/** 讀完所有頁的計畫，分出還能新增任務的（未封存）。 */
async function loadPlanOverview(projectId: string): Promise<PlanOverview> {
  const usable: InspectionPlan[] = []
  let total = 0
  let cursor: string | null = null
  for (let page = 0; page < 10; page++) {
    const result = await planningClient.listPlans(projectId, cursor)
    total += result.items.length
    usable.push(
      ...result.items.filter(
        (plan) => plan.archived === false && plan.status !== 'ARCHIVED',
      ),
    )
    if (!result.next_cursor) break
    cursor = result.next_cursor
  }
  return { usable, total }
}

function resolveTaskTarget(
  projectId: string,
  { usable: plans, total }: PlanOverview,
): TaskTarget {
  const base = `/projects/${projectId}/planning`
  if (plans.length === 0)
    return {
      kind: 'new-plan',
      to: `${base}/new`,
      hint:
        total === 0
          ? '這個專案還沒有查核計畫，先建立一份，接著就能建立任務。'
          : '這個專案沒有可用的查核計畫（都已封存），先建立一份，接著就能建立任務。',
    }
  if (plans.length === 1)
    return {
      kind: 'task-form',
      to: `${base}/${encodeURIComponent(plans[0].id)}/tasks/new`,
      hint: `會在計畫「${plans[0].name}」建立任務。`,
    }
  return {
    kind: 'list',
    to: base,
    hint: `目前有 ${plans.length} 個計畫，先選一個，再新增任務。`,
  }
}

/**
 * 依 ADM-R17 列出專案查核項目；只有編輯權限者顯示修改入口。
 * 列表讀取被拒絕時顯示錯誤，避免將權限不足誤認為空清單。
 */
export default function ProjectItemLinks({
  projectId,
  viewerPermissions,
}: {
  projectId: string
  viewerPermissions: string[]
}) {
  const location = useLocation()
  const navigate = useNavigate()
  const [items, setItems] = useState<ProjectItemListData[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState<ProjectItemListData | null>(null)
  const [deleteError, setDeleteError] = useState('')
  const [busy, setBusy] = useState(false)
  const [activation, setActivation] = useState<{
    item: ProjectItemListData
    active: boolean
  } | null>(null)
  const [activationError, setActivationError] = useState('')
  const activationAlert = useRef<HTMLParagraphElement | null>(null)
  const [notice, setNotice] = useState('')
  // 提出建議成功後遞增，讓「我的範本建議（本案共 N 件）」重讀件數。

  const savedNotice = useRef<HTMLParagraphElement | null>(null)
  const deleteTrigger = useRef<HTMLButtonElement | null>(null)
  const heading = useRef<HTMLHeadingElement | null>(null)
  const [accessDenied, setAccessDenied] = useState(false)
  const routeState = location.state as ProjectItemsLocationState | null
  const [saveResult, setSaveResult] = useState(() =>
    routeState?.savedFromItemId ? routeState : null,
  )
  // IP-R35：新增成功的提示只播一次；標亮欄位留著，重新整理仍看得到
  // 剛新增的項目，但提示與連結不再重播。
  const [createdNotice] = useState(() => readCreatedItemNotice(routeState))
  const highlightSource = readHighlightSource(routeState)
  const canCreateTask = viewerPermissions.includes('inspection_task.create')
  const canCreatePlan = viewerPermissions.includes('inspection_plan.create')
  // #1267：新增成功後，依現有計畫決定「建立任務」要帶去哪裡；
  // 計畫由使用者選，只有一個進行中計畫時才預選並寫出名稱。
  const [taskTarget, setTaskTarget] = useState<TaskTarget | null>(null)
  const wantsTaskLink =
    Boolean(createdNotice) &&
    viewerPermissions.includes('project_inspection_item.edit') &&
    (canCreateTask || canCreatePlan)
  useEffect(() => {
    if (!wantsTaskLink) return
    let cancelled = false
    void loadPlanOverview(projectId)
      .then((overview) => {
        if (!cancelled) setTaskTarget(resolveTaskTarget(projectId, overview))
      })
      .catch(() => {
        // 讀不到計畫時退回計畫清單，讓使用者自己選。
        if (!cancelled) setTaskTarget(listTarget(projectId))
      })
    return () => {
      cancelled = true
    }
  }, [wantsTaskLink, projectId])
  const taskLinkVisible =
    taskTarget !== null &&
    (taskTarget.kind === 'new-plan' ? canCreatePlan : canCreateTask)
  const hasOneTimeNotice =
    Boolean(routeState?.savedFromItemId) || Boolean(routeState?.createdItemId)
  useEffect(() => {
    if (!routeState || !hasOneTimeNotice) return
    navigate(
      {
        pathname: location.pathname,
        search: location.search,
        hash: location.hash,
      },
      {
        replace: true,
        state: withoutCreatedItemNotice(withoutTemplateSaveNotice(routeState)),
      },
    )
  }, [
    routeState,
    hasOneTimeNotice,
    location.pathname,
    location.search,
    location.hash,
    navigate,
  ])
  const highlightedItemIds = new Set(
    Array.isArray(routeState?.highlightedItemIds)
      ? routeState.highlightedItemIds.filter(
          (id): id is string => typeof id === 'string',
        )
      : [],
  )
  const canEdit = viewerPermissions.includes('project_inspection_item.edit')
  const isInUse = (deleting?.task_count ?? 0) > 0
  const deleteAlert = useRef<HTMLParagraphElement | null>(null)

  useEffect(() => {
    if (!loading) revealElement(savedNotice.current)
  }, [loading, location.key])

  useEffect(() => {
    if (!deleteError || !deleteAlert.current) return
    // #734 T7：刪除錯誤留在確認區或項目列，先捲入視野再聚焦。
    const alert = deleteAlert.current
    const block =
      alert.getBoundingClientRect().height > window.innerHeight * 0.8
        ? 'start'
        : 'nearest'
    alert.scrollIntoView?.({ block })
    alert.focus({ preventScroll: true })
  }, [deleteError, deleting?.id, isInUse])

  useEffect(() => {
    const alert = activationAlert.current
    if (!activationError || !alert) return
    // 讓就近確認區的停用／恢復錯誤可見，並讓鍵盤使用者接續操作。
    const block =
      alert.getBoundingClientRect().height > window.innerHeight * 0.8
        ? 'start'
        : 'nearest'
    alert.scrollIntoView?.({ block })
    alert.focus({ preventScroll: true })
  }, [activationError])

  useEffect(() => {
    let active = true
    listProjectItems(projectId)
      .then((loaded) => {
        if (active) setItems(loaded)
      })
      .catch((caught: unknown) => {
        if (!active) return
        if (isForbidden(caught)) {
          setAccessDenied(true)
        } else {
          setError('無法載入專案查核項目。')
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [projectId])

  function cancelDelete() {
    setDeleting(null)
    setDeleteError('')
    deleteTrigger.current?.focus()
  }

  async function removeItem() {
    if (!deleting || busy) return
    setBusy(true)
    setDeleteError('')
    try {
      await deleteProjectItem(projectId, deleting.id)
      setItems((current) => current.filter((item) => item.id !== deleting.id))
      setNotice(`已刪除「${deleting.title}」。`)
      setDeleting(null)
    } catch (caught) {
      // #435：任務數由後端持鎖後計算，不能信任列表載入時的引用狀況。
      if (
        caught instanceof ManagementApiError &&
        caught.code === 'project_inspection_item.in_use'
      ) {
        const count = errorDetailStrings(caught.details)[0]
        const parsedCount =
          typeof count === 'string' && /^\d+$/.test(count)
            ? Number(count)
            : Math.max(1, deleting.task_count ?? 0)
        const updated = { ...deleting, task_count: parsedCount }
        setItems((current) =>
          current.map((item) => (item.id === updated.id ? updated : item)),
        )
        setDeleting(updated)
        setDeleteError(blockedDeleteMessage(parsedCount))
      } else {
        setDeleteError(
          httpErrorMessage(caught, {
            codes: {
              'permission.denied': '你沒有權限刪除此查核項目。',
              'resource.not_found': '找不到此查核項目，請重新載入清單。',
            },
            fallback: '刪除失敗，請稍後再試。',
          }),
        )
      }
    } finally {
      setBusy(false)
    }
  }

  async function changeActive() {
    if (!activation || busy) return
    setBusy(true)
    setActivationError('')
    try {
      const updated = await setProjectItemActive(
        projectId,
        activation.item.id,
        activation.active,
      )
      setItems((current) =>
        current.map((item) =>
          item.id === updated.id ? { ...item, ...updated } : item,
        ),
      )
      setNotice(
        `已${activation.active ? '恢復' : '停用'}「${activation.item.title}」。`,
      )
      setActivation(null)
      setDeleting(null)
    } catch (caught) {
      setActivationError(
        httpErrorMessage(caught, {
          codes: {
            'permission.denied': '你沒有權限停用或恢復此查核項目。',
            'resource.not_found': '找不到此查核項目，請重新載入清單。',
          },
          fallback: '操作失敗，請稍後再試。',
        }),
      )
    } finally {
      setBusy(false)
    }
  }

  function activationConfirmation(item: ProjectItemListData) {
    if (activation?.item.id !== item.id) return null
    return (
      <ConfirmBox
        busy={busy}
        confirmLabel={activation.active ? '確認恢復' : '確認停用'}
        headingLevel={3}
        onCancel={() => {
          setActivation(null)
          setActivationError('')
          deleteTrigger.current?.focus()
        }}
        onConfirm={changeActive}
        title={activation.active ? '恢復查核項目' : '停用查核項目'}
      >
        <p>對象：「{item.title}」</p>
        <p>
          {activation.active
            ? '恢復後會重新出現在新任務的選單，既有任務與查核紀錄不變。'
            : '停用後不會出現在新任務的選單，既有任務與查核紀錄不受影響，之後可以恢復。'}
        </p>
        {activationError && (
          <p ref={activationAlert} role="alert" tabIndex={-1}>
            {activationError}
          </p>
        )}
      </ConfirmBox>
    )
  }

  // IP-R23：清單預設只列啟用項目，停用者收進底部「已停用（N）」，
  // 須先恢復才可修改（API 清單預設兩種狀態都回，依 IP-R26 由前端過濾）。
  const activeItems = items
    .filter((item) => item.is_active !== false)
    .sort(
      (left, right) =>
        Number(highlightedItemIds.has(right.id)) -
        Number(highlightedItemIds.has(left.id)),
    )
  const inactiveItems = items.filter((item) => item.is_active === false)

  if (accessDenied) return <AccessDeniedPage headingLevel={2} />

  return (
    <section aria-labelledby="project-items-heading">
      <div className="project-page-heading">
        <h2 id="project-items-heading" ref={heading} tabIndex={-1}>
          專案查核項目
        </h2>
        <div className="card-actions">
          {viewerPermissions.includes('project_zone.read') && (
            <Link
              className="btn"
              to={ROUTES.projectZones.path.replace(':projectId', projectId)}
            >
              分區
            </Link>
          )}
          {canEdit && (
            <Link
              className="btn"
              to={`/projects/${projectId}/inspection-items/templates`}
            >
              從範本新增查核項目
            </Link>
          )}
          {canEdit && (
            <ProjectSuggestionLink projectId={projectId} refreshKey={0} />
          )}
          {canEdit && (
            <Link
              className="btn btn-primary"
              to={ROUTES.projectItemNew.path.replace(':projectId', projectId)}
            >
              新增查核項目
            </Link>
          )}
        </div>
      </div>{' '}
      {notice && <Notice focusResult>{notice}</Notice>}
      {createdNotice && canEdit && (
        <Notice focusResult>
          已新增「{createdNotice.createdItemTitle}」，現在可以用在新任務。{' '}
          {taskLinkVisible && taskTarget && (
            <span className="project-item-next-step">
              <Link
                className="btn btn-primary"
                onClick={() =>
                  setTaskDraftHandoff(projectId, [createdNotice.createdItemId])
                }
                to={taskTarget.to}
              >
                用這個項目建立任務
              </Link>{' '}
              <span>{taskTarget.hint}</span>
            </span>
          )}{' '}
          <Link
            to={`/projects/${projectId}/inspection-items/${createdNotice.createdItemId}`}
          >
            修改這個項目
          </Link>{' '}
          <Link
            to={ROUTES.projectItemNew.path.replace(':projectId', projectId)}
          >
            再新增一個
          </Link>
        </Notice>
      )}
      {loading && <EmptyState kind="loading" subject="查核項目" />}
      {error && <p role="alert">{error}</p>}
      {!loading && !error && activeItems.length === 0 && (
        <EmptyState
          kind="empty"
          subject="啟用的查核項目"
          description={
            inactiveItems.length > 0
              ? '已停用的項目可在下方清單恢復。'
              : '使用上方入口新增查核項目，或從範本新增。'
          }
        />
      )}
      {activeItems.length > 0 && (
        <DataTable
          label="專案查核項目"
          className="project-item-table"
          rows={activeItems}
          rowKey={(item) => item.id}
          columns={[
            {
              key: 'item',
              label: '查核項目',
              render: (item) => (
                <>
                  {highlightedItemIds.has(item.id) && (
                    <p
                      className="project-item-applied-notice notice-success"
                      role="status"
                    >
                      {HIGHLIGHT_LABEL[highlightSource]}
                    </p>
                  )}
                  {saveResult?.savedFromItemId === item.id && (
                    <p
                      className="notice-success"
                      ref={savedNotice}
                      role="status"
                    >
                      已將「{saveResult.savedTemplateTitle}」存為範本。{' '}
                      <Link
                        to="/templates"
                        state={{
                          savedTemplateId: saveResult.savedTemplateId,
                          savedCategoryId: saveResult.savedCategoryId,
                          savedSystemId: saveResult.savedSystemId,
                        }}
                      >
                        到範本庫查看
                      </Link>
                    </p>
                  )}
                  <div className="project-item-title">
                    <strong>{item.title}</strong>
                    {canEdit &&
                      item.task_count !== null &&
                      item.task_count > 0 && (
                        <Tag className="project-item-usage">
                          使用中（{item.task_count} 個任務）
                        </Tag>
                      )}
                  </div>
                  <p>{item.inspection_points.length} 個查核項次</p>
                  {highlightedItemIds.has(item.id) && (
                    <PointSummary item={item} />
                  )}
                  {item.source_template_name === null ? (
                    // IP-R34：自建項目沒有來源，不顯示空的來源欄位。
                    <p>專案自建項目</p>
                  ) : (
                    <p>
                      來源：{item.source_template_name}（
                      {item.source_category_name && item.source_system_name
                        ? `${item.source_category_name} / ${item.source_system_name}`
                        : '未記錄'}
                      ）
                    </p>
                  )}
                  {item.applied_at && (
                    <time
                      className="project-item-applied-time"
                      dateTime={item.applied_at}
                    >
                      套用時間：{formatAppliedAt(item.applied_at)}
                    </time>
                  )}
                </>
              ),
            },
            {
              key: 'actions',
              label: '操作',
              render: (item) => (
                <>
                  <div className="project-item-actions">
                    <Link
                      aria-label={`${canEdit ? '修改' : '查看'}「${item.title}」`}
                      className="btn btn-sm"
                      to={`/projects/${projectId}/inspection-items/${item.id}`}
                    >
                      {canEdit ? '修改' : '查看查核項目'}
                    </Link>
                    {canEdit && (
                      <button
                        aria-label={`刪除「${item.title}」`}
                        className={`btn btn-sm ${
                          (item.task_count ?? 0) > 0
                            ? 'btn-secondary'
                            : 'btn-danger-outline'
                        }`}
                        disabled={
                          busy || (deleting?.id === item.id && !isInUse)
                        }
                        onClick={(event) => {
                          deleteTrigger.current = event.currentTarget
                          setDeleting(item)
                          setActivation(null)
                          setActivationError('')
                          setSaveResult(null)
                          setDeleteError(
                            (item.task_count ?? 0) > 0
                              ? blockedDeleteMessage(item.task_count ?? 0)
                              : '',
                          )
                          setNotice('')
                        }}
                        type="button"
                      >
                        刪除
                      </button>
                    )}
                  </div>
                  {deleting?.id === item.id && isInUse && !activation && (
                    <div
                      aria-label="無法刪除查核項目"
                      className="project-item-delete-blocked"
                      role="group"
                    >
                      <p ref={deleteAlert} role="alert" tabIndex={-1}>
                        {deleteError ||
                          blockedDeleteMessage(item.task_count ?? 0)}
                      </p>
                      <div className="project-item-actions">
                        <button
                          className="btn btn-sm btn-danger-outline"
                          disabled={busy}
                          onClick={() => {
                            setActivation({ item, active: false })
                            setActivationError('')
                          }}
                          type="button"
                        >
                          停用這個項目
                        </button>
                        <button
                          className="btn btn-sm"
                          onClick={cancelDelete}
                          type="button"
                        >
                          知道了
                        </button>
                        <Link
                          className="btn btn-sm"
                          onClick={() => setDeleting(null)}
                          to={`/projects/${projectId}/inspection-items/${item.id}`}
                        >
                          前往修改
                        </Link>
                      </div>
                    </div>
                  )}
                  {activationConfirmation(item)}
                  {deleting?.id === item.id && !isInUse && (
                    <ConfirmBox
                      busy={busy}
                      confirmLabel="確認刪除"
                      headingLevel={3}
                      onCancel={cancelDelete}
                      onConfirm={removeItem}
                      title="刪除查核項目"
                      variant="danger"
                    >
                      <p>確定刪除「{item.title}」？刪除後無法復原。</p>
                      <p>
                        只有沒有任務引用的項目可以刪除，草稿與已取消任務也算引用。
                      </p>
                      {deleteError && (
                        <p ref={deleteAlert} role="alert" tabIndex={-1}>
                          {deleteError}
                        </p>
                      )}
                    </ConfirmBox>
                  )}
                </>
              ),
            },
          ]}
        />
      )}
      {inactiveItems.length > 0 && (
        <details className="project-item-inactive">
          <summary>已停用（{inactiveItems.length}）</summary>
          <ul className="project-item-list">
            {inactiveItems.map((item) => (
              <li key={item.id}>
                <strong>{item.title}</strong>
                <p>已停用；恢復後才能修改或用於新任務。</p>
                {canEdit && (
                  <button
                    className="btn btn-sm"
                    disabled={busy}
                    onClick={(event) => {
                      deleteTrigger.current = event.currentTarget
                      setDeleting(null)
                      setActivation({ item, active: true })
                      setActivationError('')
                      setSaveResult(null)
                      setNotice('')
                    }}
                    type="button"
                  >
                    恢復「{item.title}」
                  </button>
                )}
                {activationConfirmation(item)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

function blockedDeleteMessage(count: number): string {
  return (
    `為什麼不能刪：已有 ${count} 個任務使用這個項目，草稿與已取消的任務也算；` +
    '為保留查核紀錄，不能刪除。\n' +
    '可以怎麼做：若只是寫錯名稱或標準，請改用「修改」；若都是草稿，' +
    '到「查核計畫」刪除草稿後即可刪除。'
  )
}

function formatAppliedAt(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '未記錄'
  const datePart = new Intl.DateTimeFormat('zh-TW', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  })
    .format(date)
    .replace(/-/g, '/')
  const timePart = new Intl.DateTimeFormat('zh-TW', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date)
  return `${datePart} ${timePart}`
}

/**
 * 被標亮的項目展開白話摘要：使用者剛新增或套用，要能不離開清單就核對
 * 每個項次的標準與照片數（IP-R35）。
 */
function PointSummary({ item }: { item: ProjectItemListData }) {
  if (item.inspection_points.length === 0) return null
  return (
    <details className="project-item-summary" open>
      <summary>項次摘要</summary>
      <ol>
        {item.inspection_points.map((point, index) => (
          <li key={point.id ?? index}>
            {point.title.trim() || '（未命名）'}｜
            {formatInspectionStandard(point)}｜至少照片數{' '}
            {point.evidence_requirements[0]?.min_count ?? 1} 張
          </li>
        ))}
      </ol>
    </details>
  )
}
