import { clearValidControlError } from '../ui/fieldErrors'
import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type MutableRefObject,
} from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { isNotFound, RequestTimeoutError, request } from '../http'
import RouteNotFound from '../RouteNotFound'

import { useCurrentUser } from '../auth/useCurrentUser'
import { canManagePeople } from '../routes'
import {
  FormErrorSummary,
  FormField,
  FormGroup,
  SegmentedFilter,
} from '../components'
import AccessDeniedPage from '../components/layout/AccessDeniedPage'
import { Badge, StatusBadge } from '../ui/Badge'
import { ConfirmBox } from '../ui/ConfirmBox'
import { BatchActionBar } from '../ui/BatchActionBar'
import { Notice } from '../ui/Notice'
import { Form, FormError, FormSubmitButton } from '../ui/Form'
import { STATUS_BADGES, type BadgeStatus } from '../ui/statusBadge'
import { activeStatus } from '../ui/statusBadge'
import { useSubmitGuard } from '../ui/submitGuard'
import { UnsavedLeaveBox } from '../ui/navigation'
import * as navigationGuard from '../ui/navigation'
import { CursorListSearch } from './CursorListSearch'
import {
  ManagementApiError,
  linkUserCompany,
  listCompanies,
  listUsersPage,
  managementErrorMessage,
  getDeactivationCheck,
  getReactivationPreview,
  getUserParticipatingProjects,
  listUnmanagedProjects,
  getUser,
  reactivateUser,
  resetUserTemporaryPassword,
  revokeInvitation,
  sendInvitation,
  setUserActive,
  setUsersActiveStatus,
  switchInvitationToTemporaryPassword,
  overrideUserEmail,
  updateUser,
  type Company,
  type DeactivationCheck,
  type RestorePreview,
  type RestorePreviewSummary,
  type UnmanagedProject,
  type User,
  type UserDetail,
} from './api'
import { EmailOverridePanel } from './EmailOverridePanel'
import { InvitationPanel, invitationBadge } from './InvitationPanel'
import { getUserDeleteImpact, type UserDeleteImpact } from './lifecycleApi'
import { deletionNotice } from './deletionNotice'
import { mapWithConcurrency } from './mapWithConcurrency'
import { useCursorList } from './useCursorList'
import { ACCOUNT_LABEL } from '../layout/navigationLabels'
import { PersonGovernanceDetails } from './people/PersonGovernanceDetails'
import { PersonLifecycleActions } from './people/PersonLifecycleActions'
import { UserManagementBadges } from './people/UserManagementBadges'
import type { UserDeleteResponse } from './lifecycleApi'
import './UsersPage.css'

type RestorePreviewSelection = {
  project_ids: string[]
  task_ids: string[]
  /** 人員管理者只能全部還原或全部不還原。 */
  restore_all?: boolean
}

/** ADM-R33：恢復項目預設不勾選，避免重新啟用時默認恢復舊授權。 */
function emptyRestorePreviewSelection(): RestorePreviewSelection {
  return { project_ids: [], task_ids: [] }
}

const NEEDS_COMPANY_HINT = '連結公司後才能填寫'

/** 固定角色鍵 -> 白話名稱（DOM-R19）。 */
const ROLE_LABELS: Record<string, string> = {
  viewer: '專案查閱人員',
  inspector: '專案查核人員',
  engineer: '專案工程師',
  manager: '專案經理',
}
/** 停用對象獨立標示，避免姓名看起來像另一項後果。 */
function deactivationAccountText(user: User): string {
  const name = user.name_zh || user.username
  return `要停用的帳號：${name}（${user.username}）`
}

/** T2：單人及批次共用四項後果，避免詳情與清單文案分歧。 */
function DeactivationConsequences({ count }: { count?: number }) {
  const subject = count === undefined ? '他' : `這 ${count} 個帳號`
  return (
    <ul>
      <li>{subject}會立刻被登出，之後不能再登入。</li>
      <li>過去的查核紀錄與專案資料都會保留。</li>
      <li>
        {`${subject}的管理權與專案成員關係會先留著，` +
          '重新啟用前會先顯示將恢復的專案角色與管理權，再由你確認。'}
      </li>
      <li>
        {subject}手上已派出但沒做完的查驗單不會自動轉走，請通知內業改派。
      </li>
    </ul>
  )
}

/** T2：詳情、列表共用最後管理者警告，連到可安排接手者的專案。 */
function DeactivationWarning({
  projects,
}: {
  projects: DeactivationCheck['last_manager_projects']
}) {
  if (!projects.length) return null
  return (
    <div>
      <p>停用後下列專案將沒有啟用中的管理成員；請先安排接手者。</p>
      <ul>
        {projects.map((project) => (
          <li key={project.id}>
            <Link to={`/projects/${project.id}/sheets`}>
              {project.project_code}／{project.name}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** ADM-R33：改派入口適用所有成員，不只最後一位管理成員。 */
function DeactivationReassignmentLinks({
  projects,
}: {
  projects: DeactivationCheck['last_manager_projects']
}) {
  if (!projects.length) return null
  return (
    <section aria-label="改派未完成的查驗單">
      <p>請由內業前往專案的查驗單頁，改派未完成的查驗單。</p>
      <ul>
        {projects.map((project) => (
          <li key={project.id}>
            <Link to={`/projects/${project.id}/sheets`}>
              專案：{project.project_code}／{project.name}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** 停用確認的頁面資料；保留 API 原有的最後管理者警告契約。 */
type DeactivationPreview =
  | (DeactivationCheck & {
      kind: 'admin'
      reassignment_projects: DeactivationCheck['last_manager_projects']
    })
  | (UserDeleteImpact & { kind: 'safe'; user_id: string })

/** ADM-R33：只有管理員讀取改派專案，受限管理者只取得安全計數。 */
async function loadDeactivationPreview(
  userId: string,
  includeParticipatingProjects: boolean,
): Promise<DeactivationPreview> {
  if (!includeParticipatingProjects) {
    const impact = await getUserDeleteImpact(userId)
    return {
      kind: 'safe',
      user_id: userId,
      referenced_project_count: impact.referenced_project_count,
      incomplete_assignment_count: impact.incomplete_assignment_count,
      sole_project_manager: impact.sole_project_manager,
    }
  }
  const [check, projects] = await Promise.all([
    getDeactivationCheck(userId),
    getUserParticipatingProjects(userId),
  ])
  return { ...check, kind: 'admin', reassignment_projects: projects }
}

/** 工號衝突由 API 判斷，錯誤需提供可執行的修正方向。 */
function companyLinkErrorMessage(error: unknown): string {
  const message = managementErrorMessage(error).replace(/[。.!?]+$/, '')
  if (
    error instanceof ManagementApiError &&
    error.code === 'user.employee_no_conflict'
  ) {
    return `${message}。請修改工號，讓它在該公司內唯一後再試一次。`
  }
  if (
    error instanceof ManagementApiError &&
    error.code === 'company.inactive'
  ) {
    return `${message}。請選擇啟用中的公司後再試一次。`
  }
  if (
    error instanceof ManagementApiError &&
    error.code === 'permission.denied'
  ) {
    return `${message}。請洽系統管理員確認公司連結權限。`
  }
  return `${message}。請檢查公司與帳號資料；若無法修正，請洽系統管理員。`
}

type PendingAction = {
  user: User
  kind: 'deactivate' | 'activate' | 'reset'
}

/** 帳號清單與詳情；列上只提供詳情連結，修改在詳情中完成。 */
export default function UsersPage({
  onTemporaryPassword,
  detailUserId: rawDetailUserId,
  initialQuery,
  externalNavigationGuard = false,
  onDeleted,
  onQueryApplied,
  onDirtyChange,
  onNotFound,
  listFilters = {},
  onFilterChange,
  projectsRevision = 0,
}: {
  onTemporaryPassword: (
    username: string,
    password: string,
    source?: 'created' | 'reset' | 'invitation',
    displayName?: string,
  ) => void
  detailUserId?: string | null
  initialQuery?: string
  externalNavigationGuard?: boolean
  onDeleted?: (result: UserDeleteResponse) => void
  projectsRevision?: number
  onQueryApplied?: (query: string) => void
  onDirtyChange?: (dirty: boolean) => void
  onNotFound?: (missing: boolean) => void
  listFilters?: {
    company_id?: string
    is_active?: boolean
    without_projects?: boolean
  }
  onFilterChange?: (key: string, value: string) => void
}) {
  // 網址 UUID 可為大寫；統一請求鍵與比對，避免重載或漏掉到期捷徑。
  const detailUserId = rawDetailUserId?.toLowerCase()
  const { user: currentUser } = useCurrentUser()
  const location = useLocation()
  const navigate = useNavigate()
  const userList = useCursorList(
    listUsersPage,
    managementErrorMessage,
    initialQuery?.trim() ?? '',
    listFilters,
  )
  const {
    items: users,
    pageResponse,
    query,
    setQuery,
    appliedQuery,
    error: userListError,
    nextCursor,
    loading,
    loadingMore,
    search,
    clearSearch,
    reload,
    loadMore,
  } = userList
  const pageCounts = pageResponse?.counts
  const [companies, setCompanies] = useState<Company[]>([])
  const companyListLoaded = useRef(false)
  const companyListRequest = useRef<Promise<void> | null>(null)
  const [detailUser, setDetailUser] = useState<User | null>(null)
  const [detailError, setDetailError] = useState('')
  const [detailReloadKey, setDetailReloadKey] = useState(0)
  const [detailNotFound, setDetailNotFound] = useState(false)
  // 詳情更新只同步快照；若把 detailUser 放入載入依賴，儲存與重查
  // 會再次載入並重掛表單，清掉使用者正在編輯的內容。
  const detailSnapshot = useRef<User | null>(null)
  useEffect(() => {
    detailSnapshot.current = detailUser
  }, [detailUser])
  const detailRequest = useRef<{
    id: string
    promise: Promise<UserDetail>
  } | null>(null)
  const [passwordResetError, setPasswordResetError] = useState<{
    userId: string
    message: string
    needsConfirmation?: boolean
    kind?: 'error' | 'info'
  } | null>(null)
  const [invitationError, setInvitationError] = useState<{
    userId: string
    message: string
    needsConfirmation?: boolean
  } | null>(null)
  // ADM-R47：提醒保持精簡，可展開完整清單。
  const [showAllUnmanaged, setShowAllUnmanaged] = useState(false)
  const [unmanagedProjects, setUnmanagedProjects] = useState<
    UnmanagedProject[]
  >([])
  const [lifecycleLoaded, setLifecycleLoaded] = useState(false)
  const [lifecycleLoading, setLifecycleLoading] = useState(false)
  const [lifecycleError, setLifecycleError] = useState('')
  const [lifecycleInteractive, setLifecycleInteractive] = useState(false)
  const [companyListError, setCompanyListError] = useState('')
  // UDS-R18：只有使用者按「重新載入」之後再次失敗才把焦點交給警示；
  // 初次載入或背景重讀失敗不搶焦點。
  const detailErrorRef = useRef<HTMLParagraphElement>(null)
  const detailRetryRequested = useRef(false)
  const companyErrorRef = useRef<HTMLDivElement>(null)
  const companyRetryRequested = useRef(false)
  useEffect(() => {
    if (detailError && detailRetryRequested.current) {
      detailRetryRequested.current = false
      detailErrorRef.current?.focus()
    }
  }, [detailError])
  useEffect(() => {
    if (companyListError && companyRetryRequested.current) {
      companyRetryRequested.current = false
      companyErrorRef.current?.focus()
    }
  }, [companyListError])
  // 修改資料與公司連結的存檔錯誤：顯示在那一列的表單裡並聚焦。放在頁頂
  // 的話，列表一長就在視窗外，螢幕閱讀器使用者也不會被帶過去（F-O02）。
  // 同一列的兩個表單可同時開啟，所以錯誤要記是哪個表單送出的，否則
  // 兩份表單會各顯示一份、焦點也可能落在沒送出的那一份。
  const [saveError, setSaveError] = useState<{
    userId: string
    form: 'details' | 'company'
    message: string
    request: number
  } | null>(null)
  const [editingUser, setEditingUser] = useState<string | null>(null)
  const [editingCompany, setEditingCompany] = useState<string | null>(null)
  const [busyUser, setBusyUser] = useState<string | null>(null)
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(
    null,
  )
  const [actionError, setActionError] = useState('')
  const [actionNotice, setActionNotice] = useState<{
    userId: string
    message: string
  } | null>(null)
  const [actionPreview, setActionPreview] = useState<
    DeactivationPreview | RestorePreview | RestorePreviewSummary | null
  >(null)
  const [previewError, setPreviewError] = useState('')
  const [selectedBatchUserIds, setSelectedBatchUserIds] = useState<string[]>(
    [],
  )
  const selectedUsers = users.filter(
    (user) => !user.deleted_at && selectedBatchUserIds.includes(user.id),
  )
  const [batchDeactivationLoading, setBatchDeactivationLoading] =
    useState(false)
  const [batchDeactivationBusy, setBatchDeactivationBusy] = useState(false)
  const [batchDeactivationError, setBatchDeactivationError] = useState('')
  const [batchDeactivationNotice, setBatchDeactivationNotice] = useState('')
  const [batchDeactivationPreview, setBatchDeactivationPreview] = useState<{
    users: User[]
    projects: DeactivationCheck['last_manager_projects']
    reassignmentProjects: DeactivationCheck['last_manager_projects']
  } | null>(null)
  const batchDeactivationRequestId = useRef(0)
  // 請求不必取消，但失效後的回應不能復活已關閉的確認框。
  const invalidateBatchDeactivationPreview = useCallback(() => {
    batchDeactivationRequestId.current += 1
    setBatchDeactivationLoading(false)
    setBatchDeactivationPreview(null)
  }, [])
  const [batchActivationLoading, setBatchActivationLoading] = useState(false)
  const [batchActivationBusy, setBatchActivationBusy] = useState(false)
  const [batchActivationError, setBatchActivationError] = useState('')
  const [batchActivationNotice, setBatchActivationNotice] = useState('')
  const [batchActivationPreview, setBatchActivationPreview] = useState<{
    users: User[]
    previews: RestorePreview[]
  } | null>(null)
  const [batchRestoreSelections, setBatchRestoreSelections] = useState<
    Record<string, RestorePreviewSelection>
  >({})
  const [restoreSelection, setRestoreSelection] =
    useState<RestorePreviewSelection>({
      project_ids: [],
      task_ids: [],
    })
  const [dirtyForms, setDirtyForms] = useState<Record<string, boolean>>({})
  const appliedQueryRef = useRef(appliedQuery)
  appliedQueryRef.current = appliedQuery
  const confirmationRef = useRef<HTMLDivElement>(null)
  const companyRequestId = useRef(0)
  const actionGuard = useSubmitGuard()
  const hasDirtyForms = Object.values(dirtyForms).some(Boolean)
  const localNavigationGuard = useRef<{
    allowNavigation: (action: () => void) => void
  } | null>(null)
  const reportDirty = useCallback((key: string, dirty: boolean) => {
    setDirtyForms((current) =>
      current[key] === dirty ? current : { ...current, [key]: dirty },
    )
  }, [])

  function finishDelete(result: UserDeleteResponse) {
    setDirtyForms({})
    setEditingUser(null)
    setEditingCompany(null)
    setDetailUser(null)
    detailSnapshot.current = null
    const params = new URLSearchParams(location.search)
    params.delete('cursor')
    const destination = `/accounts${params.toString() ? `?${params.toString()}` : ''}`
    if (onDeleted) {
      onDeleted(result)
      return
    }
    const managementNotice = deletionNotice('user', result)
    const action = () =>
      navigate(destination, { replace: true, state: { managementNotice } })
    if (localNavigationGuard.current)
      localNavigationGuard.current.allowNavigation(action)
    else action()
  }

  useEffect(() => {
    onDirtyChange?.(hasDirtyForms)
  }, [hasDirtyForms, onDirtyChange])

  useEffect(() => {
    if (
      initialQuery !== undefined &&
      initialQuery.trim() !== appliedQueryRef.current
    ) {
      void search(initialQuery)
    }
  }, [initialQuery, search])

  // 只追蹤目前帳號；無關清單更新不能清除錯誤並自動重試（#839）。
  const listedDetailUser = users.find((user) => user.id === detailUserId)

  useEffect(() => {
    if (!detailUserId) {
      setDetailUser(null)
      setDetailError('')
      return
    }
    if (listedDetailUser) {
      setDetailUser(listedDetailUser)
      setDetailError('')
      return
    }
    // 路由替換仍指向同一帳號時沿用快照，避免重複 GET 與表單重掛。
    if (detailSnapshot.current?.id === detailUserId) return
    let active = true
    setDetailNotFound(false)
    setDetailUser((current) => (current?.id === detailUserId ? current : null))
    setDetailError('')
    // 同一筆在途詳情可由新 effect 接手，避免重複請求。
    if (detailRequest.current?.id !== detailUserId) {
      const promise = request<UserDetail>(
        `/users/${encodeURIComponent(detailUserId)}`,
      )
      detailRequest.current = { id: detailUserId, promise }
    }
    const pending = detailRequest.current
    void pending.promise
      .then((user) => active && setDetailUser(user))
      .catch((caught: unknown) => {
        if (!active) return
        setDetailNotFound(isNotFound(caught))
        if (isNotFound(caught)) onNotFound?.(true)
        setDetailError(managementErrorMessage(caught))
      })
      .finally(() => {
        if (detailRequest.current === pending) detailRequest.current = null
      })
    return () => {
      active = false
    }
  }, [detailUserId, detailReloadKey, onNotFound, listedDetailUser])

  useEffect(() => {
    // T3：清單結果不屬於詳情或另一頁，不能隨共用頁面狀態留下。
    invalidateBatchDeactivationPreview()
    setBatchDeactivationError('')
    setBatchDeactivationNotice('')
    setBatchActivationError('')
    setBatchActivationNotice('')
    setBatchActivationPreview(null)
    setSelectedBatchUserIds([])
  }, [
    detailUserId,
    location.key,
    appliedQuery,
    invalidateBatchDeactivationPreview,
  ])

  useEffect(() => {
    if (!pendingAction || pendingAction.kind === 'reset') {
      setActionPreview(null)
      return
    }
    let active = true
    setPreviewError('')
    setActionPreview(null)
    if (pendingAction.kind === 'deactivate') {
      void loadDeactivationPreview(pendingAction.user.id, currentUser.is_admin)
        .then((data) => active && setActionPreview(data))
        .catch((caught: unknown) => {
          if (active) setPreviewError(managementErrorMessage(caught))
        })
    } else {
      // 系統管理員看完整預覽；人員管理者看摘要（裁定 9）。要啟用的人具
      // 管理權時後端回 403，錯誤訊息就地顯示「請洽系統管理員恢復」。
      void getReactivationPreview(pendingAction.user.id)
        .then((data) => {
          if (!active) return
          setActionPreview(data)
          // 擔任經理的人不能被人員管理者移出經理（裁定 2、9），預設就是
          // 全部還原，避免一送出就被後端 422 退回。
          setRestoreSelection({
            project_ids: [],
            task_ids: [],
            ...(managerRestoreLocked(pendingAction.user, data)
              ? { restore_all: true }
              : {}),
          })
        })
        .catch((caught: unknown) => {
          if (active) setPreviewError(managementErrorMessage(caught))
        })
    }
    return () => {
      active = false
    }
  }, [pendingAction, currentUser.is_admin])

  const loadCompanies = useCallback(async () => {
    if (companyListLoaded.current) return
    // 多個編輯入口共用在途請求；失敗不標記快取，讓下次開啟可重試。
    if (companyListRequest.current) return companyListRequest.current
    const id = ++companyRequestId.current
    setCompanyListError('')
    const companyOptionsRequest = listCompanies()
      .then((nextCompanies) => {
        if (id === companyRequestId.current) {
          setCompanies(nextCompanies)
          companyListLoaded.current = true
        }
      })
      .catch((caught: unknown) => {
        if (id === companyRequestId.current)
          setCompanyListError(managementErrorMessage(caught))
      })
      .finally(() => {
        if (id === companyRequestId.current) companyListRequest.current = null
      })
    companyListRequest.current = companyOptionsRequest
    return companyOptionsRequest
  }, [])

  const loadLifecycleLists = useCallback(async (interactive = false) => {
    setLifecycleInteractive(interactive)
    setLifecycleLoading(true)
    setLifecycleError('')
    try {
      setUnmanagedProjects(await listUnmanagedProjects())
      setLifecycleLoaded(true)
    } catch (caught) {
      setLifecycleError(managementErrorMessage(caught))
    } finally {
      setLifecycleLoading(false)
    }
  }, [])

  useEffect(() => {
    if (currentUser.is_admin && !detailUserId) void loadLifecycleLists()
  }, [currentUser.is_admin, detailUserId, loadLifecycleLists])

  useEffect(() => {
    return () => {
      companyRequestId.current += 1
      batchDeactivationRequestId.current += 1
    }
  }, [loadCompanies])

  async function act(
    userId: string,
    form: 'details' | 'company',
    operation: () => Promise<User>,
  ) {
    if (!actionGuard.enter()) return
    setSaveError(null)
    setBusyUser(userId)
    try {
      // 詳情可能不在目前搜尋結果內，不能只靠列表重載更新畫面。
      const updated = await operation()
      setDetailUser((current) => (current?.id === userId ? updated : current))
      setEditingUser(null)
      setEditingCompany(null)
      setDirtyForms({})
      await reload()
    } catch (caught) {
      setSaveError((previous) => ({
        userId,
        form,
        message:
          form === 'company'
            ? companyLinkErrorMessage(caught)
            : managementErrorMessage(caught),
        request: (previous?.request ?? 0) + 1,
      }))
    } finally {
      actionGuard.leave()
      setBusyUser(null)
    }
  }

  /**
   * ADM-R88：強制更正 Email。不走 `act`：失敗要讓面板自己顯示錯誤並保留
   * 輸入，成功也不關閉編輯表單，所以錯誤原樣往上拋。
   */
  async function overrideEmail(userId: string, email: string) {
    setBusyUser(userId)
    try {
      const updated = await overrideUserEmail(userId, email)
      setDetailUser((current) => (current?.id === userId ? updated : current))
      await reload()
    } finally {
      setBusyUser(null)
    }
  }

  async function confirmEmailOverrideStatus(userId: string) {
    setBusyUser(userId)
    try {
      const fresh = await getUser(userId)
      setDetailUser((current) => (current?.id === userId ? fresh : current))
    } finally {
      setBusyUser(null)
    }
  }

  async function resetTemporaryPassword(user: User) {
    if (busyUser !== null || user.id === currentUser.id) return
    setPasswordResetError(null)
    setBusyUser(user.id)
    try {
      const result = await resetUserTemporaryPassword(user.id)
      onTemporaryPassword(
        user.username,
        result.temporary_password,
        'reset',
        user.name_zh || user.username,
      )
    } catch (caught) {
      const uncertain = caught instanceof RequestTimeoutError
      setPasswordResetError({
        userId: user.id,
        message: uncertain
          ? '還不確定有沒有重設密碼，請先重新確認最新狀態。'
          : managementErrorMessage(caught),
        needsConfirmation: uncertain,
        kind: 'error',
      })
    } finally {
      setBusyUser(null)
    }
  }

  async function confirmPasswordResetStatus(userId: string) {
    setBusyUser(userId)
    try {
      const fresh = await getUser(userId)
      setDetailUser((current) => (current?.id === userId ? fresh : current))
      setPasswordResetError({
        userId,
        message: '已重新讀取最新帳號狀態；若仍需重設，可再次操作。',
        kind: 'info',
      })
    } catch {
      setPasswordResetError({
        userId,
        message: '目前無法讀取最新帳號狀態，請先重新確認。',
        needsConfirmation: true,
        kind: 'error',
      })
    } finally {
      setBusyUser(null)
    }
  }

  /**
   * AUT-R62：邀請的重寄、撤銷與後備都在這裡走同一條路：成功後重讀
   * 帳號詳情，讓狀態與清單一致；失敗就地顯示、不關閉頁面。
   */
  async function runInvitation(user: User, operation: () => Promise<unknown>) {
    if (busyUser !== null) return
    setInvitationError(null)
    setBusyUser(user.id)
    try {
      await operation()
      const fresh = await getUser(user.id)
      setDetailUser((current) => (current?.id === user.id ? fresh : current))
      await reload()
    } catch (caught) {
      const uncertain = caught instanceof RequestTimeoutError
      setInvitationError({
        userId: user.id,
        message: uncertain
          ? '這項帳號操作結果還不確定，請先重新確認最新狀態。'
          : managementErrorMessage(caught),
        needsConfirmation: uncertain,
      })
    } finally {
      setBusyUser(null)
    }
  }

  async function confirmInvitationStatus(userId: string) {
    setBusyUser(userId)
    try {
      const fresh = await getUser(userId)
      setDetailUser((current) => (current?.id === userId ? fresh : current))
      setInvitationError({
        userId,
        message: '已重新讀取最新帳號狀態；請核對後再操作。',
      })
    } catch {
      setInvitationError({
        userId,
        message: '目前無法讀取最新帳號狀態，請先重新確認。',
        needsConfirmation: true,
      })
    } finally {
      setBusyUser(null)
    }
  }

  async function prepareBatchDeactivation() {
    clearBatchMessages()
    const selected = selectedUsers.filter((user) => user.id !== currentUser.id)
    if (selected.length === 0 || batchDeactivationLoading) return
    const requestId = ++batchDeactivationRequestId.current
    setBatchDeactivationError('')
    setBatchDeactivationNotice('')
    setBatchDeactivationLoading(true)
    try {
      // 依操作者取得必要預覽；限制並行帳號數，避免壓滿連線。
      const checks = await mapWithConcurrency(
        selected,
        (user) => loadDeactivationPreview(user.id, currentUser.is_admin),
        {
          isStale: () => requestId !== batchDeactivationRequestId.current,
        },
      )
      // 搜尋或換頁後，只讓目前這一批預覽更新確認框與載入狀態。
      if (requestId !== batchDeactivationRequestId.current) return
      const projects = new Map<
        string,
        DeactivationCheck['last_manager_projects'][number]
      >()
      const reassignmentProjects = new Map<
        string,
        DeactivationCheck['last_manager_projects'][number]
      >()
      checks.forEach((check) => {
        if (check.kind !== 'admin') return
        check.reassignment_projects.forEach((project) =>
          reassignmentProjects.set(project.id, project),
        )
        check.last_manager_projects.forEach((project) =>
          projects.set(project.id, project),
        )
      })
      setBatchDeactivationPreview({
        users: selected,
        projects: [...projects.values()],
        reassignmentProjects: [...reassignmentProjects.values()],
      })
    } catch (caught) {
      if (requestId === batchDeactivationRequestId.current)
        setBatchDeactivationError(managementErrorMessage(caught))
    } finally {
      if (requestId === batchDeactivationRequestId.current)
        setBatchDeactivationLoading(false)
    }
  }

  async function confirmBatchDeactivation() {
    clearBatchMessages()
    if (!batchDeactivationPreview || batchDeactivationBusy) return
    setBatchDeactivationBusy(true)
    setBatchDeactivationError('')
    try {
      await setUsersActiveStatus({
        user_ids: batchDeactivationPreview.users.map((user) => user.id),
        is_active: false,
      })
      setBatchDeactivationNotice(
        `已停用 ${batchDeactivationPreview.users.length} 個帳號。`,
      )
      setSelectedBatchUserIds([])
      setBatchDeactivationPreview(null)
      await reload()
    } catch (caught) {
      setBatchDeactivationError(managementErrorMessage(caught))
    } finally {
      setBatchDeactivationBusy(false)
    }
  }

  async function prepareBatchActivation() {
    clearBatchMessages()
    if (!currentUser.is_admin) return
    const selected = selectedUsers
    if (
      selected.length === 0 ||
      selected.some((user) => user.is_active || user.is_system) ||
      batchActivationLoading
    )
      return
    setBatchActivationError('')
    setBatchActivationNotice('')
    setBatchActivationLoading(true)
    try {
      const previews = (
        await mapWithConcurrency(selected, (user) =>
          getReactivationPreview(user.id),
        )
      ).filter(
        (preview): preview is RestorePreview =>
          'project_memberships' in preview,
      )
      setBatchActivationPreview({ users: selected, previews })
      setBatchRestoreSelections(
        Object.fromEntries(
          previews.map((preview) => [
            preview.user_id,
            emptyRestorePreviewSelection(),
          ]),
        ),
      )
    } catch (caught) {
      setBatchActivationError(managementErrorMessage(caught))
    } finally {
      setBatchActivationLoading(false)
    }
  }

  async function confirmBatchActivation() {
    clearBatchMessages()
    if (!batchActivationPreview || batchActivationBusy) return
    const selected = batchActivationPreview.users
    if (!selected.length) return
    const restore = selected.map((user) => ({
      user_id: user.id,
      restore:
        batchRestoreSelections[user.id] ?? emptyRestorePreviewSelection(),
    }))
    setBatchActivationBusy(true)
    setBatchActivationError('')
    try {
      await setUsersActiveStatus({
        user_ids: selected.map((user) => user.id),
        is_active: true,
        restore,
      })
      setBatchActivationNotice(`已啟用 ${selected.length} 個帳號。`)
      setSelectedBatchUserIds([])
      setBatchActivationPreview(null)
      await reload()
    } catch (caught) {
      setBatchActivationError(managementErrorMessage(caught))
    } finally {
      setBatchActivationBusy(false)
    }
  }

  // #727：新操作不能沿用另一種批次操作的成功或失敗訊息。
  function clearBatchMessages() {
    setBatchDeactivationError('')
    setBatchDeactivationNotice('')
    setBatchActivationError('')
    setBatchActivationNotice('')
  }

  function cancelBatchDeactivation() {
    invalidateBatchDeactivationPreview()
    clearBatchMessages()
  }

  // 收回「自己」的管理者權限：先確認；成功後不能再重新載入列表
  // （會被 403 擋下），改為導離管理頁並帶提示，目標頁的守衛會重新
  // 取得目前使用者。
  function confirmAction() {
    return actionGuard.run(confirmActionOnce)
  }

  async function confirmActionOnce() {
    if (!pendingAction) return
    const { user, kind } = pendingAction
    if (kind === 'reset') {
      await resetTemporaryPassword(user)
      setPendingAction(null)
      return
    }
    setActionError('')
    setBusyUser(user.id)
    try {
      if (kind === 'deactivate') {
        const updated = await setUserActive(user.id, false)
        setDetailUser((current) =>
          current?.id === user.id ? updated : current,
        )
        setActionNotice({
          userId: user.id,
          message: `${user.name_zh || user.username} 已停用。`,
        })
      } else {
        const updated = await reactivateUser(user.id, restoreSelection)
        setDetailUser((current) =>
          current?.id === user.id ? updated : current,
        )
        setActionNotice({
          userId: user.id,
          message: `${user.name_zh || user.username} 已重新啟用。`,
        })
      }
      setPendingAction(null)
      setEditingUser(null)
      setEditingCompany(null)
      await reload()
      if (lifecycleLoaded) await loadLifecycleLists()
    } catch (caught) {
      setActionError(managementErrorMessage(caught))
    } finally {
      setBusyUser(null)
    }
  }

  function actionMessage({ user, kind }: PendingAction): string {
    const name = user.name_zh || user.username
    if (kind === 'reset') {
      return [
        `重設${name}（${user.username}）的密碼後，`,
        '他目前的密碼與登入狀態會立刻失效；',
        '你會拿到一組只顯示一次的臨時密碼，他下次登入必須改密碼。',
      ].join('')
    }
    if (kind === 'activate') {
      return `重新啟用${name}（${user.username}）後，他可以再次登入。`
    }
    return `重新啟用${name}（${user.username}）後，他可以再次登入。`
  }

  function requestAction(user: User, kind: PendingAction['kind']) {
    setActionError('')
    setPreviewError('')
    setActionPreview(null)
    setPendingAction({ user, kind })
  }

  function cancelPendingAction() {
    setPendingAction(null)
    setActionError('')
  }

  function rowError(userId: string, form: 'details' | 'company'): string {
    return saveError?.userId === userId && saveError.form === form
      ? saveError.message
      : ''
  }

  const eligibleBatchCount = batchActivationPreview?.users.length ?? 0

  const detail = detailUserId ? detailUser : null
  // 待接受邀請且已持有管理權的帳號，改用臨時密碼與更正 Email 只限
  // 系統管理員（與重新啟用同一道限制）。
  const pendingNeedsAdmin = Boolean(
    detail &&
    !currentUser.is_admin &&
    detail.account_activation === 'pending_invitation' &&
    (detail.is_admin ||
      detail.management_rights?.people ||
      detail.management_rights?.all_projects ||
      detail.management_rights?.templates),
  )

  if (
    detail &&
    !currentUser.is_admin &&
    (detail.is_admin || detail.is_system)
  ) {
    return <AccessDeniedPage message="你沒有權限查看系統管理員帳號。" />
  }

  if (detailNotFound) {
    return (
      <RouteNotFound
        title="找不到這個帳號"
        message="網址可能輸入錯誤，或這個帳號已不存在。"
      />
    )
  }

  return (
    <section
      aria-label={!detailUserId ? `${ACCOUNT_LABEL}清單` : undefined}
      aria-labelledby={detailUserId ? 'person-basic-heading' : undefined}
      className="users-page"
    >
      {!externalNavigationGuard && (
        <UsersNavigationGuard
          guardRef={localNavigationGuard}
          hasUnsavedChanges={hasDirtyForms}
        />
      )}
      {detailUserId ? (
        <section aria-labelledby="person-basic-heading">
          {!detail && <h1 id="person-basic-heading">帳號詳情</h1>}
          {detailError && (
            <>
              <p ref={detailErrorRef} role="alert" tabIndex={-1}>
                {detailError}
              </p>
              <button
                type="button"
                onClick={() => {
                  detailRetryRequested.current = true
                  setDetailError('')
                  setDetailReloadKey((key) => key + 1)
                }}
              >
                重新載入
              </button>
            </>
          )}
          {!detail && !detailError && <p role="status">載入中…</p>}
          {detail && (
            <>
              <div className="person-detail-heading">
                <div>
                  <h1 id="person-basic-heading">
                    {detail.deleted_at
                      ? '已刪除人員'
                      : detail.name_zh || detail.username}
                  </h1>
                  {!detail.deleted_at && (
                    <p>
                      帳號：{detail.username} ・ 公司：
                      {companyLabel(detail, companies)}
                    </p>
                  )}
                </div>
                {!detail.deleted_at && canManagePeople(currentUser) && (
                  <div className="person-detail-heading__actions">
                    <button
                      className="btn btn-secondary"
                      disabled={
                        detail.is_system || detail.auth_source !== 'local'
                      }
                      onClick={() => {
                        setEditingUser(detail.id)
                      }}
                      type="button"
                    >
                      修改基本資料
                    </button>
                    <button
                      className="btn btn-secondary"
                      disabled={
                        detail.is_system || detail.auth_source !== 'local'
                      }
                      onClick={() => {
                        setEditingCompany(detail.id)
                        void loadCompanies()
                      }}
                      type="button"
                    >
                      修改公司連結
                    </button>
                  </div>
                )}
              </div>
              {detail.deleted_at ? (
                <section className="person-detail-card person-retired-card">
                  <h2>已永久退場</h2>
                  <p>個人資料不再顯示；既有工程紀錄仍會保留。</p>
                </section>
              ) : (
                <>
                  <section
                    aria-labelledby="person-profile-heading"
                    className="person-detail-card"
                  >
                    <div className="person-detail-card__heading">
                      <div>
                        <h2 id="person-profile-heading">基本資料</h2>
                      </div>
                    </div>
                    <dl className="person-detail-facts">
                      <div>
                        <dt>姓名</dt>
                        <dd>{detail.name_zh || '未填寫'}</dd>
                      </div>
                      <div>
                        <dt>帳號名稱</dt>
                        <dd>{detail.username}</dd>
                      </div>
                      <div>
                        <dt>狀態</dt>
                        <dd>
                          {!detail.is_active
                            ? '已停用'
                            : (invitationBadge(detail) ?? '啟用中')}
                        </dd>
                      </div>
                      <div>
                        <dt>公司</dt>
                        <dd>
                          {detail.company_id ? (
                            <Link
                              to={`/companies/${encodeURIComponent(detail.company_id)}`}
                            >
                              {companyLabel(detail, companies)}
                            </Link>
                          ) : (
                            <span className="users-company-missing">
                              未填公司
                            </span>
                          )}
                        </dd>
                      </div>
                    </dl>
                  </section>
                  {canManagePeople(currentUser) && (
                    <InvitationPanel
                      busy={busyUser !== null}
                      error={
                        invitationError?.userId === detail.id
                          ? invitationError.message
                          : null
                      }
                      errorNeedsConfirmation={
                        invitationError?.userId === detail.id &&
                        Boolean(invitationError.needsConfirmation)
                      }
                      fallbackNeedsAdmin={pendingNeedsAdmin}
                      onCheckStatus={() => confirmInvitationStatus(detail.id)}
                      onFallback={() =>
                        runInvitation(detail, async () => {
                          const result =
                            await switchInvitationToTemporaryPassword(
                              detail.id,
                            )
                          onTemporaryPassword(
                            detail.username,
                            result.temporary_password,
                            'invitation',
                            detail.name_zh || detail.username,
                          )
                        })
                      }
                      onRevoke={() =>
                        runInvitation(detail, () =>
                          revokeInvitation(detail.id),
                        )
                      }
                      onSend={() =>
                        runInvitation(detail, () => sendInvitation(detail.id))
                      }
                      user={detail}
                    />
                  )}
                  <PersonGovernanceDetails
                    key={detail.id}
                    onDirtyChange={(dirty) =>
                      reportDirty(`rights:${detail.id}`, dirty)
                    }
                    projectsRevision={projectsRevision}
                    user={detail}
                  />
                  <PersonLifecycleActions
                    busy={busyUser !== null}
                    canManagePeople={canManagePeople(currentUser)}
                    isAdmin={currentUser.is_admin}
                    onDeleted={finishDelete}
                    onRequestAction={(kind) => requestAction(detail, kind)}
                    user={detail}
                    viewerId={currentUser.id}
                  />
                  {detail.id === currentUser.id && (
                    <p className="field-hint">請到設定變更自己的密碼。</p>
                  )}
                  {passwordResetError &&
                    passwordResetError.userId === detail.id && (
                      <Notice
                        variant={
                          passwordResetError.kind === 'info' ? 'info' : 'error'
                        }
                      >
                        <p>{passwordResetError.message}</p>
                        {passwordResetError.needsConfirmation && (
                          <button
                            className="btn btn-secondary"
                            disabled={busyUser !== null}
                            onClick={() =>
                              void confirmPasswordResetStatus(detail.id)
                            }
                            type="button"
                          >
                            重新確認帳號狀態
                          </button>
                        )}
                      </Notice>
                    )}
                  {actionNotice && actionNotice.userId === detail.id && (
                    <Notice focusResult>{actionNotice.message}</Notice>
                  )}
                  {pendingAction?.user.id === detail.id && (
                    <ConfirmBox
                      busy={busyUser === detail.id}
                      confirmDisabled={
                        pendingAction.kind !== 'reset' &&
                        (!actionPreview || Boolean(previewError))
                      }
                      key={`${detail.id}:${pendingAction.kind}`}
                      confirmLabel={
                        pendingAction.kind === 'reset'
                          ? '確認重設'
                          : pendingAction.kind === 'deactivate'
                            ? '確認停用帳號'
                            : '確認啟用帳號'
                      }
                      label="操作確認"
                      onCancel={cancelPendingAction}
                      onConfirm={confirmAction}
                      role="region"
                      revealRequest={actionPreview ? 1 : 0}
                      rootRef={confirmationRef}
                      variant={
                        pendingAction.kind === 'activate'
                          ? 'neutral'
                          : 'danger'
                      }
                    >
                      {pendingAction.kind === 'deactivate' && (
                        <h2>停用 1 個帳號？</h2>
                      )}
                      <p>
                        {pendingAction.kind === 'deactivate'
                          ? deactivationAccountText(pendingAction.user)
                          : actionMessage(pendingAction)}
                      </p>
                      {pendingAction.kind === 'deactivate' && (
                        <DeactivationConsequences />
                      )}
                      {previewError && (
                        <Notice variant="error">{previewError}</Notice>
                      )}
                      {actionError && (
                        <Notice variant="error">{actionError}</Notice>
                      )}
                      {pendingAction.kind === 'deactivate' &&
                        actionPreview &&
                        'kind' in actionPreview &&
                        actionPreview.kind === 'admin' && (
                          <>
                            <DeactivationWarning
                              projects={actionPreview.last_manager_projects}
                            />
                            <DeactivationReassignmentLinks
                              projects={actionPreview.reassignment_projects}
                            />
                          </>
                        )}
                      {pendingAction.kind === 'deactivate' &&
                        !currentUser.is_admin &&
                        actionPreview &&
                        'kind' in actionPreview &&
                        actionPreview.kind === 'safe' && (
                          <section aria-label="停用影響摘要">
                            <p>
                              引用專案數：
                              {actionPreview.referenced_project_count}
                            </p>
                            <p>
                              未完成指派數：
                              {actionPreview.incomplete_assignment_count}
                            </p>
                            {actionPreview.sole_project_manager && (
                              <p>此人是至少一個專案的唯一專案經理。</p>
                            )}
                          </section>
                        )}
                      {pendingAction.kind === 'activate' &&
                        actionPreview &&
                        'role_summary' in actionPreview && (
                          <RestoreSummaryChoice
                            preview={actionPreview}
                            name={
                              pendingAction.user.name_zh ??
                              pendingAction.user.username
                            }
                            selection={restoreSelection}
                            onChange={setRestoreSelection}
                            restoreAllOnly={managerRestoreLocked(
                              pendingAction.user,
                              actionPreview,
                            )}
                          />
                        )}
                      {pendingAction.kind === 'activate' &&
                        actionPreview &&
                        'project_memberships' in actionPreview && (
                          <RestoreChoices
                            preview={actionPreview}
                            name={
                              pendingAction.user.name_zh ??
                              pendingAction.user.username
                            }
                            selection={restoreSelection}
                            onChange={setRestoreSelection}
                          />
                        )}
                    </ConfirmBox>
                  )}
                  {editingUser === detail.id && (
                    <UserDetailsForm
                      key={`${detail.id}:${detail.email ?? ''}`}
                      busy={busyUser !== null}
                      emailNeedsAdmin={pendingNeedsAdmin}
                      error={rowError(detail.id, 'details')}
                      errorFocusRequest={saveError?.request}
                      onCancel={() => {
                        setEditingUser(null)
                        setSaveError(null)
                        reportDirty(`details:${detail.id}`, false)
                      }}
                      onDirtyChange={(dirty) =>
                        reportDirty(`details:${detail.id}`, dirty)
                      }
                      onSave={(fields) =>
                        act(detail.id, 'details', () =>
                          updateUser(detail.id, fields),
                        )
                      }
                      user={detail}
                    />
                  )}
                  {editingUser === detail.id &&
                    currentUser.is_admin &&
                    detail.id !== currentUser.id && (
                      <EmailOverridePanel
                        busy={busyUser !== null}
                        onOverride={(email) => overrideEmail(detail.id, email)}
                        onCheckStatus={() =>
                          confirmEmailOverrideStatus(detail.id)
                        }
                        user={detail}
                      />
                    )}
                  {editingCompany === detail.id && (
                    <>
                      {companyListError && (
                        <div>
                          <p ref={companyErrorRef} role="alert" tabIndex={-1}>
                            公司清單載入失敗：{companyListError}
                          </p>
                          <button
                            onClick={() => {
                              companyRetryRequested.current = true
                              void loadCompanies()
                            }}
                            type="button"
                          >
                            重新載入公司清單
                          </button>
                        </div>
                      )}
                      <CompanyLinkForm
                        busy={busyUser !== null}
                        companies={companies}
                        error={rowError(detail.id, 'company')}
                        errorFocusRequest={saveError?.request}
                        onCancel={() => {
                          setEditingCompany(null)
                          setSaveError(null)
                          reportDirty(`company:${detail.id}`, false)
                        }}
                        onDirtyChange={(dirty) =>
                          reportDirty(`company:${detail.id}`, dirty)
                        }
                        onSave={(companyId, fields) =>
                          act(detail.id, 'company', () =>
                            companyId === detail.company_id
                              ? updateUser(detail.id, fields)
                              : linkUserCompany(detail.id, companyId, fields),
                          )
                        }
                        user={detail}
                      />
                    </>
                  )}
                </>
              )}
            </>
          )}
        </section>
      ) : null}
      {!detailUserId && (
        <>
          {unmanagedProjects.length > 0 && (
            <section aria-label="提醒">
              <p>
                {`提醒：沒有專案經理的專案 ${unmanagedProjects.length} 個；請查看以下項目`}
              </p>
              {unmanagedProjects.length > 0 && (
                <section aria-label="沒有專案經理的專案">
                  <ul>
                    {unmanagedProjects
                      .slice(0, showAllUnmanaged ? undefined : 5)
                      .map((project) => (
                        <li key={project.id}>
                          <Link to={`/projects/${project.id}/members`}>
                            {project.project_code}／{project.name}（
                            {project.member_count} 位成員）
                          </Link>
                        </li>
                      ))}
                  </ul>
                  {unmanagedProjects.length > 5 && (
                    <button
                      aria-expanded={showAllUnmanaged}
                      onClick={() => setShowAllUnmanaged(!showAllUnmanaged)}
                      type="button"
                    >
                      {showAllUnmanaged
                        ? '只看前 5 筆'
                        : `查看全部（${unmanagedProjects.length}）`}
                    </button>
                  )}
                </section>
              )}
            </section>
          )}
          {lifecycleError && (
            <div>
              <Notice variant="error" autoReveal={lifecycleInteractive}>
                {lifecycleError}
              </Notice>
              <button
                disabled={lifecycleLoading}
                onClick={() => void loadLifecycleLists(true)}
                type="button"
              >
                重新載入
              </button>
            </div>
          )}
          {loading ? <p>載入中…</p> : null}
          <div className="users-list-content">
            <div className="users-list-controls">
              {!detailUserId && (
                <SegmentedFilter
                  label="帳號狀態"
                  value={
                    listFilters.is_active === false ? 'inactive' : 'active'
                  }
                  onChange={(value) =>
                    onFilterChange?.(
                      'is_active',
                      value === 'inactive' ? 'false' : 'true',
                    )
                  }
                  options={[
                    {
                      value: 'active',
                      label: pageCounts
                        ? `啟用中（${pageCounts.active}）`
                        : '啟用中',
                      disabled: !pageCounts,
                    },
                    {
                      value: 'inactive',
                      label: pageCounts
                        ? `已停用（${pageCounts.inactive}）`
                        : '已停用',
                      disabled: !pageCounts,
                    },
                  ]}
                />
              )}
              <div className="users-list-search">
                <CursorListSearch
                  disabled={loading}
                  label={`搜尋${ACCOUNT_LABEL}`}
                  onQueryChange={setQuery}
                  onSearch={(event) => {
                    event.preventDefault()
                    invalidateBatchDeactivationPreview()
                    clearBatchMessages()
                    setSelectedBatchUserIds([])
                    void search(query).then(() =>
                      onQueryApplied?.(query.trim()),
                    )
                  }}
                  query={query}
                />
              </div>
            </div>
            {!detailUserId && (
              <div className="users-secondary-filters">
                <label className="users-company-filter">
                  公司
                  <select
                    aria-label="依公司篩選"
                    value={listFilters.company_id ?? ''}
                    onChange={(event) =>
                      onFilterChange?.('company_id', event.target.value)
                    }
                  >
                    <option value="">所有公司</option>
                    {companies.map((company) => (
                      <option key={company.id} value={company.id}>
                        {company.name}
                      </option>
                    ))}
                  </select>
                </label>
                {pageCounts && pageCounts.deleted > 0 && (
                  <p className="users-deleted-count">
                    {`已刪除人員：${pageCounts.deleted}`}
                  </p>
                )}
                <label className="users-no-projects-filter">
                  <input
                    checked={Boolean(listFilters.without_projects)}
                    onChange={(event) =>
                      onFilterChange?.(
                        'without_projects',
                        event.target.checked ? 'true' : '',
                      )
                    }
                    type="checkbox"
                  />
                  沒有專案的人員
                </label>
              </div>
            )}
            <FormError>{userListError || companyListError}</FormError>
            {!loading && users.length === 0 ? (
              appliedQuery ? (
                <p>
                  找不到符合「{appliedQuery}」的帳號。{' '}
                  <button
                    onClick={() => {
                      invalidateBatchDeactivationPreview()
                      void clearSearch().then(() => {
                        clearBatchMessages()
                        setSelectedBatchUserIds([])
                        onQueryApplied?.('')
                      })
                    }}
                    type="button"
                  >
                    清除搜尋
                  </button>
                </p>
              ) : (
                <p>目前沒有{ACCOUNT_LABEL}。</p>
              )
            ) : null}
            {users.length > 0 && (
              <div
                aria-label={`${ACCOUNT_LABEL}清單，可水平捲動`}
                className="users-table-scroll"
                role="region"
                tabIndex={0}
              >
                <table className="users-account-table">
                  <thead>
                    <tr>
                      <th scope="col">
                        <span className="visually-hidden">選取</span>
                      </th>
                      <th scope="col">姓名</th>
                      <th scope="col">帳號</th>
                      <th scope="col">公司</th>
                      <th scope="col">狀態</th>
                      {canManagePeople(currentUser) && (
                        <th scope="col">管理權</th>
                      )}
                      <th scope="col">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((user) => (
                      <Fragment key={user.id}>
                        <tr className="users-mobile-card-row">
                          <td data-label="選取">
                            {user.deleted_at ? (
                              <span aria-label="已刪除人員不可選取">—</span>
                            ) : (
                              <>
                                <label className="users-row-select">
                                  <span className="visually-hidden">
                                    選取 {user.username}
                                  </span>
                                  <input
                                    aria-label={`選取 ${user.username}`}
                                    checked={selectedBatchUserIds.includes(
                                      user.id,
                                    )}
                                    disabled={
                                      user.is_system ||
                                      user.id === currentUser.id ||
                                      batchDeactivationBusy ||
                                      batchActivationBusy
                                    }
                                    onChange={(event) =>
                                      setSelectedBatchUserIds((current) =>
                                        event.target.checked
                                          ? [...current, user.id]
                                          : current.filter(
                                              (id) => id !== user.id,
                                            ),
                                      )
                                    }
                                    type="checkbox"
                                    value={user.id}
                                    aria-describedby={
                                      user.id === currentUser.id
                                        ? `self-batch-${user.id}`
                                        : undefined
                                    }
                                    title={
                                      user.id === currentUser.id
                                        ? '不能批次停用自己。'
                                        : undefined
                                    }
                                  />
                                </label>
                              </>
                            )}
                          </td>
                          <th scope="row">
                            {user.deleted_at ? (
                              '已刪除人員'
                            ) : (
                              <Link
                                className="users-account-name-link"
                                to={
                                  '/accounts/' +
                                  encodeURIComponent(user.id) +
                                  location.search
                                }
                                title={user.name_zh || user.username}
                              >
                                {user.name_zh || user.username}
                              </Link>
                            )}
                            {/* 說明放在姓名欄：選取欄維持窄寬，不被長句撐開。 */}
                            {!user.deleted_at &&
                              user.id === currentUser.id && (
                                <p
                                  className="field-hint users-mobile-self-warning"
                                  id={`self-batch-${user.id}`}
                                >
                                  不能批次停用自己。
                                </p>
                              )}
                          </th>
                          <td
                            className="users-mobile-account"
                            data-label="帳號"
                          >
                            {user.deleted_at ? '—' : user.username}
                          </td>
                          <td
                            className={
                              user.deleted_at
                                ? 'users-mobile-empty-company'
                                : undefined
                            }
                            data-label="公司"
                          >
                            {user.deleted_at ? (
                              <span className="users-desktop-company">—</span>
                            ) : user.company_id ? (
                              <>
                                <span className="users-company-shared">
                                  {companyLabel(user, companies)}
                                </span>
                                <span className="users-mobile-company">
                                  {user.username}・
                                  {companyLabel(user, companies)}
                                </span>
                              </>
                            ) : (
                              <>
                                <span className="users-mobile-company">
                                  {user.username}・未填公司
                                </span>
                                <span className="users-desktop-company">
                                  <span className="users-company-missing">
                                    未填公司
                                  </span>
                                </span>
                              </>
                            )}
                          </td>
                          <td data-label="狀態">
                            {user.deleted_at ? (
                              <Badge>已刪除</Badge>
                            ) : !user.is_active ? (
                              <StatusBadge status={activeStatus(false)} />
                            ) : (
                              (invitationBadge(user) ?? (
                                <StatusBadge status={activeStatus(true)} />
                              ))
                            )}
                          </td>
                          {canManagePeople(currentUser) && (
                            <td
                              data-has-management={
                                user.is_admin ||
                                !user.management_rights ||
                                typeof user.management_rights.people !==
                                  'boolean' ||
                                typeof user.management_rights.all_projects !==
                                  'boolean' ||
                                typeof user.management_rights.templates !==
                                  'boolean' ||
                                Boolean(
                                  user.management_rights.people ||
                                  user.management_rights.all_projects ||
                                  user.management_rights.templates,
                                )
                              }
                              data-label="管理權"
                            >
                              {user.deleted_at ? (
                                '—'
                              ) : (
                                <UserManagementBadges
                                  isAdmin={user.is_admin}
                                  rights={user.management_rights}
                                />
                              )}
                            </td>
                          )}
                          <td
                            className="users-mobile-action"
                            data-label="操作"
                          >
                            {!user.deleted_at && (
                              <Link
                                className="btn btn-secondary users-row-view"
                                to={
                                  '/accounts/' +
                                  encodeURIComponent(user.id) +
                                  location.search
                                }
                              >
                                查看
                              </Link>
                            )}
                          </td>
                        </tr>
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {nextCursor && (
              <button
                disabled={loading || loadingMore}
                onClick={() => {
                  clearBatchMessages()
                  void loadMore()
                }}
                type="button"
              >
                {loadingMore ? '載入中…' : '載入更多'}
              </button>
            )}
            {users.length > 0 && !detailUserId && (
              <BatchActionBar
                label="批次帳號操作"
                actions={
                  <>
                    <p>已選取 {selectedUsers.length} 個帳號。</p>
                    <button
                      className="btn btn-danger-outline"
                      disabled={
                        selectedUsers.length === 0 ||
                        selectedUsers.some(
                          (user) => !user.is_active || user.is_system,
                        ) ||
                        batchDeactivationLoading ||
                        batchDeactivationBusy ||
                        batchActivationBusy
                      }
                      onClick={() => void prepareBatchDeactivation()}
                      type="button"
                    >
                      {batchDeactivationLoading
                        ? '正在檢查帳號…'
                        : '批次停用帳號'}
                    </button>
                    {currentUser.is_admin &&
                      selectedUsers.length > 0 &&
                      selectedUsers.every(
                        (user) => !user.is_active && !user.is_system,
                      ) && (
                        <button
                          disabled={
                            batchActivationLoading || batchActivationBusy
                          }
                          onClick={() => void prepareBatchActivation()}
                          type="button"
                        >
                          {batchActivationLoading
                            ? '正在載入恢復項目…'
                            : '批次啟用帳號'}
                        </button>
                      )}
                  </>
                }
                feedback={
                  <>
                    {batchDeactivationError && (
                      <Notice variant="error">{batchDeactivationError}</Notice>
                    )}
                    {batchDeactivationNotice && (
                      <Notice>{batchDeactivationNotice}</Notice>
                    )}
                    {batchActivationError && (
                      <Notice variant="error">{batchActivationError}</Notice>
                    )}
                    {batchActivationNotice && (
                      <Notice>{batchActivationNotice}</Notice>
                    )}
                  </>
                }
                confirmation={
                  <>
                    {batchActivationPreview && (
                      <ConfirmBox
                        busy={batchActivationBusy}
                        hideConfirm={eligibleBatchCount === 0}
                        confirmLabel={
                          batchActivationBusy
                            ? '正在啟用帳號…'
                            : '確認啟用帳號'
                        }
                        label="批次啟用確認"
                        onCancel={() => {
                          setBatchActivationPreview(null)
                          clearBatchMessages()
                        }}
                        onConfirm={confirmBatchActivation}
                        role="region"
                      >
                        {eligibleBatchCount > 0 && (
                          <p>
                            請逐一確認每個帳號要恢復的專案成員身分與未完成的查驗單。
                          </p>
                        )}
                        {batchActivationPreview.previews.map((preview) => (
                          <RestoreChoices
                            key={preview.user_id}
                            name={
                              batchActivationPreview.users.find(
                                (user) => user.id === preview.user_id,
                              )?.name_zh ?? preview.username
                            }
                            preview={preview}
                            selection={
                              batchRestoreSelections[preview.user_id] ??
                              emptyRestorePreviewSelection()
                            }
                            disabled={batchActivationBusy}
                            onChange={(selection) =>
                              setBatchRestoreSelections((current) => ({
                                ...current,
                                [preview.user_id]: selection,
                              }))
                            }
                          />
                        ))}
                      </ConfirmBox>
                    )}
                    {batchDeactivationPreview && (
                      <ConfirmBox
                        busy={batchDeactivationBusy}
                        confirmLabel={
                          batchDeactivationBusy
                            ? '正在停用帳號…'
                            : '確認停用帳號'
                        }
                        label="批次停用確認"
                        onCancel={cancelBatchDeactivation}
                        onConfirm={confirmBatchDeactivation}
                        role="region"
                        variant="danger"
                      >
                        <h2>
                          停用 {batchDeactivationPreview.users.length} 個帳號？
                        </h2>
                        <DeactivationConsequences
                          count={batchDeactivationPreview.users.length}
                        />
                        <p>要停用的帳號：</p>
                        <ul aria-label="要停用的帳號">
                          {batchDeactivationPreview.users.map((user) => (
                            <li key={user.id}>
                              {user.name_zh || user.username}（{user.username}
                              ）
                            </li>
                          ))}
                        </ul>
                        {batchDeactivationPreview.projects.length > 0 && (
                          <div>
                            <p>
                              停用後下列專案將沒有啟用中的管理成員；請先安排接手者。
                            </p>
                            <ul>
                              {batchDeactivationPreview.projects.map(
                                (project) => (
                                  <li key={project.id}>
                                    <Link
                                      to={`/projects/${project.id}/sheets`}
                                    >
                                      {project.project_code}／{project.name}
                                    </Link>
                                  </li>
                                ),
                              )}
                            </ul>
                          </div>
                        )}
                        <DeactivationReassignmentLinks
                          projects={
                            batchDeactivationPreview.reassignmentProjects
                          }
                        />
                      </ConfirmBox>
                    )}
                  </>
                }
              />
            )}
          </div>
        </>
      )}
    </section>
  )
}

/** 清單已有公司名稱時不依賴選項載入，避免未開表單就顯示不完整。 */
function companyLabel(user: User, companies: Company[]): string {
  const name =
    user.company_name ??
    companies.find((company) => company.id === user.company_id)?.name
  if (!user.company_id) {
    return '未連結'
  }
  if (!name) return '已連結公司'
  return user.department ? `${name}／${user.department}` : name
}

/**
 * 人員管理者重新啟用「擔任經理的人」時只能全部還原：不還原等於把這個人
 * 移出經理職位，而移出經理只有 Admin 能處理（裁定 2、9）。
 */
function managerRestoreLocked(
  user: User,
  preview: RestorePreview | RestorePreviewSummary,
): boolean {
  return (
    'role_summary' in preview &&
    !user.is_admin &&
    (preview.manager_project_count ?? 0) > 0
  )
}

/**
 * 逐項清單中每個專案「回去後的角色」（#1071 裁定）：原為經理而專案已有
 * 其他經理時是工程師，並註明原因；舊後端沒回欄位時不顯示。
 */
function restoredRoleNote(
  member: RestorePreview['project_memberships'][number],
): string {
  const restored = member.restored_role_id
  if (restored === undefined) return ''
  const name =
    member.restored_role_name ?? (restored ? ROLE_LABELS[restored] : null)
  if (!name) return ''
  const demoted = member.role_id === 'manager' && restored !== 'manager'
  return ` 回去後的角色：${name}${demoted ? '（已有其他專案經理）' : ''}`
}

/** 將恢復的管理權、角色與經理數的白話說明（裁定 9）。 */
function RestoreImpact({
  preview,
}: {
  preview: RestorePreview | RestorePreviewSummary
}) {
  const rights = [
    preview.management_rights?.people && '人員管理',
    preview.management_rights?.all_projects && '跨專案管理',
    preview.management_rights?.templates && '範本管理',
  ].filter(Boolean)
  return (
    <>
      <p>
        擔任專案經理的專案數：
        {preview.manager_project_count ?? 0}
      </p>
      <p>將恢復的管理權：{rights.length ? rights.join('、') : '無'}</p>
    </>
  )
}

/**
 * 人員管理者看不到專案與任務名稱，只能依摘要選擇「全部還原」或「全部不
 * 還原」；要逐項選擇請洽系統管理員（裁定 9）。
 */
function RestoreSummaryChoice({
  preview,
  name,
  selection,
  onChange,
  restoreAllOnly = false,
}: {
  preview: RestorePreviewSummary
  name: string
  selection: RestorePreviewSelection
  onChange: (value: RestorePreviewSelection) => void
  /** 此人擔任經理：「全部不還原」停用，只能全部還原。 */
  restoreAllOnly?: boolean
}) {
  return (
    <fieldset>
      <legend>
        {name || preview.username}（{preview.username}）
      </legend>
      <p>
        參與專案數：{preview.project_count}；未完成查驗單的建議指派數：
        {preview.task_count}
      </p>
      {preview.role_summary.map((item) => (
        <p key={item.role_id ?? 'none'}>
          {item.role_name ?? '尚未指定角色'}：{item.count} 個專案
        </p>
      ))}
      {(preview.manager_demoted_count ?? 0) > 0 && (
        <p>
          {`其中 ${preview.manager_demoted_count} 個專案已有其他經理，回去後改為工程師`}
        </p>
      )}
      <RestoreImpact preview={preview} />
      <label>
        <input
          checked={selection.restore_all !== true}
          disabled={restoreAllOnly}
          name="restore-mode"
          onChange={() =>
            onChange({ project_ids: [], task_ids: [], restore_all: false })
          }
          type="radio"
        />
        全部不還原（移出所有專案）
        {restoreAllOnly && (
          <span> 此人是專案經理，移出經理須由系統管理員處理</span>
        )}
      </label>
      <label>
        <input
          checked={selection.restore_all === true}
          name="restore-mode"
          onChange={() =>
            onChange({ project_ids: [], task_ids: [], restore_all: true })
          }
          type="radio"
        />
        全部還原
      </label>
    </fieldset>
  )
}

/** 讓 Admin 對預覽中的資料逐項選擇，避免整包復原過期授權。 */
function RestoreChoices({
  preview,
  name,
  selection,
  onChange,
  disabled = false,
}: {
  disabled?: boolean
  name: string
  preview: RestorePreview
  selection: {
    project_ids: string[]
    task_ids: string[]
  }
  onChange: (value: typeof selection) => void
}) {
  const hasRestorableContent =
    preview.project_memberships.length > 0 || preview.tasks.length > 0

  function toggle<K extends keyof typeof selection>(key: K, value: string) {
    const current = selection[key]
    onChange({
      ...selection,
      [key]: current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value],
    })
  }

  return (
    <fieldset disabled={disabled}>
      <legend>
        {name || preview.username}（{preview.username}）
      </legend>
      <RestoreImpact preview={preview} />
      {!hasRestorableContent ? (
        <p>這個帳號沒有需要恢復的專案成員身分。</p>
      ) : (
        <>
          {preview.project_memberships.length > 0 && (
            <section>
              <h4>選擇要恢復的專案成員身分</h4>
              {preview.project_memberships.map((member) => (
                <label key={member.project_id}>
                  <input
                    checked={selection.project_ids.includes(member.project_id)}
                    onChange={() => toggle('project_ids', member.project_id)}
                    type="checkbox"
                  />
                  {member.project_code}／{member.project_name}
                  {member.role_id
                    ? `（${member.role_name ?? ROLE_LABELS[member.role_id] ?? ''}）`
                    : ''}
                  {restoredRoleNote(member)}
                </label>
              ))}
            </section>
          )}
          {preview.tasks.length > 0 && (
            <section>
              <h4>選擇要保留的未完成查驗單建議指派</h4>
              {preview.tasks.map((task) => (
                <label key={task.task_id}>
                  <input
                    checked={selection.task_ids.includes(task.task_id)}
                    onChange={() => toggle('task_ids', task.task_id)}
                    type="checkbox"
                  />
                  {task.name}（
                  {STATUS_BADGES[task.status as BadgeStatus]?.label ??
                    '未完成'}
                  ）
                </label>
              ))}
            </section>
          )}
        </>
      )}
    </fieldset>
  )
}

/** 將離頁守衛獨立掛載，讓外層接管導覽時不重複攔截。 */
function UsersNavigationGuard({
  guardRef,
  hasUnsavedChanges,
}: {
  guardRef: MutableRefObject<{
    allowNavigation: (action: () => void) => void
  } | null>
  hasUnsavedChanges: boolean
}) {
  const guard = navigationGuard.useUnsavedNavigationGuard(hasUnsavedChanges)
  useEffect(() => {
    guardRef.current = guard
    return () => {
      if (guardRef.current === guard) guardRef.current = null
    }
  }, [guard, guardRef])
  return <UnsavedLeaveBox guard={guard} />
}

/** 帳號基本資料的獨立草稿，將未儲存狀態交給頁面統一保護。 */
function UserDetailsForm({
  user,
  busy,
  emailNeedsAdmin = false,
  error,
  errorFocusRequest,
  onCancel,
  onSave,
  onDirtyChange,
}: {
  user: User
  /** 任何一個動作進行中就停用儲存，與送出防護的範圍一致。 */
  busy: boolean
  /** 待接受且已持有管理權的帳號，Email 只有系統管理員能更正。 */
  emailNeedsAdmin?: boolean
  error: string
  errorFocusRequest: number | undefined
  onCancel: () => void
  onDirtyChange: (dirty: boolean) => void
  onSave: (fields: {
    username: string
    email: string
    name_zh: string
    name_en: string | null
  }) => Promise<void>
}) {
  const [username, setUsername] = useState(user.username)
  const [email, setEmail] = useState(user.email ?? '')
  const [nameZh, setNameZh] = useState(user.name_zh ?? '')
  const [nameEn, setNameEn] = useState(user.name_en ?? '')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [errorAttempt, setErrorAttempt] = useState(0)
  const focusedErrorAttempt = useRef(0)
  const dirty = Boolean(
    username !== user.username ||
    email !== (user.email ?? '') ||
    nameZh !== (user.name_zh ?? '') ||
    nameEn !== (user.name_en ?? ''),
  )

  useEffect(() => {
    onDirtyChange(dirty)
  }, [dirty, onDirtyChange])

  useEffect(() => {
    // 只有再次送出才跳到錯誤欄位，修正其他欄位時保留游標。
    if (!errorAttempt || focusedErrorAttempt.current === errorAttempt) return
    focusedErrorAttempt.current = errorAttempt
    const firstError = [
      'user-edit-username',
      'user-edit-email',
      'user-edit-name-zh',
    ].find(
      (id) =>
        document.getElementById(id)?.getAttribute('aria-invalid') === 'true',
    )
    document.getElementById(firstError ?? '')?.focus()
  }, [errorAttempt, fieldErrors])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const usernameInput = event.currentTarget.elements.namedItem(
      'username',
    ) as HTMLInputElement
    const emailInput = event.currentTarget.elements.namedItem(
      'email',
    ) as HTMLInputElement
    const nameInput = event.currentTarget.elements.namedItem(
      'name-zh',
    ) as HTMLInputElement
    const nextErrors: Record<string, string> = {}
    if (!usernameInput.checkValidity()) {
      nextErrors.username = username.trim()
        ? '帳號名稱格式不符。請修正帳號名稱後再試一次。'
        : '帳號名稱尚未填寫。請輸入有效的帳號名稱。'
    }
    if (!emailInput.checkValidity()) {
      nextErrors.email = email.trim()
        ? 'Email 格式不完整。請輸入有效的 Email 地址。'
        : 'Email 尚未填寫。請輸入可接收通知的 Email 地址。'
    }
    if (!nameInput.checkValidity()) {
      nextErrors.nameZh = '中文姓名尚未填寫。請輸入帳號的姓名。'
    }
    setFieldErrors(nextErrors)
    if (Object.keys(nextErrors).length) {
      setErrorAttempt((attempt) => attempt + 1)
      return
    }
    return onSave({
      username,
      email,
      name_zh: nameZh,
      name_en: nameEn || null,
    })
  }

  return (
    <Form
      error={
        error
          ? `${error.replace(/[。.!?]+$/, '')}。請檢查修改內容後再試一次。`
          : ''
      }
      errorFocusRequest={errorFocusRequest}
      errorTabIndex={-1}
      onSubmit={submit}
      noValidate
      unexpectedErrorMessage="修改帳號失敗。請檢查資料後再試一次，或聯絡系統管理員。"
    >
      <h3 className="account-edit-title">修改人員資料</h3>
      <FormErrorSummary
        errors={Object.entries(fieldErrors).map(([field, message]) => ({
          fieldId:
            field === 'username'
              ? 'user-edit-username'
              : field === 'email'
                ? 'user-edit-email'
                : 'user-edit-name-zh',
          fieldLabel:
            field === 'username'
              ? '帳號名稱'
              : field === 'email'
                ? 'Email'
                : '中文姓名',
          message,
        }))}
        focusRequest={0}
      />
      <FormGroup title="人員資料" description="修改登入名稱與姓名資料。">
        <FormField
          label="帳號名稱"
          id="user-edit-username"
          required
          error={fieldErrors.username}
        >
          {(control) => (
            <input
              {...control}
              name="username"
              onChange={(event) => {
                setUsername(event.target.value)
                setFieldErrors(
                  clearValidControlError(
                    fieldErrors,
                    'username',
                    event.target,
                  ),
                )
              }}
              required
              value={username}
            />
          )}
        </FormField>
        <FormField
          label="Email"
          id="user-edit-email"
          required
          error={fieldErrors.email}
        >
          {(control) => (
            <input
              {...control}
              disabled={emailNeedsAdmin}
              name="email"
              onChange={(event) => {
                setEmail(event.target.value)
                setFieldErrors(
                  clearValidControlError(fieldErrors, 'email', event.target),
                )
              }}
              required
              type="email"
              value={email}
            />
          )}
        </FormField>
        <p>
          {emailNeedsAdmin
            ? '此帳號具有管理權，更正 Email 請找系統管理員。'
            : '若系統已啟用郵件，修改 Email 會寄確認信給本人，新信箱確認後才生效；確認前仍用舊信箱。'}
        </p>
        {user.pending_email ? (
          <p>待本人確認的新信箱：{user.pending_email}</p>
        ) : null}
        <FormField
          label="中文姓名"
          id="user-edit-name-zh"
          required
          error={fieldErrors.nameZh}
        >
          {(control) => (
            <input
              {...control}
              name="name-zh"
              onChange={(event) => {
                setNameZh(event.target.value)
                setFieldErrors(
                  clearValidControlError(fieldErrors, 'nameZh', event.target),
                )
              }}
              required
              value={nameZh}
            />
          )}
        </FormField>
        <FormField label="英文姓名">
          {(control) => (
            <input
              {...control}
              onChange={(event) => setNameEn(event.target.value)}
              value={nameEn}
            />
          )}
        </FormField>
      </FormGroup>
      <button onClick={onCancel} type="button">
        取消
      </button>
      <FormSubmitButton className="btn-primary" disabled={busy}>
        儲存資料
      </FormSubmitButton>
    </Form>
  )
}

/** 公司連結與公司內資料一起編輯，避免拆次儲存留下不一致資料。 */
function CompanyLinkForm({
  user,
  busy,
  companies,
  error,
  errorFocusRequest,
  onCancel,
  onSave,
  onDirtyChange,
}: {
  user: User
  /** 任何一個動作進行中就停用儲存，與送出防護的範圍一致。 */
  busy: boolean
  companies: Company[]
  error: string
  errorFocusRequest: number | undefined
  onCancel: () => void
  onDirtyChange: (dirty: boolean) => void
  onSave: (
    companyId: string | null,
    fields: Pick<User, 'department' | 'location' | 'employee_no'>,
  ) => Promise<void>
}) {
  const [companyId, setCompanyId] = useState(user.company_id ?? '')
  const [department, setDepartment] = useState(user.department ?? '')
  const [location, setLocation] = useState(user.location ?? '')
  const [employeeNo, setEmployeeNo] = useState(user.employee_no ?? '')
  const disabled = companyId === ''
  const dirty = Boolean(
    companyId !== (user.company_id ?? '') ||
    department !== (user.department ?? '') ||
    location !== (user.location ?? '') ||
    employeeNo !== (user.employee_no ?? ''),
  )

  useEffect(() => {
    onDirtyChange(dirty)
  }, [dirty, onDirtyChange])

  // DOM-R47：工號、部門與地點屬於公司，不能沿用到另一家公司。
  // 選回原公司時取回原值，避免誤切選項後必須重填原有公司資料。
  function changeCompany(value: string) {
    setCompanyId(value)
    if (value === user.company_id) {
      setDepartment(user.department ?? '')
      setLocation(user.location ?? '')
      setEmployeeNo(user.employee_no ?? '')
    } else {
      setDepartment('')
      setLocation('')
      setEmployeeNo('')
    }
  }

  return (
    <Form
      error={error}
      errorFocusRequest={errorFocusRequest}
      errorTabIndex={-1}
      onSubmit={() =>
        onSave(companyId || null, {
          department: disabled ? null : department || null,
          location: disabled ? null : location || null,
          employee_no: disabled ? null : employeeNo || null,
        })
      }
    >
      <h3>連結公司</h3>
      <FormGroup title="公司資料">
        <FormField label="公司">
          {(control) => (
            <select
              {...control}
              onChange={(event) => changeCompany(event.target.value)}
              value={companyId}
            >
              <option value="">未連結公司</option>
              {companies
                .filter(
                  (company) => company.is_active || company.id === companyId,
                )
                .map((company) => (
                  <option key={company.id} value={company.id}>
                    {company.name}
                    {!company.is_active ? '（已停用）' : ''}
                  </option>
                ))}
            </select>
          )}
        </FormField>
        <FormField
          label="部門"
          description={disabled ? NEEDS_COMPANY_HINT : undefined}
        >
          {(control) => (
            <input
              {...control}
              disabled={disabled}
              onChange={(event) => setDepartment(event.target.value)}
              value={department}
            />
          )}
        </FormField>
        <FormField
          label="地點"
          description={disabled ? NEEDS_COMPANY_HINT : undefined}
        >
          {(control) => (
            <input
              {...control}
              disabled={disabled}
              onChange={(event) => setLocation(event.target.value)}
              value={location}
            />
          )}
        </FormField>
        <FormField
          label="工號"
          description={disabled ? NEEDS_COMPANY_HINT : undefined}
        >
          {(control) => (
            <input
              {...control}
              disabled={disabled}
              onChange={(event) => setEmployeeNo(event.target.value)}
              value={employeeNo}
            />
          )}
        </FormField>
      </FormGroup>
      <button onClick={onCancel} type="button">
        取消
      </button>
      <FormSubmitButton className="btn-primary" disabled={busy}>
        儲存公司連結
      </FormSubmitButton>
    </Form>
  )
}
