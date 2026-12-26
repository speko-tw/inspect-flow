import {
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
} from 'react'
import {
  Link,
  useLocation,
  useNavigate,
  useNavigationType,
} from 'react-router'
import { BackLink } from '../../layout/BackLink'
import RouteNotFound from '../../RouteNotFound'

import { HttpError, isForbidden } from '../../http'
import AccessDeniedPage from '../../components/layout/AccessDeniedPage'
import { DataTable } from '../../components/DataTable'
import type { DataColumn } from '../../components/DataTable'
import { EmptyState } from '../../components/EmptyState'
import { PlanningTaskTabs } from './page/PlanningTaskTabs'
import { StatusBadge } from '../../ui/Badge'
import { SuggestedAssignee } from '../../ui/SuggestedAssignee'
import { fieldErrorMessage, mapFieldErrors } from '../../ui/fieldErrors'
import type { FieldErrorBinding } from '../../ui/fieldErrors'
import { useSubmitGuard } from '../../ui/submitGuard'
import { getProject } from '../projects/api'
import { listProjectItems } from '../projectItems/api'
import { planningClient, planningErrorMessage } from './api'
import { UnsavedLeaveBox } from '../../ui/navigation'
import { hasOneTimeState, settledState } from '../projectHome/routeOrigin'
import { useUnsavedNavigationGuard } from '../../ui/navigation'
import type { InspectionPlan, InspectionTask } from './api'

import './PlanningPage.css'
import { OfficeEvidencePage } from '../evidence/OfficeEvidencePage'
import { OfficeResultsPage } from '../results/OfficeResultsPage'
import { TaskResultSummary } from '../results/ResultBadges'
import { ConfirmationDialog } from './page/ConfirmationDialog'
import { DispatchBlockers } from './page/DispatchBlockers'
import { PlanActions } from './page/PlanActions'
import { PlanCreateForm } from './page/PlanCreateForm'
import { PlanList } from './page/PlanList'
import { PlanRenameForm } from './page/PlanRenameForm'
import { Notice } from '../../ui/Notice'
import { FieldInspectLink, TaskActions } from './page/TaskActions'
import { TaskAssigneeForm } from './page/TaskAssigneeForm'
import { TaskCancelDialog } from './page/TaskCancelDialog'
import { TaskCreateForm } from './page/TaskCreateForm'
import { TaskDetailInfo } from './page/TaskDetailInfo'
import { TaskItemsForm } from './page/TaskItemsForm'
import { TaskLocationForm } from './page/TaskLocationForm'
import { TaskNameForm } from './page/TaskNameForm'
import { TaskSummaryRow } from './page/TaskSummaryRow'
import {
  PLAN_CREATE_BINDINGS,
  READ_ONLY_NOTICE,
  TASK_CODE_MESSAGES,
  TASK_CREATE_BINDINGS,
  TASK_CREATE_CODE_FIELDS,
} from './page/planningFields'
import {
  officePhotoCapabilities,
  sameItemSet,
  showsAssigneeShortcut,
  suggestedTaskName,
  taskItemsSummary,
  taskTitle,
} from './page/planningHelpers'
import {
  canLoadAssignees as canLoadAssigneesFor,
  getPlanningPermissions,
} from './page/planningPermissions'
import type {
  AssigneeDraft,
  ConfirmationRequest,
  EditSection,
  FieldKey,
  ItemsDraft,
  LocationDraft,
  NameDraft,
  NoticeArea,
  PlanningNotice,
  PlanningPageClient,
  PlanningView,
  TaskFormKind,
} from './page/planningTypes'
import { usePlanningData } from './page/usePlanningData'
import { usePlanningFeedback } from './page/usePlanningFeedback'
import { usePlanningFocus } from './page/usePlanningFocus'
import { useTaskCreateDraft } from './page/useTaskCreateDraft'
import {
  clearTaskDraftHandoff,
  peekTaskDraftHandoff,
} from './taskDraftHandoff'

export type { PlanningPageClient }
// 照片授權規則已移到 page/planningHelpers；這裡保留原匯出位置，
// 既有的 import 與測試不必跟著改。
export { officePhotoCapabilities }

const defaultPlanningPageClient: PlanningPageClient = {
  ...planningClient,
  getProject,
  listProjectItems,
}

/**
 * 依 ADM-R17、IP-R02、IP-R10 呈現專案計畫與任務管理。
 * #727：依 ADM-R17、IP-R01 與 viewer 權限隱藏入口；後端仍覆核寫入。
 */
type PlanningPageProps = {
  client?: PlanningPageClient
  viewerPermissions?: string[]
  initialProjectId?: string
}
/** IP-R27：每個清單、詳情與表單都有可重新整理的網址。 */
export default function PlanningPage(props: PlanningPageProps) {
  const location = useLocation()
  const projectPart = encodeURIComponent(props.initialProjectId ?? '')
  const base = `/projects/${projectPart}/sheets/planning`
  const relative = location.pathname.replace(/\/$/, '').slice(base.length)
  const suffix = relative.split('/').filter(Boolean)
  const valid =
    location.pathname.startsWith(base) &&
    (suffix.length === 0 ||
      suffix.length === 1 ||
      (suffix.length === 3 && suffix[0] !== 'new' && suffix[1] === 'tasks') ||
      (suffix.length === 4 &&
        suffix[0] !== 'new' &&
        suffix[1] === 'tasks' &&
        suffix[2] !== 'new' &&
        suffix[3] === 'edit'))
  const planId = suffix[0] === 'new' ? '' : (suffix[0] ?? '')
  const taskId = suffix[2] === 'new' ? '' : (suffix[2] ?? '')
  const resultsTab =
    new URLSearchParams(location.search).get('tab') === 'results' &&
    suffix.length === 3 &&
    suffix[1] === 'tasks'
  const photosTab =
    new URLSearchParams(location.search).get('tab') === 'photos' &&
    suffix.length === 3 &&
    suffix[1] === 'tasks'
  const view: PlanningView =
    suffix[0] === 'new'
      ? 'plan-new'
      : suffix[3] === 'edit'
        ? 'task-edit'
        : taskId
          ? resultsTab
            ? 'task-results'
            : photosTab
              ? 'task-photos'
              : 'task'
          : suffix[2] === 'new'
            ? 'task-new'
            : planId
              ? 'plan'
              : 'list'
  const section = new URLSearchParams(location.search).get('section')
  const editSection: EditSection =
    section === 'items' || section === 'assignee' ? section : 'location'
  // IP-R29：畸形網址不代表有效資源，直接回 404，避免發出無效 API 請求。
  if (!valid) return <RouteNotFound />
  return (
    <PlanningContent
      key={props.initialProjectId}
      {...props}
      base={base}
      view={view}
      planId={planId}
      taskId={taskId}
      editSection={editSection}
    />
  )
}
/**
 * 規劃頁的狀態中樞：持有各表單草稿、對話框與寫入流程（`act`），
 * 並依網址對應的 `view` 組合 `page/` 底下的元件。
 * 狀態留在這裡是因為離頁防護、焦點交還與多個表單共用同一組 busy、
 * 錯誤與重載狀態；載入、回饋、焦點與權限判斷已拆到各自的 hook。
 */
function PlanningContent({
  client = defaultPlanningPageClient,
  initialProjectId = '',
  viewerPermissions,
  base,
  view,
  planId,
  taskId,
  editSection,
}: PlanningPageProps & {
  base: string
  view: PlanningView
  planId: string
  taskId: string
  editSection: EditSection
}) {
  const navigate = useNavigate()
  const location = useLocation()
  const navigationType = useNavigationType()
  const planPath = `${base}/${encodeURIComponent(planId)}`
  const taskUrl = (id: string) => `${planPath}/tasks/${encodeURIComponent(id)}`
  const taskPath = taskUrl(taskId)
  const taskColumns: DataColumn<InspectionTask>[] = [
    {
      key: 'task',
      label: '任務',
      render: (task) => <TaskSummaryRow task={task} to={taskUrl(task.id)} />,
    },
    {
      key: 'status',
      label: '狀態',
      render: (task) => <StatusBadge status={task.status} />,
    },
    {
      key: 'result',
      label: '結果摘要',
      render: (task) => <TaskResultSummary task={task} />,
    },
    {
      key: 'scope',
      label: '查核項目與地點',
      render: (task) => (
        <span className="planning-task-summary" id={`task-${task.id}-summary`}>
          {taskItemsSummary(task)}
          <br />
          {task.zone?.name ?? task.location_text ?? '未填地點'}
        </span>
      ),
    },
    {
      key: 'assignee',
      label: '建議指派',
      render: (task) => (
        <SuggestedAssignee
          person={task.assignee}
          status={task.status}
          archived={selectedPlanDetail?.archived ?? false}
          unassignedLabel="未指派"
        />
      ),
    },
  ]
  const [editReturnFocus, setEditReturnFocus] = useState(
    () => (location.state as { returnFocus?: string } | null)?.returnFocus,
  )

  function editTask(
    task: InspectionTask,
    section: EditSection,
    returnFocus?: string,
  ) {
    navigate(`${taskUrl(task.id)}/edit?section=${section}`, {
      state: {
        returnFocus:
          returnFocus ??
          {
            location: '修改地點',
            assignee: '修改建議指派',
            items: '修改查核項目',
          }[section],
      },
    })
  }
  const selectedPlanId = planId
  const pageContent = useRef<HTMLElement | null>(null)
  const feedback = usePlanningFeedback(pageContent)
  const {
    error,
    setError,
    errorContext,
    setErrorContext,
    errorMessage,
    setFieldError,
    setServerFieldErrors,
    setServerFieldFocus,
    notice,
    setNotice,
    setNoticeSource,
    clearFieldError,
    rejectBlank,
    noticeFor,
  } = feedback
  const createDraft = useTaskCreateDraft(view === 'task-new')
  const {
    taskItems,
    taskNameTouched,
    taskName,
    taskFormOpen,
    taskZoneId,
    taskLocation,
    assigneeId,
  } = createDraft
  const [busy, setBusy] = useState(false)
  const [resultDirty, setResultDirty] = useState(false)
  const [writeDenied, setReadOnly] = useState(false)
  const [returnFocus, setReturnFocus] = useState<string | undefined>(
    (location.state as { focusLabel?: string } | null)?.focusLabel,
  )
  const [reloadKey, setReloadKey] = useState(0)
  // 專案尚未載入時獨立重試，避免每次寫入後重載都重查專案。
  const [projectRetryKey, setProjectRetryKey] = useState(0)
  const [planName, setPlanName] = useState('')
  const [planDate, setPlanDate] = useState('')
  const [updatedPlanDate, setUpdatedPlanDate] = useState('')
  const [editingPlanName, setEditingPlanName] = useState(false)
  const [updatedPlanName, setUpdatedPlanName] = useState('')
  const [editingLocation, setEditingLocation] = useState<LocationDraft | null>(
    null,
  )
  const [editingName, setEditingName] = useState<NameDraft | null>(null)
  const [editingTaskItemsDraft, setEditingTaskItems] =
    useState<ItemsDraft | null>(null)

  const data = usePlanningData({
    client,
    initialProjectId,
    selectedPlanId,
    reloadKey,
    projectRetryKey,
    canLoadAssignees: canLoadAssigneesFor(viewerPermissions),
    taskItemsRef: createDraft.taskItemsRef,
    setTaskItems: createDraft.setTaskItems,
    setRemovedTaskItems: createDraft.setRemovedTaskItems,
    setError,
    setErrorContext,
  })
  const {
    projects,
    projectId,
    items,
    zones,
    plans,
    members,
    selectedPlan,
    selectedPlanData,
    selectedPlanDetail,
    requestPath,
    currentPlanFailure,
    setPlanFailure,
    planPending,
    loading,
    accessDenied,
    projectNotFound,
    zonesDenied,
    membersUnavailable,
    membersFailure,
    membersFailureText,
    retryingMembers,
    retryAssigneeListFrom,
  } = data
  // #1267：從「新增項目」帶來的項目，在新增任務表單載入後預先勾選。
  // 只在進入表單時套用一次（離開再進入會再套用），並保留到任務建立成功
  // 或使用者關掉提示為止：選錯計畫、離開表單再改選，預選才不會消失。
  const { setTaskItems } = createDraft
  const handoffApplied = useRef(false)
  const [, refreshHandoff] = useReducer((count: number) => count + 1, 0)
  useEffect(() => {
    if (view !== 'task-new') {
      handoffApplied.current = false
      return
    }
    if (loading || items.length === 0 || handoffApplied.current) return
    handoffApplied.current = true
    const ids = peekTaskDraftHandoff(initialProjectId)
    if (ids.length === 0) return
    const active = new Set(
      items.filter((item) => item.is_active !== false).map((item) => item.id),
    )
    const usable = ids.filter((id) => active.has(id))
    if (usable.length > 0) setTaskItems(usable)
  }, [view, loading, items, initialProjectId, setTaskItems])
  const permissions = getPlanningPermissions(
    viewerPermissions,
    writeDenied,
    selectedPlan?.status === 'ARCHIVED',
  )
  const {
    canCreatePlan,
    canManagePlan,
    canToggleArchive,
    canCreateTask,
    canManageTask,
    canAssignTask,
    canDispatchTask,
    readOnly,
  } = permissions
  // IP-R24：修改草稿時，只保留「伺服器目前仍有的」停用項目，裁掉剛新勾選、
  // 之後才被停用的項目（送出會回 inactive）。「原有」以重載後最新的計畫明細
  // 為準，和後端持鎖重讀的 old_ids 一致；明細尚未回來時先用開啟編輯器時的
  // 快照。項目清單載入失敗（items 為空）時不裁，避免誤清使用者的勾選。
  // 以衍生值呈現而不在 effect 內改 state，重載與明細到達的先後都會收斂。
  const editingTaskItems = useMemo(() => {
    const draft = editingTaskItemsDraft
    if (!draft || items.length === 0) return draft
    const activeIds = new Set(
      items.filter((item) => item.is_active !== false).map((item) => item.id),
    )
    const latest = selectedPlanDetail?.tasks?.find(
      (task) => task.id === draft.task.id,
    )
    const original = new Set(
      (latest ?? draft.task).items.map((item) => item.id),
    )
    const kept = draft.itemIds.filter(
      (id) => activeIds.has(id) || original.has(id),
    )
    return kept.length === draft.itemIds.length
      ? draft
      : { ...draft, itemIds: kept }
  }, [editingTaskItemsDraft, items, selectedPlanDetail])
  const [editingAssignee, setEditingAssignee] = useState<AssigneeDraft | null>(
    null,
  )
  const routeTask = selectedPlanDetail?.tasks?.find(
    (task) => task.id === taskId,
  )
  const [initializedEditor, setInitializedEditor] = useState(false)
  if (
    view === 'task-edit' &&
    routeTask &&
    !planPending &&
    !initializedEditor
  ) {
    setInitializedEditor(true)
    if (editSection === 'location')
      setEditingLocation({
        task: routeTask,
        zoneId: routeTask.zone_id ?? '',
        locationText: routeTask.location_text ?? '',
      })
    else if (editSection === 'assignee')
      setEditingAssignee({
        task: routeTask,
        assigneeId: routeTask.assignee_id ?? '',
      })
    else
      setEditingTaskItems({
        task: routeTask,
        itemIds: routeTask.items.map((item) => item.id),
      })
  }

  const [cancelTask, setCancelTask] = useState<InspectionTask | null>(null)
  const [cancelReason, setCancelReason] = useState('')
  const [confirmation, setConfirmation] = useState<ConfirmationRequest | null>(
    null,
  )
  const [discardingTaskForm, setDiscardingTaskForm] =
    useState<TaskFormKind | null>(null)
  const pendingTaskHeading = useRef('')
  // Enter 用 requestSubmit() 送出時不會被停用的按鈕擋住，所以連按兩次 Enter
  // 會送出兩次；用同步防護擋掉進行中的第二次送出。
  const guard = useSubmitGuard()
  const pathKey = `${location.pathname}:${location.search}`
  const [routeKey, setRouteKey] = useState(location.key)
  const [previousLocation, setPreviousLocation] = useState({
    key: location.key,
    path: pathKey,
  })
  if (location.key !== previousLocation.key) {
    setPreviousLocation({ key: location.key, path: pathKey })
    const consumesState =
      navigationType === 'REPLACE' && previousLocation.path === pathKey
    if (!consumesState) {
      // IP-R29：確認離頁後才捨棄舊草稿，避免換資源時沿用舊輸入；
      // 清除 flash state 不應再重設畫面。
      setRouteKey(location.key)
      setEditReturnFocus(
        (location.state as { returnFocus?: string } | null)?.returnFocus,
      )
      setReturnFocus(
        (location.state as { focusLabel?: string } | null)?.focusLabel,
      )
      setPlanName('')
      setPlanDate('')
      setUpdatedPlanDate('')
      setEditingPlanName(false)
      setUpdatedPlanName('')
      createDraft.resetFields()
      setDiscardingTaskForm(null)
      createDraft.setTaskFormOpen(view === 'task-new')
      setPlanFailure(null)
      setInitializedEditor(false)
      setEditingLocation(null)
      setEditingName(null)
      setEditingTaskItems(null)
      setEditingAssignee(null)
      setCancelTask(null)
      setCancelReason('')
      setConfirmation(null)
      setError('')
      setFieldError(null)
      setServerFieldErrors({})
      setServerFieldFocus(null)
      setNotice(
        (
          location.state as {
            planningNotice?: PlanningNotice
          } | null
        )?.planningNotice ?? null,
      )
    }
  }
  const focus = usePlanningFocus({
    pageContent,
    view,
    routeKey,
    taskId,
    returnFocus,
    notice,
    loading,
    planPending,
    selectedPlan,
    selectedPlanDetail,
    confirmation,
    cancelTask,
    taskFormOpen,
    editingLocation,
    editingName,
    editingTaskItems,
    editingAssignee,
    membersUnavailable,
  })
  const {
    confirmationTrigger,
    confirmationHeading,
    cancelTrigger,
    cancelHeading,
    locationTrigger,
    nameTrigger,
    taskItemsTrigger,
    assigneeTrigger,
    assigneeFormHeading,
    addTaskTrigger,
    restoreAddTaskFocus,
    pageHeading,
    selectedPlanHeading,
  } = focus
  // 只在表單值偏離原資料或有新輸入時攔截離頁，避免純瀏覽也被詢問。
  // 唯讀、無權限與找不到專案時，表單都已收起或整頁被取代，看不見的內容
  // 不該再攔住離頁（ADM-R28）。
  const hasPlanningChanges = Boolean(
    !readOnly &&
    !accessDenied &&
    currentPlanFailure?.kind !== 'forbidden' &&
    currentPlanFailure?.kind !== 'not-found' &&
    !projectNotFound &&
    (planName ||
      planDate ||
      (editingPlanName &&
        (updatedPlanName.trim() !== selectedPlan?.name ||
          updatedPlanDate !==
            (selectedPlan?.planned_completion_date ?? ''))) ||
      taskItems.length > 0 ||
      (taskNameTouched &&
        taskName.trim() !==
          suggestedTaskName(
            items,
            taskItems,
            zones,
            taskZoneId,
            taskLocation,
          )) ||
      taskZoneId ||
      taskLocation ||
      assigneeId ||
      (editingLocation &&
        (editingLocation.zoneId !== (editingLocation.task.zone_id ?? '') ||
          editingLocation.locationText !==
            (editingLocation.task.location_text ?? ''))) ||
      (editingName && editingName.name.trim() !== editingName.task.name) ||
      (editingTaskItems &&
        !sameItemSet(
          editingTaskItems.itemIds,
          editingTaskItems.task.items.map((item) => item.id),
        )) ||
      (editingAssignee &&
        editingAssignee.assigneeId !==
          (editingAssignee.task.assignee_id ?? '')) ||
      (cancelTask && cancelReason)),
  )
  // CMV-R19：結果可寫者不一定有規劃寫入權，草稿防護分開判斷。
  const hasUnsavedChanges = resultDirty || hasPlanningChanges
  const leaveGuard = useUnsavedNavigationGuard(hasUnsavedChanges)
  useEffect(() => {
    // 只清自己的一次性欄位，返回來源（全部專案）必須留著。
    if (!hasOneTimeState(location.state)) return
    leaveGuard.allowNavigation(() =>
      navigate(location.pathname + location.search + location.hash, {
        replace: true,
        state: settledState(location.state),
      }),
    )
  }, [
    location.state,
    location.pathname,
    location.search,
    location.hash,
    leaveGuard,
    navigate,
  ])

  const canEditPlan = Boolean(
    selectedPlan &&
    selectedPlan.status !== 'ARCHIVED' &&
    !selectedPlanDetail?.archived,
  )
  // 計畫封存或畫面唯讀時，任務上的所有修改入口（含阻擋說明的捷徑與
  // 修改表單）都不顯示；只留說明文字。
  const canModify = canEditPlan && !readOnly
  const suggestedName = suggestedTaskName(
    items,
    taskItems,
    zones,
    taskZoneId,
    taskLocation,
  )

  function openTaskItemsEditor(task: InspectionTask): void {
    editTask(task, 'items')
  }

  // 只有草稿的派出阻擋捷徑能取代下排指派入口，避免去重後無法指派。
  function assigneeShortcutFor(task: InspectionTask): boolean {
    return showsAssigneeShortcut(task, {
      canModify,
      canDispatchTask,
      canAssignTask,
    })
  }

  // 派出阻擋說明裡的欄位捷徑：清掉舊提示、登記觸發按鈕後導向修改頁。
  function openBlockerShortcut(
    event: MouseEvent<HTMLButtonElement>,
    task: InspectionTask,
    section: EditSection,
    label: string,
  ): void {
    clearFieldError()
    setNotice(null)
    if (section === 'items') {
      openTaskItemsEditor(task)
    } else {
      if (section === 'assignee') assigneeTrigger.current = event.currentTarget
      else locationTrigger.current = event.currentTarget
      editTask(task, section, label)
    }
  }

  function renderDispatchBlockers(task: InspectionTask) {
    return (
      <DispatchBlockers
        task={task}
        canModify={canModify}
        canDispatchTask={canDispatchTask}
        canAssignTask={canAssignTask}
        canManageTask={canManageTask}
        assigneeShortcut={assigneeShortcutFor(task)}
        onShortcut={openBlockerShortcut}
        onOpenItems={openTaskItemsEditor}
      />
    )
  }

  function startAssigneeEdit(
    task: InspectionTask,
    event: MouseEvent<HTMLButtonElement>,
  ): void {
    clearFieldError()
    setNotice(null)
    const trigger = event.currentTarget
    assigneeTrigger.current = trigger
    editTask(task, 'assignee', trigger.textContent?.trim())
  }

  function startLocationEdit(
    task: InspectionTask,
    event: MouseEvent<HTMLButtonElement>,
  ): void {
    clearFieldError()
    setNotice(null)
    locationTrigger.current = event.currentTarget
    editTask(task, 'location')
  }

  function startNameEdit(
    task: InspectionTask,
    event: MouseEvent<HTMLButtonElement>,
  ): void {
    clearFieldError()
    setNotice(null)
    nameTrigger.current = event.currentTarget
    setEditingName({
      task,
      name: task.name,
    })
  }

  function startTaskCancel(
    task: InspectionTask,
    event: MouseEvent<HTMLButtonElement>,
  ): void {
    setNotice(null)
    cancelTrigger.current = event.currentTarget
    setCancelTask(task)
  }

  function startPlanRename(): void {
    if (!selectedPlan) return
    setError('')
    setNotice(null)
    clearFieldError()
    setEditingPlanName(true)
    setUpdatedPlanName(selectedPlan.name)
    setUpdatedPlanDate(selectedPlan.planned_completion_date ?? '')
  }

  function confirm(options: ConfirmationRequest): void {
    setError('')
    setNotice(null)
    setErrorContext('dialog')
    confirmationTrigger.current = document.activeElement as HTMLElement
    setConfirmation(options)
  }

  function confirmArchiveToggle(): void {
    if (!selectedPlan) return
    confirm({
      title:
        selectedPlan.status === 'ARCHIVED'
          ? '恢復這個計畫？'
          : '封存這個計畫？',
      confirmLabel:
        selectedPlan.status === 'ARCHIVED' ? '確認恢復計畫' : '確認封存',
      details: (
        <p>
          {selectedPlan.status === 'ARCHIVED'
            ? '恢復計畫後依目前任務重算計畫狀態。'
            : '封存期間任務將唯讀；之後可恢復計畫。'}
        </p>
      ),
      action: () =>
        selectedPlan.status === 'ARCHIVED'
          ? client.unarchivePlan(selectedPlan.id)
          : client.archivePlan(selectedPlan.id),
      success: {
        area: 'plan-detail',
        text:
          selectedPlan.status === 'ARCHIVED' ? '已恢復計畫。' : '已封存計畫。',
      },
      danger: false,
    })
  }

  function closeDialogs(): void {
    setConfirmation(null)
    setCancelTask(null)
    setCancelReason('')
  }

  async function act(
    operation: () => Promise<unknown>,
    success: { area: NoticeArea; text: string },
    context?: string,
    bindings: readonly FieldErrorBinding[] = [],
    codeFields: Readonly<Record<string, FieldKey>> = {},
  ): Promise<boolean> {
    if (!guard.enter()) return false
    // UDS-R18：保留原始來源，等待資料重讀提交後再判斷是否已消失。
    const source = confirmation
      ? confirmationTrigger.current
      : cancelTask
        ? cancelTrigger.current
        : editingLocation
          ? locationTrigger.current
          : editingName
            ? nameTrigger.current
            : editingTaskItems
              ? taskItemsTrigger.current
              : editingAssignee
                ? assigneeTrigger.current
                : (document.activeElement as HTMLElement | null)
    setError('')
    setFieldError(null)
    setServerFieldErrors({})
    setServerFieldFocus(null)
    setNotice(null)
    setErrorContext(
      context ??
        (document.activeElement?.closest('[role="dialog"]')
          ? 'dialog'
          : (document.activeElement
              ?.closest('[data-error-context]')
              ?.getAttribute('data-error-context') ?? 'page')),
    )
    setBusy(true)
    try {
      await operation()
      setNoticeSource(source)
      setNotice(success)
      setConfirmation(null)
      setCancelTask(null)
      setCancelReason('')
      setEditingLocation(null)
      setEditingName(null)
      setEditingTaskItems(null)
      setEditingAssignee(null)
      setEditingPlanName(false)
      // 成功後各編輯表單都已收起，沒有東西可以再「確認捨棄」。
      setDiscardingTaskForm(null)
      setReloadKey((key) => key + 1)
      if (view === 'task' && success.text === '已刪除草稿任務。') {
        leaveGuard.allowNavigation(() =>
          navigate(planPath, {
            replace: true,
            state: { planningNotice: { ...success, focusResult: true } },
          }),
        )
      }
      if (view === 'task-edit') {
        leaveGuard.allowNavigation(() =>
          navigate(taskPath, {
            replace: true,
            state: { planningNotice: { ...success, focusResult: true } },
          }),
        )
      }
      return true
    } catch (caught) {
      if (isForbidden(caught)) {
        setReadOnly(true)
        setErrorContext('page')
        // 唯讀後改名表單與取消對話框都不再提供，一併收起；取消對話框裡的
        // 錯誤訊息改顯示在頁面上，避免使用者看不到被拒絕的原因。
        setEditingPlanName(false)
        setEditingName(null)
        if (cancelTask) {
          setCancelTask(null)
          setCancelReason('')
          setErrorContext('page')
        }
      }
      const codeField =
        caught instanceof HttpError && caught.code
          ? codeFields[caught.code]
          : undefined
      if (
        caught instanceof HttpError &&
        caught.code === 'project_inspection_item.inactive'
      ) {
        // IP-R24：項目在送出前被停用；沿用重載裁除機制自動更新清單，
        // 不要求使用者手動重新載入，也不清其他欄位的輸入與錯誤。
        setReloadKey((key) => key + 1)
      }
      if (codeField && caught instanceof HttpError && caught.code) {
        setServerFieldErrors({
          [codeField]:
            TASK_CODE_MESSAGES[caught.code] ?? planningErrorMessage(caught),
        })
        setServerFieldFocus(codeField)
        setError('')
      } else if (
        caught instanceof HttpError &&
        caught.status === 422 &&
        caught.fields?.length
      ) {
        // 未知 pointer 不猜欄位，留在一般錯誤區供使用者辨識伺服器訊息。
        const mapped = mapFieldErrors(caught.fields, bindings)
        const messages = Object.fromEntries(
          Object.entries(mapped.errors).map(([key, code]) => [
            key,
            fieldErrorMessage(code),
          ]),
        ) as Partial<Record<FieldKey, string>>
        setServerFieldErrors(messages)
        const firstField = Object.keys(messages)[0] as FieldKey | undefined
        setServerFieldFocus(firstField ?? null)
        setError(mapped.unmatched.length ? planningErrorMessage(caught) : '')
      } else {
        setServerFieldErrors({})
        setError(planningErrorMessage(caught))
      }
      return false
    } finally {
      guard.leave()
      setBusy(false)
    }
  }

  async function createPlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (rejectBlank('plan-name', !planName.trim())) return
    let createdPlan: InspectionPlan | undefined
    const created = await act(
      async () => {
        createdPlan = await client.createPlan(projectId, {
          name: planName,
          ...(planDate ? { planned_completion_date: planDate } : {}),
        })
      },
      { area: 'plan-detail', text: '已新增查核計畫，接著新增查核任務。' },
      'plan-create',
      PLAN_CREATE_BINDINGS,
    )
    if (created && createdPlan) {
      setPlanName('')
      setPlanDate('')
      const destination = `${base}/${encodeURIComponent(createdPlan.id)}`
      // #1267：從新增項目一路帶過來時，直接接回任務表單，不讓使用者自己找路。
      const continueToTask =
        canCreateTask && peekTaskDraftHandoff(initialProjectId).length > 0
      leaveGuard.allowNavigation(() =>
        navigate(continueToTask ? `${destination}/tasks/new` : destination, {
          replace: true,
          state: {
            planningNotice: {
              area: 'plan-detail',
              text: '已新增查核計畫，接著新增查核任務。',
              focusResult: true,
            },
          },
        }),
      )
    }
  }

  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedPlan) return
    // IP-R02 要求 Task 選專案既有項目；空選取先在欄旁提示並聚焦。
    if (rejectBlank('task-items', taskItems.length === 0)) return
    if (
      rejectBlank(
        'task-name',
        !(taskNameTouched ? taskName : suggestedName).trim(),
      )
    ) {
      return
    }
    if (
      rejectBlank('task-zone', zones.length > 0 && !zonesDenied && !taskZoneId)
    ) {
      return
    }
    const created = await act(
      async () => {
        const task = await client.createTask(selectedPlan.id, {
          name: taskNameTouched ? taskName : suggestedName,
          item_ids: taskItems,
          suggested_assignee_id: assigneeId || null,
          zone_id: zones.length ? taskZoneId || null : null,
          location_text: taskLocation.trim() || null,
        })
        pendingTaskHeading.current = task.id
      },
      { area: 'tasks', text: '已新增草稿查核任務，派出後現場才看得到。' },
      'task',
      TASK_CREATE_BINDINGS,
      TASK_CREATE_CODE_FIELDS,
    )
    if (created) {
      // 任務建立成功，預選的任務才算用掉。
      clearTaskDraftHandoff()
      resetTaskForm()
      leaveGuard.allowNavigation(() =>
        navigate(taskUrl(pendingTaskHeading.current), {
          replace: true,
          state: {
            planningNotice: {
              area: 'tasks',
              text: '已新增草稿查核任務，派出後現場才看得到。',
              focusResult: true,
            },
          },
        }),
      )
    }
  }

  function resetTaskForm(): void {
    createDraft.setTaskFormOpen(false)
    createDraft.resetFields()
    setDiscardingTaskForm(null)
  }

  // ADM-R38：只有欄位偏離原值時才確認，避免取消未修改的表單多一步。
  function requestTaskFormCancel(
    kind: 'location' | 'assignee' | 'items' | 'name' | 'new-task',
  ): void {
    const changed =
      kind === 'new-task'
        ? Boolean(taskItems.length) ||
          taskNameTouched ||
          Boolean(taskZoneId || taskLocation || assigneeId)
        : kind === 'items'
          ? Boolean(
              editingTaskItems &&
              !sameItemSet(
                editingTaskItems.itemIds,
                editingTaskItems.task.items.map((item) => item.id),
              ),
            )
          : kind === 'location'
            ? Boolean(
                editingLocation &&
                (editingLocation.zoneId !==
                  (editingLocation.task.zone_id ?? '') ||
                  editingLocation.locationText !==
                    (editingLocation.task.location_text ?? '')),
              )
            : kind === 'name'
              ? Boolean(
                  editingName &&
                  editingName.name.trim() !== editingName.task.name,
                )
              : Boolean(
                  editingAssignee &&
                  editingAssignee.assigneeId !==
                    (editingAssignee.task.assignee_id ?? ''),
                )
    if (changed) {
      setDiscardingTaskForm(kind)
      return
    }
    closeTaskForm(kind)
  }

  // 依 kind 只收起對應的表單，不得牽動其他表單的狀態。
  function closeTaskForm(
    kind: 'location' | 'assignee' | 'items' | 'name' | 'new-task',
  ): void {
    if (kind === 'location') setEditingLocation(null)
    else if (kind === 'name') setEditingName(null)
    else if (kind === 'items') setEditingTaskItems(null)
    else if (kind === 'assignee') setEditingAssignee(null)
    else {
      restoreAddTaskFocus.current = true
      resetTaskForm()
    }
    setDiscardingTaskForm(null)
    if (kind === 'new-task') {
      leaveGuard.allowNavigation(() =>
        navigate(planPath, { state: { focusLabel: '＋ 新增任務' } }),
      )
    } else if (kind !== 'name') {
      leaveGuard.allowNavigation(() =>
        navigate(taskPath, {
          state: {
            focusLabel:
              editReturnFocus ??
              {
                location: '修改地點',
                assignee: '修改建議指派',
                items: '修改查核項目',
              }[editSection],
          },
        }),
      )
    }
  }

  // ADM-R38：確認捨棄後才清除編輯狀態，繼續編輯則不碰原輸入。
  function discardTaskForm(): void {
    if (discardingTaskForm) closeTaskForm(discardingTaskForm)
  }

  function openTaskCreate(): void {
    clearFieldError()
    setError('')
    setNotice(null)
    navigate(`${planPath}/tasks/new`)
  }

  const readDenied = accessDenied || currentPlanFailure?.kind === 'forbidden'
  const formView =
    view === 'plan-new' || view === 'task-new' || view === 'task-edit'
  if (readDenied && !formView) {
    return <AccessDeniedPage headingLevel={2} />
  }

  if (projectNotFound) {
    return (
      <section>
        <h2>找不到專案</h2>
        <p className="notice notice-error" role="alert">
          網址中的專案不存在或已刪除。
        </p>
        <Link className="btn" to="/projects">
          返回我的專案
        </Link>
      </section>
    )
  }

  const formDenied =
    (view === 'plan-new' && !canCreatePlan) ||
    (view === 'task-new' && !canCreateTask) ||
    (view === 'task-edit' &&
      !(editSection === 'assignee' ? canAssignTask : canManageTask))
  if ((formDenied && !writeDenied) || (formView && readDenied))
    return (
      <section>
        <h2>無權限</h2>
        <p className="notice notice-info" role="status">
          你沒有使用這個頁面的權限
        </p>
        <Link className="btn" to={base}>
          返回計畫清單
        </Link>
      </section>
    )
  if (
    currentPlanFailure?.kind === 'not-found' ||
    (!planPending &&
      selectedPlanDetail &&
      selectedPlanDetail.project_id !== initialProjectId)
  ) {
    return (
      <section>
        <h2>找不到計畫</h2>
        <Link className="btn" to={base}>
          返回計畫清單
        </Link>
      </section>
    )
  }
  if (
    selectedPlanDetail &&
    taskId &&
    !routeTask &&
    !planPending &&
    !currentPlanFailure
  ) {
    return (
      <section>
        <h2>找不到任務</h2>
        <Link className="btn" to={planPath}>
          返回計畫詳情
        </Link>
      </section>
    )
  }
  if (
    (view === 'task-edit' || view === 'task-new') &&
    selectedPlan &&
    (selectedPlan.status === 'ARCHIVED' ||
      (routeTask &&
        (!['DRAFT', 'PENDING', 'IN_PROGRESS'].includes(routeTask.status) ||
          (editSection === 'items' && routeTask.status !== 'DRAFT'))))
  ) {
    return (
      <section>
        <h2>目前無法修改</h2>
        <p>計畫已封存或任務狀態不允許此操作。</p>
        <Link className="btn" to={taskId ? taskPath : planPath}>
          返回詳情
        </Link>
      </section>
    )
  }

  if (view === 'task-results' && routeTask && selectedPlanDetail) {
    // Admin 的 undefined 哨兵由 ProjectPlanningRoute 明確傳入；
    // 一般成員在外層模組檢查後，仍須逐一檢查專案動作（CMV-R16）。
    const allowed = (code: string) =>
      viewerPermissions === undefined || viewerPermissions.includes(code)
    return (
      <>
        <PlanningTaskTabs
          active="results"
          taskPath={taskPath}
          showResults={allowed('inspection_result.read')}
          showPhotos={routeTask.status !== 'DRAFT'}
        />
        <OfficeResultsPage
          task={{
            ...routeTask,
            plan: {
              ...routeTask.plan,
              archived: selectedPlanDetail.archived || routeTask.plan.archived,
            },
          }}
          projectName={
            projects.find((project) => project.id === initialProjectId)
              ?.name ?? ''
          }
          taskPath={taskPath}
          navigationGuard={leaveGuard}
          onDirtyChange={setResultDirty}
          canRead={allowed('inspection_result.read')}
          canFollowUp={allowed('inspection_result.follow_up')}
          canCorrect={allowed('inspection_task.correct')}
          canReadHistory={allowed('inspection_result.read_history')}
          canReadPhotos={allowed('evidence.read')}
        />
      </>
    )
  }

  if (view === 'task-photos' && routeTask && selectedPlanDetail) {
    const planArchived = selectedPlanDetail.archived || routeTask.plan.archived
    const photoCapabilities = officePhotoCapabilities(
      routeTask.status,
      planArchived,
      viewerPermissions === undefined ||
        viewerPermissions.includes('evidence.manage'),
    )
    return (
      <>
        <PlanningTaskTabs
          active="photos"
          taskPath={taskPath}
          showResults={
            viewerPermissions === undefined ||
            viewerPermissions.includes('inspection_result.read')
          }
          showPhotos
        />
        <OfficeEvidencePage
          canEdit={photoCapabilities.canEdit}
          canDelete={photoCapabilities.canDelete}
          canReadHistory={
            viewerPermissions === undefined ||
            viewerPermissions.includes('evidence.read_history')
          }
          taskStatus={routeTask.status}
          planArchived={planArchived}
          items={routeTask.items}
          planId={planId}
          projectId={initialProjectId}
          taskId={taskId}
          taskName={taskTitle(routeTask)}
        />
      </>
    )
  }

  return (
    <section
      className="planning-page"
      aria-labelledby={
        view === 'task' && routeTask
          ? `task-${routeTask.id}-heading`
          : 'planning-heading'
      }
      ref={pageContent}
    >
      {view !== 'list' && (
        <BackLink
          to={
            view === 'plan-new' || view === 'plan'
              ? base
              : view === 'task-edit'
                ? taskPath
                : planPath
          }
        >
          {view === 'plan-new' || view === 'plan'
            ? '返回計畫清單'
            : view === 'task-edit'
              ? '返回任務詳情'
              : '返回計畫詳情'}
        </BackLink>
      )}
      {view !== 'task' && (
        <h2
          id="planning-heading"
          ref={(node) => {
            pageHeading.current = node
            selectedPlanHeading.current = view === 'plan' ? node : null
            assigneeFormHeading.current =
              view === 'task-edit' && editSection === 'assignee' ? node : null
          }}
          tabIndex={-1}
        >
          {view === 'plan-new'
            ? '新增查核計畫'
            : view === 'task-new'
              ? '新增任務'
              : view === 'task-edit'
                ? `${
                    {
                      location: '修改地點',
                      assignee: routeTask?.assignee_id
                        ? '修改建議指派'
                        : '指定建議指派人',
                      items: '修改查核項目',
                    }[editSection]
                  }｜${routeTask?.name ?? '載入中…'}`
                : view === 'plan'
                  ? (selectedPlanDetail?.name ?? '載入中…')
                  : '查核計畫'}
        </h2>
      )}
      {(view === 'list' || view === 'plan') && (
        <p>計畫的狀態會跟著任務自動更新；任務派出後，現場才看得到。</p>
      )}
      {(view === 'task-new' || view === 'task-edit') && selectedPlan && (
        <p>
          {selectedPlan.name}
          {routeTask ? `／${routeTask.name}` : ''}
        </p>
      )}
      {view !== 'plan-new' && <UnsavedLeaveBox guard={leaveGuard} />}
      {projects[0] && (view === 'list' || view === 'plan') && (
        <p>專案：{projects[0].name}</p>
      )}
      {readOnly && !(view === 'plan' && selectedPlanDetail) && (
        <p className="notice notice-info" role="status">
          {READ_ONLY_NOTICE}
        </p>
      )}
      {((error && errorContext === 'page') ||
        currentPlanFailure?.kind === 'error') && (
        <div>
          <p ref={errorMessage} role="alert" tabIndex={-1}>
            {currentPlanFailure?.kind === 'error'
              ? currentPlanFailure.message
              : error}
          </p>
          <button
            type="button"
            disabled={planPending || (loading && !currentPlanFailure)}
            onClick={() => {
              if (!projectId) setProjectRetryKey((key) => key + 1)
              else setReloadKey((key) => key + 1)
            }}
          >
            重新載入
          </button>
        </div>
      )}
      {loading || planPending ? <p>載入中…</p> : null}

      {projects.length > 0 && (
        <>
          {(view === 'list' || view === 'plan-new') && (
            <section
              aria-labelledby={
                view === 'list' ? 'plans-heading' : 'planning-heading'
              }
            >
              {view === 'list' && <h2 id="plans-heading">查核計畫</h2>}
              {noticeFor('plans')}
              {view === 'list' &&
                canCreateTask &&
                (() => {
                  const wanted = peekTaskDraftHandoff(initialProjectId)
                  const titles = items
                    .filter((item) => wanted.includes(item.id))
                    .map((item) => item.title)
                  return titles.length > 0 ? (
                    <Notice variant="info" autoReveal={false}>
                      要用「{titles.join('」「')}
                      」建立任務：請先選一個計畫，進入後按「＋ 新增任務」，
                      項目會先幫你勾好。{' '}
                      <button
                        onClick={() => {
                          clearTaskDraftHandoff()
                          refreshHandoff()
                        }}
                        type="button"
                      >
                        不用了，關閉提示
                      </button>
                    </Notice>
                  ) : null
                })()}
              {view === 'list' && (
                <PlanList
                  base={base}
                  plans={plans}
                  canCreatePlan={canCreatePlan}
                />
              )}
              {view === 'plan-new' && !readOnly && canCreatePlan && (
                <PlanCreateForm
                  planName={planName}
                  planDate={planDate}
                  onPlanNameChange={setPlanName}
                  onPlanDateChange={setPlanDate}
                  busy={busy}
                  feedback={feedback}
                  onSubmit={(event) => void createPlan(event)}
                  onCancel={() => navigate(base)}
                  confirming={leaveGuard.pending}
                  leaveGuard={leaveGuard}
                />
              )}
            </section>
          )}

          {view !== 'list' &&
            view !== 'plan-new' &&
            selectedPlan &&
            selectedPlanDetail && (
              <section
                hidden={planPending}
                aria-labelledby={
                  view === 'task' && routeTask
                    ? `task-${routeTask.id}-heading`
                    : 'planning-heading'
                }
              >
                {view === 'plan' && (
                  <p>
                    計畫狀態：
                    <StatusBadge status={selectedPlanDetail.status} />
                  </p>
                )}
                {/* IP-R01：封存時只有取消封存可用；未封存時排除建立別的
                    計畫與取消封存，避免把不適用的權限當成此計畫可用操作。
                    合併封存與權限說明，避免兩個提示框上下重複。 */}
                {selectedPlanDetail.status === 'ARCHIVED' ? (
                  <p className="notice notice-info" role="status">
                    {view === 'plan' && !canToggleArchive
                      ? '這個計畫已封存。你沒有恢復計畫的權限，如需恢復計畫，請洽有權限的專案管理者。'
                      : '計畫已封存。恢復計畫後才能新增、修改或派出任務。'}
                  </p>
                ) : (
                  view === 'plan' &&
                  !permissions.hasPlanOperation && (
                    <p className="notice notice-info" role="status">
                      你目前沒有可以對這個計畫執行的操作。
                    </p>
                  )
                )}
                {noticeFor('plan-detail')}
                {view === 'plan' && (
                  <p>
                    預定查完日：
                    {selectedPlan.planned_completion_date ?? '未設日期'}
                  </p>
                )}
                {view === 'plan' &&
                  !readOnly &&
                  (canManagePlan || canToggleArchive) && (
                    <PlanActions
                      plan={selectedPlan}
                      busy={busy}
                      canManagePlan={canManagePlan}
                      canToggleArchive={canToggleArchive}
                      onRename={startPlanRename}
                      onToggleArchive={confirmArchiveToggle}
                    />
                  )}
                {editingPlanName &&
                  canManagePlan &&
                  !readOnly &&
                  selectedPlan.status !== 'ARCHIVED' && (
                    <PlanRenameForm
                      plan={selectedPlan}
                      name={updatedPlanName}
                      date={updatedPlanDate}
                      onNameChange={setUpdatedPlanName}
                      onDateChange={setUpdatedPlanDate}
                      busy={busy}
                      client={client}
                      act={act}
                      feedback={feedback}
                      confirming={leaveGuard.pending}
                      onCancel={() => {
                        setEditingPlanName(false)
                        clearFieldError('plan-rename')
                      }}
                    />
                  )}

                {view === 'plan' && (
                  <div className="planning-section-title">
                    <h3>任務</h3>
                    {canModify &&
                      canCreateTask &&
                      !taskFormOpen &&
                      (selectedPlanDetail.tasks ?? []).length > 0 && (
                        <button
                          className={
                            editingPlanName ? undefined : 'btn-primary'
                          }
                          disabled={busy}
                          onClick={openTaskCreate}
                          ref={addTaskTrigger}
                          type="button"
                        >
                          ＋ 新增任務
                        </button>
                      )}
                  </div>
                )}
                {noticeFor('tasks')}
                {view === 'plan' &&
                  !planPending &&
                  (selectedPlanDetail.tasks ?? []).length === 0 && (
                    <EmptyState
                      kind="empty"
                      subject="任務"
                      headingLevel={4}
                      description="新增任務後，現場人員才能開始查核。"
                      actionRef={
                        canModify && canCreateTask && !editingPlanName
                          ? addTaskTrigger
                          : undefined
                      }
                      action={
                        canModify && canCreateTask && !editingPlanName
                          ? {
                              label: '＋ 新增任務',
                              onClick: openTaskCreate,
                            }
                          : undefined
                      }
                    />
                  )}
                {view === 'plan' &&
                  (selectedPlanDetail.tasks ?? []).length > 0 && (
                    <DataTable
                      label="計畫任務"
                      rows={selectedPlanDetail.tasks ?? []}
                      columns={taskColumns}
                      rowKey={(task) => task.id}
                      className="planning-task-table"
                    />
                  )}
                {view === 'task' && routeTask && (
                  <PlanningTaskTabs
                    active="task"
                    taskPath={taskPath}
                    showResults={
                      viewerPermissions === undefined ||
                      viewerPermissions.includes('inspection_result.read')
                    }
                    showPhotos={routeTask.status !== 'DRAFT'}
                  />
                )}
                {view !== 'plan' && (
                  <ul className="planning-task-list" role="list">
                    {(view === 'task-new'
                      ? []
                      : (selectedPlanDetail.tasks ?? []).filter(
                          (task) => task.id === taskId,
                        )
                    ).map((task) => (
                      <li key={task.id}>
                        <article>
                          <>
                            <TaskDetailInfo
                              task={task}
                              view={view}
                              editSection={editSection}
                              planName={selectedPlanDetail.name}
                              plannedCompletionDate={
                                selectedPlan.planned_completion_date ?? null
                              }
                              planPath={planPath}
                              planArchived={selectedPlanDetail.archived}
                              headingRef={pageHeading}
                              readOnlyBlockers={
                                ((view === 'task-edit' && readOnly) ||
                                  (view === 'task' && !canModify)) &&
                                renderDispatchBlockers(task)
                              }
                            />
                            {view === 'task' && (
                              <FieldInspectLink
                                task={task}
                                planArchived={selectedPlanDetail.archived}
                                canInspect={
                                  viewerPermissions === undefined ||
                                  viewerPermissions.includes(
                                    'inspection_task.inspect',
                                  )
                                }
                              />
                            )}
                            {view === 'task' &&
                              canModify &&
                              renderDispatchBlockers(task)}
                            {view === 'task' && canModify && (
                              <TaskActions
                                task={task}
                                planArchived={selectedPlanDetail.archived}
                                busy={busy}
                                client={client}
                                can={permissions}
                                assigneeShortcut={assigneeShortcutFor(task)}
                                nameEditing={Boolean(editingName)}
                                itemsTriggerRef={taskItemsTrigger}
                                confirm={confirm}
                                onEditAssignee={startAssigneeEdit}
                                onEditLocation={startLocationEdit}
                                onEditItems={openTaskItemsEditor}
                                onEditName={startNameEdit}
                                onCancelTask={startTaskCancel}
                              />
                            )}
                            {canModify &&
                              canManageTask &&
                              editingName?.task.id === task.id && (
                                <TaskNameForm
                                  draft={editingName}
                                  onChange={setEditingName}
                                  busy={busy}
                                  client={client}
                                  act={act}
                                  feedback={feedback}
                                  confirming={leaveGuard.pending}
                                  discarding={discardingTaskForm === 'name'}
                                  onKeepEditing={() =>
                                    setDiscardingTaskForm(null)
                                  }
                                  onDiscard={discardTaskForm}
                                  onCancel={() =>
                                    requestTaskFormCancel('name')
                                  }
                                />
                              )}
                            {canModify &&
                              canManageTask &&
                              editingTaskItems?.task.id === task.id && (
                                <TaskItemsForm
                                  draft={editingTaskItems}
                                  onChange={setEditingTaskItems}
                                  items={items}
                                  planTasks={selectedPlanDetail.tasks ?? []}
                                  busy={busy}
                                  client={client}
                                  act={act}
                                  feedback={feedback}
                                  confirming={leaveGuard.pending}
                                  discarding={discardingTaskForm === 'items'}
                                  onKeepEditing={() =>
                                    setDiscardingTaskForm(null)
                                  }
                                  onDiscard={discardTaskForm}
                                  onCancel={() =>
                                    requestTaskFormCancel('items')
                                  }
                                />
                              )}
                            {canModify &&
                              canManageTask &&
                              editingLocation?.task.id === task.id && (
                                <TaskLocationForm
                                  draft={editingLocation}
                                  onChange={setEditingLocation}
                                  zones={zones}
                                  zonesDenied={zonesDenied}
                                  busy={busy}
                                  client={client}
                                  act={act}
                                  feedback={feedback}
                                  confirming={leaveGuard.pending}
                                  discarding={
                                    discardingTaskForm === 'location'
                                  }
                                  onKeepEditing={() =>
                                    setDiscardingTaskForm(null)
                                  }
                                  onDiscard={discardTaskForm}
                                  onCancel={() =>
                                    requestTaskFormCancel('location')
                                  }
                                />
                              )}
                            {canModify &&
                              canAssignTask &&
                              editingAssignee?.task.id === task.id && (
                                <TaskAssigneeForm
                                  draft={editingAssignee}
                                  onChange={setEditingAssignee}
                                  members={members}
                                  membersUnavailable={membersUnavailable}
                                  membersFailure={membersFailure}
                                  membersFailureText={membersFailureText}
                                  retryingMembers={retryingMembers}
                                  onRetry={retryAssigneeListFrom}
                                  busy={busy}
                                  client={client}
                                  act={act}
                                  feedback={feedback}
                                  confirming={leaveGuard.pending}
                                  discarding={
                                    discardingTaskForm === 'assignee'
                                  }
                                  onKeepEditing={() =>
                                    setDiscardingTaskForm(null)
                                  }
                                  onDiscard={discardTaskForm}
                                  onCancel={() =>
                                    requestTaskFormCancel('assignee')
                                  }
                                />
                              )}
                          </>
                        </article>
                      </li>
                    ))}
                  </ul>
                )}

                {canModify &&
                  canCreateTask &&
                  taskFormOpen &&
                  selectedPlanData?.path === requestPath && (
                    <TaskCreateForm
                      draft={createDraft}
                      suggestedName={suggestedName}
                      items={items}
                      loading={loading}
                      planTasks={selectedPlanDetail.tasks ?? []}
                      zones={zones}
                      zonesDenied={zonesDenied}
                      members={members}
                      membersUnavailable={membersUnavailable}
                      membersFailure={membersFailure}
                      membersFailureText={membersFailureText}
                      retryingMembers={retryingMembers}
                      onRetry={retryAssigneeListFrom}
                      busy={busy}
                      feedback={feedback}
                      onSubmit={(event) => void createTask(event)}
                      onCancel={() => requestTaskFormCancel('new-task')}
                      discarding={discardingTaskForm === 'new-task'}
                      onKeepEditing={() => setDiscardingTaskForm(null)}
                      onDiscard={discardTaskForm}
                      confirming={leaveGuard.pending}
                    />
                  )}
              </section>
            )}
        </>
      )}
      {cancelTask &&
        (viewerPermissions === undefined ||
          viewerPermissions.includes('inspection_task.cancel')) && (
          <TaskCancelDialog
            task={cancelTask}
            reason={cancelReason}
            onReasonChange={setCancelReason}
            busy={busy}
            client={client}
            act={act}
            feedback={feedback}
            headingRef={cancelHeading}
            onClose={closeDialogs}
          />
        )}

      {confirmation && (
        <ConfirmationDialog
          confirmation={confirmation}
          busy={busy}
          readOnly={readOnly}
          act={act}
          feedback={feedback}
          headingRef={confirmationHeading}
          onClose={closeDialogs}
        />
      )}
    </section>
  )
}
