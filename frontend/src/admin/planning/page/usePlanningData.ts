import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react'
import { useLocation } from 'react-router'
import { collectPages, isForbidden, isNotFound } from '../../../http'
import type { Project } from '../../projects/api'
import type { ProjectItemData } from '../../projectItems/api'
import { planningErrorMessage } from '../api'
import type { InspectionPlan, ProjectZone, SuggestedAssignee } from '../api'
import { ASSIGNEE_LIST_UNAVAILABLE_NOTICE } from './planningFields'
import type { PlanningPageClient } from './planningTypes'

/** 選取計畫明細的讀取結果，連同請求當下的網址一併記錄。 */
type SelectedPlanData = {
  id: string
  requestKey: string
  path: string
  plan: InspectionPlan
}

/** 選取計畫明細讀取失敗的原因（僅對應當前請求有效）。 */
type PlanFailure = {
  requestKey: string
  kind: 'forbidden' | 'not-found' | 'error'
  message: string
}

/** {@link usePlanningData} 需要的輸入。 */
export type PlanningDataOptions = {
  client: PlanningPageClient
  initialProjectId: string
  selectedPlanId: string
  /** 寫入成功後遞增，觸發專案資料與計畫明細重載。 */
  reloadKey: number
  /** 專案尚未載入時獨立重試，避免每次寫入後重載都重查專案。 */
  projectRetryKey: number
  canLoadAssignees: boolean
  /** 重載完成時讀最新勾選，避免非同步請求保留較舊的選擇。 */
  taskItemsRef: RefObject<string[]>
  setTaskItems: Dispatch<SetStateAction<string[]>>
  setRemovedTaskItems: Dispatch<SetStateAction<string[]>>
  setError: (message: string) => void
  setErrorContext: (context: string) => void
}

/**
 * 負責規劃頁所有「讀取」：專案、查核項目、分區、成員名單、計畫清單與
 * 選取計畫的明細，以及成員名單失敗後的重試與焦點回復。
 * 拆在這裡是為了把非同步載入與競態防護（requestKey、assigneeRequest）
 * 與畫面狀態分開，主頁只拿結果；載入順序與原本一致，測試才不會變。
 */
export function usePlanningData({
  client,
  initialProjectId,
  selectedPlanId,
  reloadKey,
  projectRetryKey,
  canLoadAssignees,
  taskItemsRef,
  setTaskItems,
  setRemovedTaskItems,
  setError,
  setErrorContext,
}: PlanningDataOptions) {
  const location = useLocation()
  const [projects, setProjects] = useState<Pick<Project, 'id' | 'name'>[]>([])
  const [projectId, setProjectId] = useState('')
  const [items, setItems] = useState<ProjectItemData[]>([])
  const [zones, setZones] = useState<ProjectZone[]>([])
  const [members, setMembers] = useState<SuggestedAssignee[]>([])
  const [plans, setPlans] = useState<InspectionPlan[]>([])
  const [selectedPlanData, setSelectedPlanData] =
    useState<SelectedPlanData | null>(null)
  const selectedPlan =
    plans.find((plan) => plan.id === selectedPlanId) ??
    (selectedPlanData?.id === selectedPlanId &&
    selectedPlanData.plan.project_id === initialProjectId
      ? selectedPlanData.plan
      : null)
  const [loading, setLoading] = useState(true)
  const [accessDenied, setAccessDenied] = useState(false)
  const [projectNotFound, setProjectNotFound] = useState(false)
  const [zonesDenied, setZonesDenied] = useState(false)
  const [membersUnavailable, setMembersUnavailable] = useState(false)
  const [membersFailure, setMembersFailure] = useState<
    'forbidden' | 'temporary' | null
  >(null)
  const [retryingMembers, setRetryingMembers] = useState(false)
  const assigneeRequest = useRef(0)
  const retryFocusTarget = useRef<{
    projectId: string
    form: HTMLFormElement
    field: string
  } | null>(null)
  const wasRetryingMembers = useRef(false)

  const requestPath = location.pathname + location.search
  const planRequestKey =
    `${selectedPlanId}:${reloadKey}:` +
    `${location.pathname}:${location.search}`
  const [planFailure, setPlanFailure] = useState<PlanFailure | null>(null)
  const currentPlanFailure =
    planFailure?.requestKey === planRequestKey ? planFailure : null
  const planPending = Boolean(
    selectedPlanId &&
    selectedPlanData?.requestKey !== planRequestKey &&
    !currentPlanFailure,
  )
  useEffect(() => {
    if (!selectedPlanId) return
    let active = true
    void client.getPlan(selectedPlanId).then(
      (plan) => {
        if (active)
          setSelectedPlanData({
            id: selectedPlanId,
            requestKey: planRequestKey,
            path: requestPath,
            plan,
          })
      },
      (caught: unknown) => {
        if (active)
          setPlanFailure({
            requestKey: planRequestKey,
            kind: isForbidden(caught)
              ? 'forbidden'
              : isNotFound(caught)
                ? 'not-found'
                : 'error',
            message: planningErrorMessage(caught),
          })
      },
    )
    return () => {
      active = false
    }
  }, [client, selectedPlanId, planRequestKey, requestPath])
  const selectedPlanDetail =
    selectedPlanData?.id === selectedPlanId ? selectedPlanData.plan : null

  useEffect(() => {
    let active = true
    async function loadProjectRoute() {
      setLoading(true)
      setError('')
      setAccessDenied(false)
      setProjectNotFound(false)
      if (!initialProjectId) {
        setLoading(false)
        return
      }
      try {
        const project = await client.getProject(initialProjectId)
        if (active) {
          setProjects([project])
          setProjectId(initialProjectId)
        }
      } catch (caught) {
        if (!active) return
        if (isForbidden(caught)) {
          setAccessDenied(true)
        } else if (isNotFound(caught)) {
          setProjectNotFound(true)
        }
        setError(planningErrorMessage(caught))
        setLoading(false)
      }
    }
    void loadProjectRoute()
    return () => {
      active = false
    }
  }, [client, initialProjectId, projectRetryKey, setError])

  useEffect(() => {
    if (!projectId) return
    let active = true
    const requestId = ++assigneeRequest.current
    async function loadProjectData() {
      setLoading(true)
      setRetryingMembers(false)
      retryFocusTarget.current = null
      setError('')
      setErrorContext('page')
      setZonesDenied(false)
      setMembersUnavailable(false)
      setMembersFailure(null)
      const allPlans = () =>
        collectPages<InspectionPlan>((cursor) =>
          client.listPlans(projectId, cursor),
        )
      const results = await Promise.allSettled([
        client.listProjectItems(projectId),
        client.listProjectZones(projectId),
        canLoadAssignees
          ? client.listProjectAssignees(projectId)
          : Promise.resolve([]),
        allPlans(),
      ])
      if (active) {
        const [itemsResult, zonesResult, membersResult, plansResult] = results
        if (itemsResult.status === 'fulfilled') {
          const loaded = itemsResult.value
          // IP-R24：新增任務表單重載項目後，裁掉剛被停用的勾選並提示
          // 移除的名稱，避免送出已知會被拒絕的項目。
          const selected = taskItemsRef.current
          const activeIds = new Set(
            loaded
              .filter((item) => item.is_active !== false)
              .map((item) => item.id),
          )
          setRemovedTaskItems(
            loaded
              .filter(
                (item) =>
                  item.is_active === false && selected.includes(item.id),
              )
              .map((item) => item.title),
          )
          setTaskItems(selected.filter((id) => activeIds.has(id)))
          setItems(loaded)
        } else {
          setItems([])
          setError(planningErrorMessage(itemsResult.reason))
        }
        if (zonesResult.status === 'fulfilled') {
          setZones(zonesResult.value)
        } else {
          setZones([])
          if (isForbidden(zonesResult.reason)) {
            setZonesDenied(true)
          } else {
            setError(planningErrorMessage(zonesResult.reason))
          }
        }
        if (membersResult.status === 'fulfilled') {
          setMembers(membersResult.value)
        } else {
          // 名單是選填查詢；失敗時保留其他頁面操作與既有表單值。
          setMembers([])
          setMembersUnavailable(true)
          setMembersFailure(
            isForbidden(membersResult.reason) ? 'forbidden' : 'temporary',
          )
        }
        if (plansResult.status === 'fulfilled') {
          setPlans(plansResult.value)
        } else {
          setPlans([])
          if (isForbidden(plansResult.reason)) {
            setAccessDenied(true)
          } else {
            setError(planningErrorMessage(plansResult.reason))
          }
        }
        setLoading(false)
      }
    }
    void loadProjectData()
    return () => {
      active = false
      if (assigneeRequest.current === requestId) {
        assigneeRequest.current += 1
      }
    }
  }, [
    client,
    projectId,
    reloadKey,
    canLoadAssignees,
    taskItemsRef,
    setTaskItems,
    setRemovedTaskItems,
    setError,
    setErrorContext,
  ])

  async function retryAssigneeList(
    form: HTMLFormElement,
    field: string,
  ): Promise<void> {
    if (!projectId || retryingMembers) return
    const requestId = ++assigneeRequest.current
    retryFocusTarget.current = { projectId, form, field }
    setRetryingMembers(true)
    try {
      const result = await client.listProjectAssignees(projectId)
      if (assigneeRequest.current !== requestId) return
      setMembers(result)
      setMembersFailure(null)
      setMembersUnavailable(false)
    } catch (caught) {
      if (assigneeRequest.current !== requestId) return
      setMembersFailure(isForbidden(caught) ? 'forbidden' : 'temporary')
      setMembersUnavailable(true)
    } finally {
      if (assigneeRequest.current === requestId) setRetryingMembers(false)
    }
  }

  useEffect(() => {
    if (wasRetryingMembers.current && !retryingMembers) {
      const target = retryFocusTarget.current
      if (target?.projectId === projectId && target.form.isConnected) {
        const field = target.form.querySelector<HTMLElement>(
          `[data-field="${target.field}"]`,
        )
        const unavailable = target.form.querySelector<HTMLElement>(
          '.assignee-list-unavailable',
        )
        const focusTarget =
          field instanceof HTMLSelectElement && field.disabled
            ? unavailable
            : field instanceof HTMLFieldSetElement
              ? (field.querySelector<HTMLInputElement>(
                  'input[type="radio"]',
                ) ?? field)
              : field
        if (focusTarget?.isConnected) focusTarget.focus()
      }
      retryFocusTarget.current = null
    }
    wasRetryingMembers.current = retryingMembers
  }, [projectId, retryingMembers])

  function retryAssigneeListFrom(button: HTMLButtonElement, field: string) {
    const form = button.closest('form')
    const target = form?.querySelector(`[data-field="${field}"]`)
    const fallback = form?.querySelector('.assignee-list-unavailable')
    if (form && target && fallback) void retryAssigneeList(form, field)
  }

  const membersFailureText =
    membersFailure === 'forbidden'
      ? ASSIGNEE_LIST_UNAVAILABLE_NOTICE
      : membersFailure === 'temporary'
        ? '成員名單暫時載入失敗'
        : ''

  return {
    projects,
    projectId,
    items,
    zones,
    members,
    plans,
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
  }
}
