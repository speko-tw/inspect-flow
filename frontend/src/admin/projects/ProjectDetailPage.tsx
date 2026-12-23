import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react'
import {
  Link,
  useLocation,
  useMatch,
  useNavigate,
  useParams,
} from 'react-router'

import { BottomBar, EmptyState, DataTable } from '../../components'
import { useCurrentUser } from '../../auth/useCurrentUser'
import { getUser } from '../api'
import AccessDeniedPage from '../../components/layout/AccessDeniedPage'
import { isForbidden } from '../../http'
import { BackLink } from '../../layout/BackLink'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { Notice } from '../../ui/Notice'
import { UnsavedLeaveBox } from '../../ui/navigation'
import * as navigationGuard from '../../ui/navigation'
import { blockImeEnter, useSubmitGuard } from '../../ui/submitGuard'
import { revealElement } from '../../ui/reveal'
import { ManagementApiError, managementErrorMessage } from '../api'
import { isResourceId } from '../../resourceId'
import { FormError, RequiredMark } from '../../ui/Form'
import { ACCOUNT_LABEL } from '../../layout/navigationLabels'
import MemberRoleFields from './MemberRoleFields'
import { RoleAssignmentSummary } from './RoleAssignmentSummary'
import {
  useProjectCode,
  useProjectLifecycleState,
} from '../projectHome/ProjectSectionShell'
import RoleCapabilityBadge from './RoleCapabilityBadge'
import {
  CANDIDATE_TRUNCATED_HINT,
  useCandidateSearch,
} from './useCandidateSearch'
import {
  addProjectMember,
  getProject,
  listAssignableRoles,
  searchMemberCandidates,
  listProjectMembers,
  personLabel,
  removeProjectMember,
  setProjectMemberRole,
  setProjectMemberRolesBatch,
  transferProjectManager,
  type MemberCandidate,
  type Project,
  type ProjectMember,
  type Role,
} from './api'
import './ProjectMembers.css'
import './ProjectCards.css'

// ADM-R20：加入成員與修改角色必須選一個固定角色；資料層仍可能有尚未
// 轉換的舊成員（#1083），所以只有 API 會擋。
const ROLES_REQUIRED_TEXT = '請選擇一個角色。'

// 訊息只顯示在發生的地方，並在下一次操作前清掉，不殘留舊訊息。
type Scope = 'add' | 'edit' | 'remove'

/** 角色欄位的驗證錯誤（`/role_id`）要顯示在角色欄旁（ADM-R26）。 */
function isRolesRequired(caught: unknown): boolean {
  return (
    caught instanceof ManagementApiError &&
    caught.status === 422 &&
    caught.fields?.some((field) => field.path === '/role_id') === true
  )
}

// 每支 API 各自記錄結果：任何一支失敗只影響它自己的區塊（#481）。
type Loaded<T> =
  | { status: 'loading' }
  | { status: 'ready'; data: T }
  | {
      status: 'failed'
      message: string
      forbidden: boolean
      notFound: boolean
    }

const LOADING = { status: 'loading' } as const

function failure(caught: unknown): Loaded<never> {
  return {
    status: 'failed',
    message: managementErrorMessage(caught),
    forbidden: isForbidden(caught),
    notFound: caught instanceof ManagementApiError && caught.status === 404,
  }
}

function dataOf<T>(state: Loaded<T[]>): T[] {
  return state.status === 'ready' ? state.data : []
}

const REASON_REQUIRED_TEXT = '降級或移出專案經理須填寫原因。'
const REASON_TOO_LONG_TEXT = '原因請在 500 字以內。'
// 批次只送角色、沒有原因欄；Admin 勾到經理要降級時後端回 `/reason`。
const BATCH_REASON_TEXT =
  '降級專案經理須填寫原因，請改用該成員的「修改角色」。'

/** 後端指到 `/reason` 的欄位錯誤；系統管理員才會看到原因欄。 */
function reasonFieldError(caught: unknown): string | null {
  if (!(caught instanceof ManagementApiError)) return null
  const field = caught.fields?.find((item) => item.path === '/reason')
  if (!field) return null
  return field.code === 'field.too_long'
    ? REASON_TOO_LONG_TEXT
    : REASON_REQUIRED_TEXT
}

/**
 * 把後端的成員規則錯誤碼轉成白話訊息；不是這幾種就回 `null`，由呼叫
 * 端走通用錯誤。後端才是限制的依據（DOM-R67、DOM-R70）。
 */
function assignmentError(caught: unknown): string | null {
  if (!(caught instanceof ManagementApiError)) return null
  if (caught.code === 'project.member_self_role_change') {
    return '不能修改自己的專案角色。'
  }
  if (caught.code === 'project.manager_protected') {
    return '專案經理不能由一般操作降級或移出，請洽系統管理員。'
  }
  if (caught.code === 'project.last_manager') {
    return '這是專案最後一位經理，請先指定接手的經理。'
  }
  if (caught.code === 'project.manager_transfer_invalid') {
    return '目前或新的專案經理不符合轉移條件，請重新選擇。'
  }
  if (caught.code === 'project.manager_already_assigned') {
    return '這個專案已有啟用中的專案經理，請重新載入名冊。'
  }
  return null
}

function revealMemberAlert(alert: HTMLParagraphElement | null) {
  if (!alert) return
  // #734 T7：長訊息從頂端可讀，短訊息就近顯示，再以 preventScroll 聚焦。
  const block =
    alert.getBoundingClientRect().height > window.innerHeight * 0.8
      ? 'start'
      : 'nearest'
  alert.scrollIntoView?.({ block })
  alert.focus({ preventScroll: true })
}

function memberAccountPath(member: ProjectMember): string {
  const path = `/accounts/${encodeURIComponent(member.user_id)}`
  return path
}

function memberEditPath(listPath: string, member: ProjectMember): string {
  const userId = encodeURIComponent(member.user_id)
  const path = `${listPath}/${userId}/edit`
  return path
}

function memberEditLabel(member: ProjectMember): string {
  const label = `修改「${personLabel(member)}」的角色`
  return label
}

function memberRemoveLabel(member: ProjectMember): string {
  const label = `將「${personLabel(member)}」移出專案`
  return label
}

function isDeletedMember(member: ProjectMember): boolean {
  return member.username.startsWith('deleted-')
}

/** 依 ADM-R52 按路由呈現成員清單、加入表單或角色編輯表單。 */
export default function ProjectDetailPage() {
  const { projectId = '', userId = '' } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const isAddPage = useMatch('/projects/:projectId/members/new') !== null
  const isEditPage =
    useMatch('/projects/:projectId/members/:userId/edit') !== null
  const mode = isAddPage ? 'add' : isEditPage ? 'edit' : 'list'
  const memberListPath = `/projects/${encodeURIComponent(projectId)}/members`
  const returnTo = memberReturnPath(
    projectId,
    (location.state as { returnTo?: unknown } | null)?.returnTo,
  )
  const routeState = location.state as {
    returnTo?: unknown
    projectListReturnTo?: unknown
  } | null
  const projectListReturnTo =
    routeState?.projectListReturnTo ?? routeState?.returnTo
  // 換專案時整頁重來，不沿用上一個專案的候選與角色。
  return (
    <ProjectMembersSection
      key={projectId}
      mode={mode}
      memberListPath={memberListPath}
      navigate={navigate}
      projectId={projectId}
      projectListReturnTo={projectListReturnTo}
      returnTo={returnTo}
      userId={userId}
    />
  )
}

function memberReturnPath(projectId: string, value: unknown): string {
  // ADM-R52：只允許站內成員清單或有效帳號詳情，避免越權／外站導向。
  const listPath = `/projects/${encodeURIComponent(projectId)}/members`
  if (value === listPath) return listPath
  const accountMatch =
    typeof value === 'string' && /^\/accounts\/([^/?#]+)$/.exec(value)
  if (accountMatch && isResourceId(accountMatch[1])) {
    return `/accounts/${encodeURIComponent(accountMatch[1])}`
  }
  return listPath
}

/**
 * 專案成員區段：加入成員、修改角色、移出與批次指派（ADM-R20～
 * ADM-R22、ADM-R13）。
 *
 * 所有成員可讀名冊；只有管理者取得角色與候選資料並看到管理操作。
 */
function ProjectMembersSection({
  mode,
  memberListPath,
  navigate,
  projectId,
  projectListReturnTo,
  returnTo,
  userId,
}: {
  mode: 'list' | 'add' | 'edit'
  memberListPath: string
  navigate: ReturnType<typeof useNavigate>
  projectId: string
  projectListReturnTo: unknown
  returnTo: string
  userId: string
}) {
  const { user: currentUser } = useCurrentUser()
  const shellProjectCode = useProjectCode()
  const isAdmin = currentUser.is_admin
  const [projectState, setProjectState] = useState<Loaded<Project>>(LOADING)
  const [membersState, setMembersState] =
    useState<Loaded<ProjectMember[]>>(LOADING)
  // 候選人改為伺服器端搜尋（至少 2 字、一次 20 筆），不一次抓全部。
  const searchCandidates = useCallback(
    (q: string) => searchMemberCandidates(projectId, q),
    [projectId],
  )
  const candidateSearch = useCandidateSearch(searchCandidates)
  const [pickedCandidate, setPickedCandidate] =
    useState<MemberCandidate | null>(null)
  const [rolesState, setRolesState] = useState<Loaded<Role[]>>(LOADING)
  const [reloadKey, setReloadKey] = useState(0)
  const [manualReloadProject, setManualReloadProject] = useState('')
  const reloadManualPending = useRef('')
  const [manualReloadRequest, setManualReloadRequest] = useState(0)
  const [rolesRefreshing, setRolesRefreshing] = useState(false)
  const [busy, setBusy] = useState(false)
  const guard = useSubmitGuard()
  const [message, setMessage] = useState<{
    scope: Scope
    text: string
  } | null>(null)
  const memberMessageRef = useRef<HTMLParagraphElement | null>(null)
  const [notice, setNotice] = useState('')
  const [rowNotice, setRowNotice] = useState<{
    userId: string
    text: string
  }>()
  const memberRows = useRef(new Map<string, HTMLTableRowElement>())
  const [highlightedMemberId, setHighlightedMemberId] = useState<
    string | null
  >(null)
  const [batchRoleError, setBatchRoleError] = useState('')
  const batchRoleErrorRef = useRef<HTMLParagraphElement | null>(null)
  const [batchRoleNotice, setBatchRoleNotice] = useState('')
  const batchRoleNoticeRef = useRef<HTMLParagraphElement | null>(null)
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([])
  const [batchRoleId, setBatchRoleId] = useState('')
  const [batchConfirmManager, setBatchConfirmManager] = useState(false)
  const [transferTarget, setTransferTarget] = useState('')
  const [transferRole, setTransferRole] = useState('engineer')
  const [transferLeave, setTransferLeave] = useState(false)
  const [transferReason, setTransferReason] = useState('')
  const [transferSource, setTransferSource] = useState(
    isAdmin ? '' : currentUser.id,
  )
  const [transferExpanded, setTransferExpanded] = useState(false)
  const [confirmTransfer, setConfirmTransfer] = useState(false)
  const [transferError, setTransferError] = useState('')

  // 加入表單草稿只在新增路由內保留；確認離開後由路由身分重設。
  const [newUserId, setNewUserId] = useState('')
  const [newRoleId, setNewRoleId] = useState('')
  const [confirmManagerAdd, setConfirmManagerAdd] = useState(false)
  const [addManagerError, setAddManagerError] = useState('')
  const addManagerRef = useRef<HTMLInputElement>(null)
  const [formRouteKey, setFormRouteKey] = useState(`${mode}:${userId}`)
  const [userError, setUserError] = useState('')
  const [rolesError, setRolesError] = useState('')
  const userRef = useRef<HTMLSelectElement>(null)
  const addRolesRef = useRef<HTMLInputElement>(null)

  // 修改角色（獨立畫面）。
  const [editing, setEditing] = useState<{
    member: ProjectMember
    roleId: string
    error: string
    // 系統管理員降級專案經理時必填的原因（裁定 2）。
    reason: string
    reasonError: string
    confirmManager: boolean
    confirmManagerError: string
    confirmDiscard: boolean
  } | null>(null)
  const reasonRef = useRef<HTMLInputElement>(null)
  const editManagerRef = useRef<HTMLInputElement>(null)
  const removeReasonRef = useRef<HTMLInputElement>(null)
  const [removeReason, setRemoveReason] = useState('')
  const [removeReasonError, setRemoveReasonError] = useState('')
  const currentFormRouteKey = `${mode}:${userId}`
  if (formRouteKey !== currentFormRouteKey) {
    // ADM-R52：確認離開表單後丟棄草稿；被 guard 攔下時保留草稿。
    setFormRouteKey(currentFormRouteKey)
    setNewUserId('')
    setNewRoleId('')
    setConfirmManagerAdd(false)
    setUserError('')
    setRolesError('')
    setMessage(null)
    setEditing(null)
  }
  const editingDirty = Boolean(
    editing && editing.roleId !== (editing.member.role_id ?? ''),
  )
  const addDirty = Boolean(newUserId || newRoleId)
  const leaveGuard = navigationGuard.useUnsavedNavigationGuard(
    (mode === 'edit' && editingDirty) || (mode === 'add' && addDirty),
  )
  const editRolesRef = useRef<HTMLInputElement>(null)
  const editHeadingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (message) revealMemberAlert(memberMessageRef.current)
  }, [message])

  useEffect(() => {
    if (
      mode !== 'list' ||
      !rowNotice ||
      membersState.status !== 'ready' ||
      rolesState.status === 'loading' ||
      rolesRefreshing ||
      (isAdmin && projectState.status === 'loading')
    ) {
      return
    }
    const row = memberRows.current.get(rowNotice.userId)
    if (!row) return
    revealElement(row, 'nearest')
    setHighlightedMemberId(rowNotice.userId)
    const timer = window.setTimeout(() => {
      setHighlightedMemberId((current) =>
        current === rowNotice.userId ? null : current,
      )
    }, 1800)
    return () => window.clearTimeout(timer)
  }, [
    isAdmin,
    membersState,
    mode,
    projectState.status,
    rolesState.status,
    rolesRefreshing,
    rowNotice,
  ])

  useEffect(() => {
    if (batchRoleError) revealMemberAlert(batchRoleErrorRef.current)
  }, [batchRoleError])

  useEffect(() => {
    if (!batchRoleNotice) return
    // UDS-R18：成功會卸載批次列，結果接手消失的觸發鈕焦點。
    revealElement(batchRoleNoticeRef.current)
    batchRoleNoticeRef.current?.focus({ preventScroll: true })
  }, [batchRoleNotice])

  const [removing, setRemoving] = useState<ProjectMember | null>(null)

  useEffect(() => {
    setManualReloadProject(
      reloadManualPending.current === projectId ? projectId : '',
    )
    reloadManualPending.current = ''
    let active = true
    function track<T>(load: Promise<T>, set: (next: Loaded<T>) => void) {
      load.then(
        (data) => {
          if (active) set({ status: 'ready', data })
        },
        (caught: unknown) => {
          if (active) set(failure(caught))
        },
      )
    }
    track(listProjectMembers(projectId), setMembersState)
    // 專案基本資料只給系統管理員看；專案身分由外層區段殼顯示，
    // 內業不必為此多打一支需要別的權限的 API。
    if (isAdmin) track(getProject(projectId), setProjectState)
    return () => {
      active = false
    }
  }, [projectId, reloadKey, isAdmin])

  const self =
    membersState.status === 'ready'
      ? membersState.data.find((member) => member.user_id === currentUser.id)
      : undefined
  // 專案經理不讀專案基本資料，狀態以外層區段殼為準（DOM-R94）；
  // 管理者另有的專案資料同樣不得讓寫入入口重新出現。
  const lifecycleState = useProjectLifecycleState()
  const canManage =
    (isAdmin || self?.role_id === 'manager') &&
    lifecycleState === 'ACTIVE' &&
    (projectState.status !== 'ready' ||
      (projectState.data.lifecycle_state ?? 'ACTIVE') === 'ACTIVE')
  const [adminCompanyName, setAdminCompanyName] = useState<
    string | null | undefined
  >(undefined)

  const operatorCompanyName = isAdmin ? adminCompanyName : self?.company_name
  // R85 暫以操作者公司比較；Admin 不一定是專案成員，需另查本人公司。
  // ProjectCompany（#922）完成後應重新檢視這個比較基準。
  const companyReminder =
    !pickedCandidate || (isAdmin && !operatorCompanyName)
      ? ''
      : !operatorCompanyName || !pickedCandidate.company_name
        ? '您或此人的公司資料尚未填寫，確認後仍可加入專案。'
        : operatorCompanyName.toLowerCase() ===
            pickedCandidate.company_name.toLowerCase()
          ? ''
          : '此人與您的公司不同，仍可加入專案。'

  useEffect(() => {
    if (!isAdmin) return
    let active = true
    getUser(currentUser.id).then(
      (user) => {
        if (active) setAdminCompanyName(user.company_name)
      },
      () => {
        if (active) setAdminCompanyName(null)
      },
    )
    return () => {
      active = false
    }
  }, [currentUser.id, isAdmin])

  useEffect(() => {
    if (!canManage) return
    let active = true
    listAssignableRoles(projectId)
      .then(
        (data) => {
          if (active) setRolesState({ status: 'ready', data })
        },
        (caught: unknown) => {
          if (active) setRolesState(failure(caught))
        },
      )
      .finally(() => {
        if (active) setRolesRefreshing(false)
      })
    return () => {
      active = false
    }
  }, [canManage, projectId, reloadKey])

  const editingMemberId = editing?.member.id
  useEffect(() => {
    // 只在進入修改畫面時移動焦點，不隨勾選變動。
    if (editingMemberId) editHeadingRef.current?.focus()
  }, [editingMemberId])

  function clearMessages() {
    setMessage(null)
    setNotice('')
    setRowNotice(undefined)
    setBatchRoleError('')
    setBatchRoleNotice('')
  }

  /**
   * 批次把選取的成員改成同一個固定角色（ADM-R13）。API 一次原子送出；
   * 任何一位不合規（例如經理不能降級）整批不會變動。
   */
  async function submitBatchRole() {
    if (
      !isAdmin &&
      members.some(
        (member) =>
          selectedMemberIds.includes(member.user_id) &&
          member.role_id === 'manager' &&
          member.user_id !== currentUser.id,
      )
    )
      return
    if (
      roles.find((role) => role.id === batchRoleId)?.role_key === 'manager' &&
      !batchConfirmManager
    ) {
      setBatchRoleError('請確認要批次指派專案經理角色。')
      return
    }
    if (selectedMemberIds.length === 0 || !batchRoleId || !guard.enter())
      return
    clearMessages()
    setBusy(true)
    const items = members
      .filter((member) => selectedMemberIds.includes(member.user_id))
      .map((member) => ({ user_id: member.user_id, role_id: batchRoleId }))
    try {
      await setProjectMemberRolesBatch(projectId, items)
      const role = roles.find((item) => item.id === batchRoleId)
      setBatchRoleNotice(
        `已為 ${items.length} 位成員指派角色「${role?.name ?? ''}」。`,
      )
      setSelectedMemberIds([])
      setBatchRoleId('')
      setBatchConfirmManager(false)
      reload()
    } catch (caught) {
      setBatchRoleError(
        reasonFieldError(caught)
          ? BATCH_REASON_TEXT
          : (assignmentError(caught) ?? managementErrorMessage(caught)),
      )
    } finally {
      guard.leave()
      setBusy(false)
    }
  }

  async function submitAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    clearMessages()
    const missingUser = newUserId === ''
    const missingRoles = newRoleId === ''
    setUserError(missingUser ? '請選擇要加入的成員。' : '')
    setRolesError(missingRoles ? ROLES_REQUIRED_TEXT : '')
    setAddManagerError('')
    if (missingUser) {
      userRef.current?.focus()
      return
    }
    if (missingRoles) {
      addRolesRef.current?.focus()
      return
    }
    if (
      roles.find((role) => role.id === newRoleId)?.role_key === 'manager' &&
      !confirmManagerAdd
    ) {
      setAddManagerError('請確認要指派專案經理角色。')
      addManagerRef.current?.focus()
      return
    }
    if (!guard.enter()) return
    setBusy(true)
    try {
      await addProjectMember(projectId, newUserId, newRoleId)
      const added = pickedCandidate
      const role = roles.find((item) => item.id === newRoleId)
      const projectCode =
        projectState.status === 'ready'
          ? projectState.data.project_code
          : (shellProjectCode ?? '專案')
      // 剛加入的人不該還留在搜尋結果裡：清掉搜尋與已選的人。
      candidateSearch.setQuery('')
      setPickedCandidate(null)
      setNotice(
        `已將「${added ? personLabel(added) : '成員'}」以「${role?.name ?? ''}」加入 ${projectCode}。`,
      )
      setRowNotice({
        userId: newUserId,
        text: `已將「${added ? personLabel(added) : '成員'}」以「${role?.name ?? ''}」加入 ${projectCode}。`,
      })
      reload()
      leaveGuard.allowNavigation(() =>
        navigate(memberListPath, { replace: true }),
      )
    } catch (caught) {
      if (isRolesRequired(caught)) {
        setRolesError(ROLES_REQUIRED_TEXT)
        addRolesRef.current?.focus()
      } else if (
        caught instanceof ManagementApiError &&
        caught.code === 'project.member_self_role_change'
      ) {
        setUserError('不能把自己加入專案。')
        userRef.current?.focus()
      } else if (assignmentError(caught)) {
        setRolesError(assignmentError(caught) ?? '')
        addRolesRef.current?.focus()
      } else {
        setMessage({ scope: 'add', text: managementErrorMessage(caught) })
      }
    } finally {
      guard.leave()
      setBusy(false)
    }
  }

  async function submitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editing) return
    if (!isAdmin && editing.member.user_id === currentUser.id) return
    if (
      !isAdmin &&
      editing.member.role_id === 'manager' &&
      editing.member.user_id !== currentUser.id
    )
      return
    clearMessages()
    if (editing.roleId === '') {
      setEditing({ ...editing, error: ROLES_REQUIRED_TEXT })
      editRolesRef.current?.focus()
      return
    }
    const demotesManager =
      isAdmin &&
      editing.member.role_id === 'manager' &&
      editing.roleId !== 'manager'
    if (
      roles.find((role) => role.id === editing.roleId)?.role_key ===
        'manager' &&
      !editing.confirmManager
    ) {
      setEditing({
        ...editing,
        confirmManagerError: '請確認要指派專案經理角色。',
      })
      editManagerRef.current?.focus()
      return
    }
    const reason = editing.reason.trim()
    if (demotesManager && !reason) {
      setEditing({ ...editing, reasonError: REASON_REQUIRED_TEXT })
      reasonRef.current?.focus()
      return
    }
    if (!guard.enter()) return
    setBusy(true)
    try {
      await setProjectMemberRole(
        projectId,
        editing.member.user_id,
        editing.roleId,
        demotesManager ? reason : undefined,
      )
      const roleName = roles.find((role) => role.id === editing.roleId)?.name
      const projectCode =
        projectState.status === 'ready'
          ? projectState.data.project_code
          : (shellProjectCode ?? '專案')
      setNotice(
        `已將「${personLabel(editing.member)}」在 ${projectCode} 的角色改為「${roleName ?? ''}」。`,
      )
      setRowNotice({
        userId: editing.member.user_id,
        text: `已將「${personLabel(editing.member)}」在 ${projectCode} 的角色改為「${roleName ?? ''}」。`,
      })
      reload()
      leaveGuard.allowNavigation(() => navigate(returnTo, { replace: true }))
    } catch (caught) {
      if (isRolesRequired(caught)) {
        setEditing({ ...editing, error: ROLES_REQUIRED_TEXT })
        editRolesRef.current?.focus()
      } else if (reasonFieldError(caught)) {
        setEditing({ ...editing, reasonError: reasonFieldError(caught) ?? '' })
        reasonRef.current?.focus()
      } else if (assignmentError(caught)) {
        setEditing({ ...editing, error: assignmentError(caught) ?? '' })
        editRolesRef.current?.focus()
      } else {
        setMessage({ scope: 'edit', text: managementErrorMessage(caught) })
      }
    } finally {
      guard.leave()
      setBusy(false)
    }
  }

  function cancelEdit() {
    if (!editing) return
    if (editingDirty && !editing.confirmDiscard) {
      setEditing({ ...editing, confirmDiscard: true })
      return
    }
    setEditing(null)
    navigate(returnTo)
  }

  async function confirmRemove() {
    if (!removing) return
    const removesManager = isAdmin && removing.role_id === 'manager'
    const reason = removeReason.trim()
    if (removesManager && !reason) {
      setRemoveReasonError(REASON_REQUIRED_TEXT)
      removeReasonRef.current?.focus()
      return
    }
    if (!guard.enter()) return
    clearMessages()
    setBusy(true)
    try {
      await removeProjectMember(
        projectId,
        removing.user_id,
        removesManager ? reason : undefined,
      )
      setNotice(`已將「${personLabel(removing)}」移出專案。`)
      setRemoving(null)
      setRemoveReason('')
      reload()
    } catch (caught) {
      const reasonText = reasonFieldError(caught)
      if (reasonText) {
        setRemoveReasonError(reasonText)
        removeReasonRef.current?.focus()
      } else {
        setMessage({
          scope: 'remove',
          text: assignmentError(caught) ?? managementErrorMessage(caught),
        })
      }
    } finally {
      guard.leave()
      setBusy(false)
    }
  }

  function formKeyDown(action: () => void) {
    return (event: KeyboardEvent) => {
      if (blockImeEnter(event)) return
      if (event.key === 'Escape') {
        event.stopPropagation()
        action()
      }
    }
  }

  const members = dataOf(membersState)
  const candidates = candidateSearch.candidates
  const roles = dataOf(rolesState)
  const routeMember = members.find((item) => item.user_id === userId)
  if (
    mode === 'edit' &&
    membersState.status === 'ready' &&
    routeMember &&
    editing?.member.id !== routeMember.id
  ) {
    setEditing({
      member: routeMember,
      roleId: routeMember.role_id ?? '',
      error: '',
      reason: '',
      reasonError: '',
      confirmManager: false,
      confirmManagerError: '',
      confirmDiscard: false,
    })
  }
  function reload(manual = false) {
    setConfirmTransfer(false)
    // UDS-R18：只有明確重試才揭露載入失敗，mutation 後重讀保持背景。
    reloadManualPending.current = manual ? projectId : ''
    if (manual) setManualReloadRequest((value) => value + 1)
    // 舊角色仍可顯示，但新增成員提示須等角色重查完成才揭露（#734）。
    setRolesRefreshing(true)
    // 更新時保留已載入的清單，避免卸載成員列而丟失焦點與捲動位置。
    // 失敗的區塊仍切回 loading，讓重新載入清掉舊錯誤。
    setMembersState((current) =>
      current.status === 'ready' ? current : LOADING,
    )
    setRolesState((current) =>
      current.status === 'ready' ? current : LOADING,
    )
    setReloadKey((key) => key + 1)
  }

  const alertFor = (scope: Scope) =>
    message?.scope === scope ? (
      <p ref={memberMessageRef} role="alert" tabIndex={-1}>
        {message.text}
      </p>
    ) : null

  // 專案不存在：整頁只顯示找不到，其餘區塊都沒有意義。
  const missing = [membersState, projectState].find(
    (state) => state.status === 'failed' && state.notFound,
  )
  if (missing?.status === 'failed') {
    return (
      <section aria-labelledby="project-heading">
        <h2 id="project-heading">成員</h2>
        <p role="alert">{missing.message}</p>
      </section>
    )
  }
  // 非管理者可讀名冊；角色 API 的 403 不應遮蔽名冊或顯示管理錯誤。
  if (
    (membersState.status === 'failed' && membersState.forbidden) ||
    (membersState.status === 'ready' && mode !== 'list' && !canManage) ||
    (mode === 'edit' &&
      !!routeMember &&
      !isAdmin &&
      (routeMember.role_id === 'manager' ||
        routeMember.user_id === currentUser.id))
  ) {
    return <AccessDeniedPage headingLevel={2} />
  }

  // 先等名冊確認頁面權限，再顯示候選與角色載入狀態。
  if (
    membersState.status === 'loading' ||
    (membersState.status === 'ready' &&
      mode !== 'list' &&
      rolesState.status === 'loading')
  ) {
    return (
      <section aria-labelledby="project-heading">
        <h2 id="project-heading">成員</h2>
        <p>載入中…</p>
      </section>
    )
  }

  if (mode !== 'list' && membersState.status === 'failed') {
    return (
      <section aria-labelledby="project-heading">
        <BackLink to={memberListPath}>返回成員清單</BackLink>
        <h2 id="project-heading">
          {mode === 'add' ? '加入成員' : '修改成員角色'}
        </h2>
        <Notice
          variant="error"
          autoReveal={manualReloadProject === projectId}
          requestKey={manualReloadRequest}
        >
          無法載入成員：{membersState.message}
        </Notice>
        <button className="btn" onClick={() => reload(true)} type="button">
          重新載入
        </button>
      </section>
    )
  }

  if (mode === 'edit' && !editing) {
    return !routeMember ? (
      <section aria-labelledby="project-heading">
        <BackLink to={memberListPath}>返回成員清單</BackLink>
        <h2 id="project-heading">修改成員角色</h2>
        <p role="alert">找不到這位專案成員。</p>
      </section>
    ) : (
      <p role="status">載入中…</p>
    )
  }

  if (mode === 'edit' && editing) {
    return (
      <section aria-labelledby="project-heading">
        <BackLink to={memberListPath}>返回成員清單</BackLink>
        <h2 id="project-heading" ref={editHeadingRef} tabIndex={-1}>
          修改「{personLabel(editing.member)}」的角色
        </h2>
        <UnsavedLeaveBox guard={leaveGuard} />
        <form
          className="member-edit-view"
          noValidate
          onKeyDown={formKeyDown(cancelEdit)}
          onSubmit={submitEdit}
        >
          {rolesState.status === 'failed' ? (
            <div className="member-load-error">
              <Notice
                variant="error"
                autoReveal={manualReloadProject === projectId}
                requestKey={manualReloadRequest}
                id="member-roles-load-error"
              >
                無法載入角色：{rolesState.message}
              </Notice>
              <button
                className="btn"
                onClick={() => reload(true)}
                type="button"
              >
                重新載入
              </button>
            </div>
          ) : (
            <MemberRoleFields
              error={editing.error}
              firstRef={editRolesRef}
              onChange={(next) =>
                setEditing((current) =>
                  current
                    ? {
                        ...current,
                        roleId: next,
                        error: '',
                        confirmManager: false,
                        confirmManagerError: '',
                      }
                    : current,
                )
              }
              roles={roles}
              selected={editing.roleId}
            />
          )}
          <RoleAssignmentSummary
            mode="change"
            projectName={
              projectState.status === 'ready'
                ? projectState.data.project_code
                : (shellProjectCode ?? '')
            }
            role={roles.find((role) => role.id === editing.roleId)}
          />
          {roles.find((role) => role.id === editing.roleId)?.role_key ===
            'manager' && (
            <label className="member-manager-confirm">
              <input
                aria-describedby={
                  editing.confirmManagerError
                    ? 'edit-manager-error'
                    : undefined
                }
                aria-invalid={editing.confirmManagerError ? true : undefined}
                checked={editing.confirmManager}
                ref={editManagerRef}
                onChange={(event) =>
                  setEditing({
                    ...editing,
                    confirmManager: event.target.checked,
                    confirmManagerError: '',
                  })
                }
                type="checkbox"
              />
              我確認要指派專案經理角色。
            </label>
          )}
          <FormError id="edit-manager-error">
            {editing.confirmManagerError}
          </FormError>
          {isAdmin &&
            editing.member.role_id === 'manager' &&
            editing.roleId !== 'manager' && (
              <div>
                <label htmlFor="member-demote-reason">
                  降級原因
                  <RequiredMark />
                </label>
                <input
                  aria-describedby={
                    editing.reasonError
                      ? 'member-demote-reason-error'
                      : undefined
                  }
                  aria-invalid={editing.reasonError ? true : undefined}
                  id="member-demote-reason"
                  maxLength={500}
                  onChange={(event) =>
                    setEditing((current) =>
                      current
                        ? {
                            ...current,
                            reason: event.target.value,
                            reasonError: '',
                          }
                        : current,
                    )
                  }
                  ref={reasonRef}
                  required
                  value={editing.reason}
                />
                <p className="field-hint">
                  降級專案經理會寫入稽核紀錄；專案仍須保有另一位經理。
                </p>
                {editing.reasonError && (
                  <p className="field-error" id="member-demote-reason-error">
                    {editing.reasonError}
                  </p>
                )}
              </div>
            )}
          {alertFor('edit')}
          {editing.confirmDiscard ? (
            <ConfirmBox
              cancelLabel="繼續編輯"
              confirmLabel="捨棄變更"
              label="捨棄確認"
              onCancel={() =>
                setEditing((current) =>
                  current ? { ...current, confirmDiscard: false } : current,
                )
              }
              onConfirm={() =>
                leaveGuard.allowNavigation(() => {
                  setEditing(null)
                  navigate(returnTo)
                })
              }
              variant="danger"
            >
              <p>角色還沒儲存，要捨棄這次的修改嗎？</p>
            </ConfirmBox>
          ) : (
            <div aria-label="成員表單操作" className="member-actions">
              <button
                className="btn"
                disabled={busy}
                onClick={cancelEdit}
                type="button"
              >
                取消
              </button>
              <button
                className="btn btn-primary"
                aria-label="儲存角色"
                aria-busy={busy}
                aria-describedby={
                  rolesState.status !== 'ready'
                    ? 'member-roles-load-error'
                    : undefined
                }
                disabled={busy || rolesState.status !== 'ready'}
                type="submit"
              >
                {busy ? '正在儲存角色…' : '儲存角色'}
              </button>
            </div>
          )}
        </form>
      </section>
    )
  }

  const projectInfo =
    projectState.status === 'ready' ? projectState.data : null
  const rolesReady = rolesState.status === 'ready'
  const managers = members.filter((member) => member.role_id === 'manager')
  const transferSourceMember = managers.find(
    (member) => member.user_id === transferSource,
  )
  const transferCandidates = members.filter(
    (member) =>
      member.is_active &&
      member.is_effectively_active &&
      member.role_id !== 'manager' &&
      member.user_id !== transferSource,
  )
  const transferTargetMember = transferCandidates.find(
    (member) => member.user_id === transferTarget,
  )
  const transferDisabledReason = busy
    ? '正在轉移專案經理。'
    : !transferSourceMember
      ? '請選擇目前的專案經理。'
      : !transferTargetMember
        ? '請選擇新的專案經理。'
        : isAdmin &&
            transferSource !== currentUser.id &&
            !transferReason.trim()
          ? '請填寫代為轉移的原因。'
          : ''

  return (
    <section aria-labelledby="project-heading">
      {mode === 'add' ? (
        <BackLink to={memberListPath}>返回成員清單</BackLink>
      ) : null}
      <div className="project-page-heading">
        {' '}
        <h2 id="project-heading">
          {mode === 'add' ? '加入成員' : '成員'}
        </h2>{' '}
        {mode === 'list' && canManage ? (
          <div className="card-actions">
            <Link
              className="btn btn-primary member-add-link"
              onClick={() => {
                clearMessages()
                setRemoving(null)
              }}
              to={`${memberListPath}/new`}
            >
              加入成員
            </Link>
          </div>
        ) : null}
      </div>
      {mode === 'list' && projectInfo && (
        <p className="field-hint">
          專案代號 {projectInfo.project_code}；業主／委託單位{' '}
          {projectInfo.client_name}；工程地點 {projectInfo.site_location}
        </p>
      )}
      {notice && <Notice focusResult>{notice}</Notice>}

      {mode === 'list' && canManage && managers.length > 0 && (
        <section className="member-manager-transfer" aria-label="轉移專案經理">
          <button
            className="btn btn-secondary"
            type="button"
            aria-expanded={transferExpanded}
            aria-controls="manager-transfer-form"
            onClick={() => {
              setTransferExpanded((expanded) => !expanded)
              setConfirmTransfer(false)
              if (transferExpanded) setTransferError('')
            }}
          >
            {transferExpanded ? '收起轉移表單' : '轉移專案經理'}
          </button>
          {transferExpanded && (
            <div id="manager-transfer-form">
              <label>
                目前的專案經理
                <select
                  disabled={busy}
                  value={transferSource}
                  onChange={(event) => {
                    setConfirmTransfer(false)
                    setTransferSource(event.target.value)
                  }}
                >
                  <option value="">選擇目前的專案經理</option>
                  {managers
                    .filter(
                      (member) => isAdmin || member.user_id === currentUser.id,
                    )
                    .map((member) => (
                      <option key={member.user_id} value={member.user_id}>
                        {personLabel(member)}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                新的專案經理
                <select
                  disabled={busy}
                  value={transferTarget}
                  onChange={(event) => {
                    setConfirmTransfer(false)
                    setTransferTarget(event.target.value)
                  }}
                >
                  <option value="">選擇接任成員</option>
                  {transferCandidates.map((member) => (
                    <option key={member.user_id} value={member.user_id}>
                      {personLabel(member)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                原經理之後的角色
                <select
                  disabled={busy}
                  value={transferLeave ? 'leave' : transferRole}
                  onChange={(event) => {
                    setConfirmTransfer(false)
                    setTransferLeave(event.target.value === 'leave')
                    if (event.target.value !== 'leave')
                      setTransferRole(event.target.value)
                  }}
                >
                  <option value="engineer">改為專案工程師</option>
                  <option value="inspector">改為專案查核人員</option>
                  <option value="viewer">改為專案查閱人員</option>
                  <option value="leave">退出專案</option>
                </select>
              </label>
              {isAdmin &&
                transferSource &&
                transferSource !== currentUser.id && (
                  <label>
                    代為轉移的原因 <RequiredMark />
                    <textarea
                      disabled={busy}
                      maxLength={500}
                      value={transferReason}
                      onChange={(event) => {
                        setConfirmTransfer(false)
                        setTransferReason(event.target.value)
                      }}
                    />
                  </label>
                )}
              {transferError && (
                <Notice variant="error" autoReveal>
                  {transferError}
                </Notice>
              )}
              {!confirmTransfer ? (
                <>
                  <button
                    className="btn-danger-outline"
                    aria-describedby="transfer-disabled-reason"
                    disabled={!!transferDisabledReason}
                    type="button"
                    onClick={() => {
                      setTransferError('')
                      setConfirmTransfer(true)
                    }}
                  >
                    轉移專案經理
                  </button>
                  {transferDisabledReason && (
                    <p className="field-hint" id="transfer-disabled-reason">
                      {transferDisabledReason}
                    </p>
                  )}
                </>
              ) : transferSourceMember && transferTargetMember ? (
                <ConfirmBox
                  busy={busy}
                  variant="danger"
                  confirmLabel="確認轉移"
                  cancelLabel="返回修改"
                  onCancel={() => setConfirmTransfer(false)}
                  onConfirm={async () => {
                    setTransferError('')
                    if (!transferSourceMember || !transferTarget) return
                    if (
                      isAdmin &&
                      transferSource !== currentUser.id &&
                      !transferReason.trim()
                    ) {
                      setTransferError('請填寫代為轉移的原因。')
                      setConfirmTransfer(false)
                      return
                    }
                    if (!guard.enter()) return
                    setBusy(true)
                    try {
                      await transferProjectManager(projectId, transferTarget, {
                        fromUserId: isAdmin ? transferSource : undefined,
                        previousManagerRole: transferRole,
                        leaveProject: transferLeave,
                        reason: transferReason.trim() || undefined,
                      })
                      setTransferError('')
                      setNotice('已轉移專案經理。')
                      setTransferTarget('')
                      setTransferReason('')
                      setConfirmTransfer(false)
                      if (!isAdmin && transferLeave) {
                        navigate('/projects', {
                          state: { notice: '已轉移專案經理，您已退出專案。' },
                        })
                      } else {
                        reload()
                      }
                    } catch (caught) {
                      setTransferError(
                        assignmentError(caught) ??
                          managementErrorMessage(caught),
                      )
                    } finally {
                      guard.leave()
                      setBusy(false)
                    }
                  }}
                  label="轉移經理確認"
                >
                  <p>
                    新的專案經理：
                    {personLabel(transferTargetMember)}
                  </p>
                  <p>原經理：{personLabel(transferSourceMember)}</p>
                  <p>
                    {transferLeave
                      ? '原經理將退出專案。'
                      : `原經理將改為${
                          {
                            engineer: '專案工程師',
                            inspector: '專案查核人員',
                            viewer: '專案查閱人員',
                          }[transferRole] ?? '專案工程師'
                        }。`}
                  </p>
                  {transferReason && <p>代為轉移的原因：{transferReason}</p>}
                </ConfirmBox>
              ) : null}
            </div>
          )}
        </section>
      )}

      <UnsavedLeaveBox guard={leaveGuard} />
      {canManage && mode === 'list' && rolesState.status === 'failed' ? (
        <div className="member-load-error">
          <Notice
            variant="error"
            autoReveal={manualReloadProject === projectId}
            requestKey={manualReloadRequest}
            id="member-roles-load-error"
          >
            無法載入角色：{rolesState.message}
          </Notice>
          <button className="btn" onClick={() => reload(true)} type="button">
            重新載入
          </button>
        </div>
      ) : null}
      {mode === 'add' ? (
        <>
          <form
            className="member-add-form"
            noValidate
            onKeyDown={blockImeEnter}
            onSubmit={submitAdd}
          >
            <div>
              <label>
                <span>搜尋成員</span>
                <input
                  onChange={(event) =>
                    candidateSearch.setQuery(event.target.value)
                  }
                  // 在搜尋框按 Enter 是要搜尋，不是送出加入成員表單。
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.preventDefault()
                  }}
                  placeholder="輸入至少 2 個字搜尋帳號或姓名"
                  type="search"
                  value={candidateSearch.query}
                />
              </label>
              <p className="field-hint">
                {candidateSearch.status === 'loading'
                  ? '搜尋中…'
                  : candidateSearch.tooShort
                    ? '輸入至少 2 個字後顯示符合的人員。'
                    : candidateSearch.status === 'ready' &&
                        candidates.length === 0
                      ? '沒有符合的成員。'
                      : candidateSearch.hasMore
                        ? CANDIDATE_TRUNCATED_HINT
                        : ''}
              </p>
              {candidateSearch.status === 'failed' && (
                <div className="member-load-error">
                  <Notice variant="error">
                    無法搜尋成員：{candidateSearch.message}
                  </Notice>
                  <button onClick={candidateSearch.retry} type="button">
                    重新搜尋
                  </button>
                </div>
              )}
              {isAdmin ? (
                <p className="field-hint">
                  要加入新的人，請先到
                  <Link to="/accounts">{ACCOUNT_LABEL}</Link>新增人員。
                </p>
              ) : (
                <p className="field-hint">
                  可加入尚未參與這個專案的成員；需要新增人員請洽系統管理員。
                </p>
              )}
            </div>
            <div>
              <label>
                <span>
                  成員
                  <RequiredMark />
                </span>
                <select
                  aria-describedby={
                    userError ? 'member-user-error' : undefined
                  }
                  aria-invalid={userError ? true : undefined}
                  onChange={(event) => {
                    setNewUserId(event.target.value)
                    setConfirmManagerAdd(false)
                    setPickedCandidate(
                      candidates.find(
                        (user) => user.id === event.target.value,
                      ) ?? null,
                    )
                    setNewRoleId('')
                    setUserError('')
                    setRolesError('')
                  }}
                  ref={userRef}
                  required
                  aria-required="true"
                  value={newUserId}
                >
                  <option value="">請選擇成員</option>
                  {pickedCandidate &&
                    !candidates.some(
                      (user) => user.id === pickedCandidate.id,
                    ) && (
                      <option
                        key={pickedCandidate.id}
                        value={pickedCandidate.id}
                      >
                        {personLabel(pickedCandidate)} ·{' '}
                        {pickedCandidate.company_name ?? '尚未填寫公司資料'}
                      </option>
                    )}
                  {candidates.map((user) => (
                    <option key={user.id} value={user.id}>
                      {personLabel(user)} ·{' '}
                      {user.company_name ?? '尚未填寫公司資料'}
                    </option>
                  ))}
                </select>
              </label>
              {userError && (
                <p className="field-error" id="member-user-error">
                  {userError}
                </p>
              )}
              {companyReminder && (
                <Notice variant="info">{companyReminder}</Notice>
              )}
            </div>
            {rolesState.status === 'failed' ? (
              <div className="member-load-error">
                <Notice
                  variant="error"
                  autoReveal={manualReloadProject === projectId}
                  requestKey={manualReloadRequest}
                  id="member-roles-load-error"
                >
                  無法載入角色：{rolesState.message}
                </Notice>
                <button onClick={() => reload(true)} type="button">
                  重新載入
                </button>
              </div>
            ) : rolesState.status === 'loading' ? (
              <p>載入角色…</p>
            ) : (
              <MemberRoleFields
                error={rolesError}
                firstRef={addRolesRef}
                onChange={(next) => {
                  setNewRoleId(next)
                  setConfirmManagerAdd(false)
                  setRolesError('')
                  setAddManagerError('')
                }}
                roles={roles}
                selected={newRoleId}
              />
            )}
            <RoleAssignmentSummary
              mode="add"
              projectName={projectInfo?.project_code ?? shellProjectCode ?? ''}
              role={roles.find((role) => role.id === newRoleId)}
            />
            {roles.find((role) => role.id === newRoleId)?.role_key ===
              'manager' && (
              <>
                <label className="member-manager-confirm">
                  <input
                    aria-describedby={
                      addManagerError ? 'add-manager-error' : undefined
                    }
                    aria-invalid={addManagerError ? true : undefined}
                    checked={confirmManagerAdd}
                    ref={addManagerRef}
                    onChange={(event) => {
                      setConfirmManagerAdd(event.target.checked)
                      setAddManagerError('')
                    }}
                    type="checkbox"
                  />
                  我確認要指派專案經理角色。
                </label>
                <FormError id="add-manager-error">{addManagerError}</FormError>
              </>
            )}
            {!rolesReady && (
              <p className="field-hint" id="member-options-help">
                請先載入可加入的成員與可指派角色。
              </p>
            )}
            {alertFor('add')}
            <BottomBar aria-label="成員表單操作">
              <Link
                className="btn"
                to={memberListPath}
                aria-disabled={busy}
                tabIndex={busy ? -1 : undefined}
                onClick={(event) => {
                  if (busy) event.preventDefault()
                }}
              >
                取消
              </Link>
              <button
                className="btn btn-primary"
                aria-label="加入成員"
                aria-busy={busy}
                aria-describedby={
                  !rolesReady ? 'member-options-help' : undefined
                }
                disabled={busy || !rolesReady}
                type="submit"
              >
                {busy ? '正在加入成員…' : '加入成員'}
              </button>
            </BottomBar>
          </form>
        </>
      ) : null}

      {mode === 'list' && (
        <>
          <h3>成員列表</h3>
          {batchRoleNotice && (
            <p
              ref={batchRoleNoticeRef}
              className="notice-success"
              role="status"
              tabIndex={-1}
            >
              {batchRoleNotice}
            </p>
          )}
          {membersState.status === 'ready' &&
            members.length > 0 &&
            canManage &&
            selectedMemberIds.length > 0 &&
            rolesReady && (
              <section
                aria-label="批次角色操作"
                className="member-batch-roles"
              >
                <p>已選取 {selectedMemberIds.length} 位成員。</p>
                <label>
                  批次角色 <RequiredMark />
                  <select
                    required
                    aria-required="true"
                    disabled={busy}
                    onChange={(event) => {
                      setBatchConfirmManager(false)
                      setBatchRoleId(event.target.value)
                    }}
                    value={batchRoleId}
                  >
                    <option value="">選擇角色</option>
                    {roles.map((role) => (
                      <option key={role.id} value={role.id}>
                        {role.name}
                      </option>
                    ))}
                  </select>
                </label>
                {roles.find((role) => role.id === batchRoleId)?.role_key ===
                  'manager' && (
                  <label className="member-manager-confirm">
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={batchConfirmManager}
                      onChange={(event) =>
                        setBatchConfirmManager(event.target.checked)
                      }
                    />
                    我確認要將選取成員指派為專案經理
                  </label>
                )}
                <button
                  aria-busy={busy}
                  aria-describedby={
                    !batchRoleId ? 'batch-role-help' : undefined
                  }
                  disabled={
                    busy || !batchRoleId || selectedMemberIds.length === 0
                  }
                  onClick={() => void submitBatchRole()}
                  type="button"
                >
                  {busy ? '正在更新角色…' : '批次指派角色'}
                </button>
                {!batchRoleId && (
                  <p className="field-hint" id="batch-role-help">
                    請先選擇要指派的角色。
                  </p>
                )}
                {batchRoleError && (
                  <p ref={batchRoleErrorRef} role="alert" tabIndex={-1}>
                    {batchRoleError}
                  </p>
                )}
              </section>
            )}
          {membersState.status === 'failed' ? (
            <div className="member-load-error">
              <Notice
                variant="error"
                autoReveal={manualReloadProject === projectId}
                requestKey={manualReloadRequest}
              >
                無法載入成員列表：{membersState.message}
              </Notice>
              <button onClick={() => reload(true)} type="button">
                重新載入
              </button>
            </div>
          ) : members.length === 0 ? (
            <EmptyState
              kind="empty"
              subject="成員"
              description="使用上方「加入成員」加入第一位成員。"
            />
          ) : (
            <DataTable
              className="project-member-table"
              label="專案成員"
              rows={members}
              rowKey={(member) => member.id}
              rowClassName={(member) =>
                member.is_effectively_active
                  ? 'member-row'
                  : 'member-row member-card-inactive'
              }
              rowRef={(member, element) => {
                if (element) memberRows.current.set(member.user_id, element)
                else memberRows.current.delete(member.user_id)
              }}
              rowStyle={(member) =>
                highlightedMemberId === member.user_id
                  ? { backgroundColor: 'var(--success-bg)' }
                  : undefined
              }
              columns={[
                {
                  key: 'member',
                  label: '成員',
                  render: (member) => (
                    <div className="member-card-main">
                      {isDeletedMember(member) ? (
                        <span>已刪除人員</span>
                      ) : (
                        <>
                          {canManage && (
                            <label className="member-batch-select">
                              <input
                                aria-label={`選取 ${personLabel(member)}，加入批次角色操作`}
                                checked={selectedMemberIds.includes(
                                  member.user_id,
                                )}
                                disabled={
                                  busy ||
                                  !member.is_active ||
                                  (!isAdmin && member.role_id === 'manager') ||
                                  member.user_id === currentUser.id
                                }
                                aria-describedby={
                                  !member.is_active
                                    ? `inactive-member-${member.id}`
                                    : undefined
                                }
                                onChange={(event) => {
                                  // UDS-R33：對象一變就撤銷舊確認，避免沿用危險操作。
                                  setBatchConfirmManager(false)
                                  setSelectedMemberIds((current) =>
                                    event.target.checked
                                      ? [...current, member.user_id]
                                      : current.filter(
                                          (id) => id !== member.user_id,
                                        ),
                                  )
                                }}
                                type="checkbox"
                                value={member.user_id}
                              />
                              選取以批次修改角色
                            </label>
                          )}
                          {!member.is_active && (
                            <p
                              className="field-hint"
                              id={`inactive-member-${member.id}`}
                            >
                              此帳號已停用，不能批次修改角色。
                            </p>
                          )}
                          <p className="member-card-name">
                            {isAdmin ? (
                              <Link to={memberAccountPath(member)}>
                                {member.name_zh ?? member.username}
                              </Link>
                            ) : (
                              (member.name_zh ?? member.username)
                            )}
                            {!member.is_active ? (
                              <span>（已停用）</span>
                            ) : !member.is_effectively_active ? (
                              <span>（已到期）</span>
                            ) : null}
                          </p>
                          <p className="field-hint">
                            {[
                              member.name_zh ? member.username : null,
                              member.company_name ?? '尚未填寫公司資料',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        </>
                      )}
                    </div>
                  ),
                },
                {
                  key: 'roles',
                  label: '角色',
                  render: (member) => (
                    <p className="member-card-roles">
                      {isDeletedMember(member) ? null : member.role_id ===
                        null ? (
                        <span className="member-warning">
                          尚未指派角色，請修改角色
                        </span>
                      ) : (
                        <>
                          <span>{member.role_name}</span>{' '}
                          <RoleCapabilityBadge roleKey={member.role_id} />
                        </>
                      )}
                    </p>
                  ),
                },
                ...(canManage
                  ? [
                      {
                        key: 'actions' as const,
                        label: '操作',
                        render: (member: ProjectMember) =>
                          isDeletedMember(member) ? null : (
                            <>
                              {canManage && (
                                <div className="member-card-actions">
                                  {!isAdmin &&
                                    member.role_id === 'manager' &&
                                    member.user_id !== currentUser.id && (
                                      <p className="field-hint">
                                        請使用「轉移專案經理」調整經理。
                                      </p>
                                    )}
                                  <Link
                                    className="btn btn-secondary"
                                    aria-label={memberEditLabel(member)}
                                    aria-describedby={
                                      member.user_id === currentUser.id
                                        ? `self-role-warning-${member.id}`
                                        : undefined
                                    }
                                    aria-disabled={
                                      (!isAdmin &&
                                        member.role_id === 'manager' &&
                                        member.user_id !== currentUser.id) ||
                                      removing?.id === member.id ||
                                      busy ||
                                      !rolesReady ||
                                      member.user_id === currentUser.id
                                    }
                                    tabIndex={
                                      !isAdmin &&
                                      member.role_id === 'manager' &&
                                      member.user_id !== currentUser.id
                                        ? -1
                                        : removing?.id === member.id ||
                                            busy ||
                                            !rolesReady ||
                                            member.user_id === currentUser.id
                                          ? -1
                                          : undefined
                                    }
                                    onClick={(event) => {
                                      if (
                                        (!isAdmin &&
                                          member.role_id === 'manager' &&
                                          member.user_id !== currentUser.id) ||
                                        removing?.id === member.id ||
                                        busy ||
                                        !rolesReady ||
                                        member.user_id === currentUser.id
                                      ) {
                                        event.preventDefault()
                                      } else {
                                        clearMessages()
                                        setRemoving(null)
                                      }
                                    }}
                                    to={memberEditPath(memberListPath, member)}
                                    state={{
                                      returnTo: memberListPath,
                                      projectListReturnTo,
                                    }}
                                  >
                                    修改角色
                                  </Link>
                                  <button
                                    aria-label={memberRemoveLabel(member)}
                                    className="btn-danger-outline"
                                    disabled={
                                      (!isAdmin &&
                                        member.role_id === 'manager' &&
                                        member.user_id !== currentUser.id) ||
                                      removing?.id === member.id ||
                                      busy ||
                                      member.user_id === currentUser.id
                                    }
                                    onClick={() => {
                                      clearMessages()
                                      setRemoveReason('')
                                      setRemoveReasonError('')
                                      setRemoving(member)
                                    }}
                                    type="button"
                                  >
                                    移出專案
                                  </button>
                                </div>
                              )}

                              {removing?.id === member.id && (
                                <ConfirmBox
                                  busy={busy}
                                  confirmLabel="確認移出"
                                  label="移出確認"
                                  onCancel={() => {
                                    setRemoving(null)
                                    setRemoveReason('')
                                    setRemoveReasonError('')
                                  }}
                                  onConfirm={confirmRemove}
                                  variant="danger"
                                >
                                  <p>
                                    {`要把「${personLabel(member)}」移出專案嗎？` +
                                      '移出後這個人在本專案的角色會一併移除；' +
                                      '不影響他在其他專案的角色。'}
                                  </p>
                                  {isAdmin && member.role_id === 'manager' && (
                                    <div>
                                      <label htmlFor="member-remove-reason">
                                        移出原因
                                        <RequiredMark />
                                      </label>
                                      <input
                                        aria-describedby={
                                          removeReasonError
                                            ? 'member-remove-reason-error'
                                            : undefined
                                        }
                                        aria-invalid={
                                          removeReasonError ? true : undefined
                                        }
                                        id="member-remove-reason"
                                        maxLength={500}
                                        onChange={(event) => {
                                          setRemoveReason(event.target.value)
                                          setRemoveReasonError('')
                                        }}
                                        ref={removeReasonRef}
                                        required
                                        value={removeReason}
                                      />
                                      {removeReasonError && (
                                        <p
                                          className="field-error"
                                          id="member-remove-reason-error"
                                        >
                                          {removeReasonError}
                                        </p>
                                      )}
                                    </div>
                                  )}
                                  {alertFor('remove')}
                                </ConfirmBox>
                              )}
                              {canManage &&
                                member.user_id === currentUser.id && (
                                  <p
                                    className="field-hint"
                                    style={{ flexBasis: '100%', margin: 0 }}
                                    id={`self-role-warning-${member.id}`}
                                  >
                                    不能修改自己的角色或把自己移出專案。
                                  </p>
                                )}
                            </>
                          ),
                      },
                    ]
                  : []),
              ]}
            />
          )}
        </>
      )}
    </section>
  )
}
