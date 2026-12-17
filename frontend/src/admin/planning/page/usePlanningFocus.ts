import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import type { InspectionPlan, InspectionTask } from '../api'
import type {
  AssigneeDraft,
  ConfirmationRequest,
  ItemsDraft,
  LocationDraft,
  NameDraft,
  PlanningNotice,
  PlanningView,
} from './planningTypes'

/** {@link usePlanningFocus} 需要的畫面狀態。 */
export type PlanningFocusOptions = {
  pageContent: RefObject<HTMLElement | null>
  view: PlanningView
  routeKey: string
  taskId: string
  returnFocus: string | undefined
  notice: PlanningNotice | null
  loading: boolean
  planPending: boolean
  selectedPlan: InspectionPlan | null
  selectedPlanDetail: InspectionPlan | null
  confirmation: ConfirmationRequest | null
  cancelTask: InspectionTask | null
  taskFormOpen: boolean
  editingLocation: LocationDraft | null
  editingName: NameDraft | null
  editingTaskItems: ItemsDraft | null
  editingAssignee: AssigneeDraft | null
  membersUnavailable: boolean
}

/**
 * 規劃頁的焦點管理（ADM-R38、IP-R29）：對話框開關、表單收起、導頁
 * 完成後各自把焦點交還給觸發的按鈕或標題，並在對話框開啟時讓其餘內容
 * inert。拆在這裡是因為這些 effect 只動 DOM 與 ref、不改資料狀態，
 * 集中後主頁只需把觸發按鈕的 ref 綁到畫面上。
 *
 * 回傳的 ref 由主頁與元件綁定：觸發按鈕登記自己，關閉時才能還焦點。
 */
export function usePlanningFocus({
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
}: PlanningFocusOptions) {
  const confirmationTrigger = useRef<HTMLElement | null>(null)
  const confirmationHeading = useRef<HTMLHeadingElement | null>(null)
  const cancelTrigger = useRef<HTMLElement | null>(null)
  const cancelHeading = useRef<HTMLHeadingElement | null>(null)
  const locationTrigger = useRef<HTMLButtonElement | null>(null)
  const nameTrigger = useRef<HTMLButtonElement | null>(null)
  const taskItemsTrigger = useRef<HTMLButtonElement | null>(null)
  const assigneeTrigger = useRef<HTMLButtonElement | null>(null)
  const assigneeFormHeading = useRef<HTMLHeadingElement | null>(null)
  const addTaskTrigger = useRef<HTMLButtonElement | null>(null)
  const restoreAddTaskFocus = useRef(false)
  const previousTaskFormOpen = useRef(false)
  const previousLocationEdit = useRef(false)
  const previousNameEdit = useRef(false)
  const previousTaskItemsEdit = useRef(false)
  const previousAssigneeEdit = useRef(false)
  const pageHeading = useRef<HTMLHeadingElement | null>(null)
  const selectedPlanHeading = useRef<HTMLHeadingElement | null>(null)
  const previousConfirmation = useRef(false)
  const previousCancelTask = useRef(false)
  const focusedTaskFormPath = useRef('')
  const dialogOpen = Boolean(confirmation || cancelTask)

  useLayoutEffect(() => {
    // 先解除 inert，再讓結果的 passive effect 承接焦點。
    const content = pageContent.current
    if (!content) return
    Array.from(content.children).forEach((child) => {
      const element = child as HTMLElement
      if (element.getAttribute('role') !== 'dialog') {
        element.inert = dialogOpen
        if (dialogOpen) element.setAttribute('inert', '')
        else element.removeAttribute('inert')
      }
    })
  }, [dialogOpen, pageContent])

  useEffect(() => {
    if (confirmation) confirmationHeading.current?.focus()
    else if (previousConfirmation.current) {
      if (confirmationTrigger.current?.isConnected) {
        confirmationTrigger.current.focus({ preventScroll: true })
      } else if (!notice) {
        pageHeading.current?.focus()
      }
      confirmationTrigger.current = null
    }
    previousConfirmation.current = Boolean(confirmation)
  }, [confirmation, notice])

  useEffect(() => {
    if (cancelTask) cancelHeading.current?.focus()
    else if (previousCancelTask.current) {
      if (cancelTrigger.current?.isConnected)
        cancelTrigger.current.focus({ preventScroll: true })
      else if (!notice) pageHeading.current?.focus()
      cancelTrigger.current = null
    }
    previousCancelTask.current = Boolean(cancelTask)
  }, [cancelTask, notice])

  useEffect(() => {
    if (
      !taskFormOpen ||
      view !== 'task-new' ||
      focusedTaskFormPath.current === routeKey
    )
      return
    const form = pageContent.current?.querySelector<HTMLElement>(
      '#task-creation-form',
    )
    const target = form?.querySelector<HTMLElement>('input, select, textarea')
    if (!target) return
    target.scrollIntoView?.({ block: 'center' })
    target.focus()
    focusedTaskFormPath.current = routeKey
  }, [
    taskFormOpen,
    view,
    routeKey,
    selectedPlanDetail,
    selectedPlan,
    pageContent,
  ])

  useEffect(() => {
    // 只有使用者取消或捨棄才把焦點還給「＋ 新增任務」；建立成功時焦點要
    // 去新任務，切換計畫時則沒有可還的對象。
    if (
      previousTaskFormOpen.current &&
      !taskFormOpen &&
      restoreAddTaskFocus.current
    ) {
      if (addTaskTrigger.current?.isConnected) {
        addTaskTrigger.current.focus()
      } else {
        pageHeading.current?.focus()
      }
    }
    if (!taskFormOpen) restoreAddTaskFocus.current = false
    previousTaskFormOpen.current = taskFormOpen
  }, [taskFormOpen])

  useEffect(() => {
    if (previousLocationEdit.current && !editingLocation) {
      // ADM-R38：收起原地表單後回到開啟它的按鈕，讓鍵盤使用者接續操作。
      if (locationTrigger.current?.isConnected) {
        locationTrigger.current.focus()
      } else {
        pageHeading.current?.focus()
      }
    }
    previousLocationEdit.current = Boolean(editingLocation)
  }, [editingLocation])

  useEffect(() => {
    if (previousNameEdit.current && !editingName) {
      if (nameTrigger.current?.isConnected) nameTrigger.current.focus()
      else pageHeading.current?.focus()
    }
    previousNameEdit.current = Boolean(editingName)
  }, [editingName])

  useEffect(() => {
    if (previousTaskItemsEdit.current && !editingTaskItems) {
      if (taskItemsTrigger.current?.isConnected) {
        taskItemsTrigger.current.focus()
      } else {
        pageHeading.current?.focus()
      }
    }
    if (!previousTaskItemsEdit.current && editingTaskItems) {
      pageContent.current
        ?.querySelector<HTMLElement>('[data-field="edit-task-items"]')
        ?.focus()
    }
    previousTaskItemsEdit.current = Boolean(editingTaskItems)
  }, [editingTaskItems, pageContent])

  useEffect(() => {
    if (previousAssigneeEdit.current && !editingAssignee) {
      // ADM-R38：取消或儲存建議指派後回到原按鈕，避免焦點落到文件頂端。
      if (assigneeTrigger.current?.isConnected) {
        assigneeTrigger.current.focus()
      } else {
        pageHeading.current?.focus()
      }
    }
    previousAssigneeEdit.current = Boolean(editingAssignee)
  }, [editingAssignee])

  useEffect(() => {
    // 名單失敗會停用下拉，焦點改放表單標題以免落到文件頂端。
    if (editingAssignee && membersUnavailable) {
      assigneeFormHeading.current?.focus()
    }
  }, [editingAssignee, membersUnavailable])

  // IP-R29：每次導頁完成才定位，資料重載不再搶走使用者或錯誤欄焦點。
  const loadedPlanId = selectedPlanDetail?.id
  const selectedId = selectedPlan?.id
  const focusedPage = useRef('')
  useEffect(() => {
    if (
      !loadedPlanId ||
      !selectedId ||
      loading ||
      planPending ||
      focusedPage.current === routeKey
    )
      return
    const focusLabel = returnFocus
    if (view === 'plan') {
      if (!notice)
        selectedPlanHeading.current?.scrollIntoView?.({ block: 'start' })
      if (notice?.focusResult) {
        focusedPage.current = routeKey
        return
      }
      if (focusLabel === '＋ 新增任務') addTaskTrigger.current?.focus()
      else selectedPlanHeading.current?.focus({ preventScroll: true })
    } else if (view === 'task') {
      const button = focusLabel
        ? Array.from(
            pageContent.current?.querySelectorAll('button') ?? [],
          ).find((node) => node.textContent?.trim().startsWith(focusLabel))
        : null
      const target =
        button ??
        pageContent.current?.querySelector<HTMLElement>(
          `[data-task-heading="${taskId}"]`,
        )
      if (!notice) target?.scrollIntoView?.({ block: 'start' })
      if (!notice?.focusResult) target?.focus({ preventScroll: true })
    } else return
    focusedPage.current = routeKey
  }, [
    loadedPlanId,
    selectedId,
    loading,
    view,
    routeKey,
    taskId,
    returnFocus,
    notice,
    planPending,
    pageContent,
  ])

  return {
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
  }
}
