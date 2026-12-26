import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react'
import { useNavigate } from 'react-router'

import { useCurrentUser } from '../../auth/useCurrentUser'
import { getUser } from '../api'

import * as navigationGuard from '../../ui/navigation'
import { blockImeEnter, useSubmitGuard } from '../../ui/submitGuard'
import { revealElement } from '../../ui/reveal'
import { ManagementApiError, managementErrorMessage } from '../api'

import {
  useProjectCode,
  useProjectLifecycleState,
} from '../projectHome/ProjectSectionShell'

import { useCandidateSearch } from './useCandidateSearch'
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
  type MemberCandidate,
  type Project,
  type ProjectMember,
  type Role,
} from './api'

import {
  projectMemberRoleLabel,
  projectMemberRoleDescription,
  ROLES_REQUIRED_TEXT,
  type Scope,
  isRolesRequired,
  type Loaded,
  LOADING,
  failure,
  dataOf,
  REASON_REQUIRED_TEXT,
  BATCH_REASON_TEXT,
  reasonFieldError,
  assignmentError,
  revealMemberAlert,
} from './ProjectDetailPageHelpers'
/**
 * 專案成員區段：加入成員、修改角色、移出與批次指派（ADM-R20～
 * ADM-R22、ADM-R13）。
 *
 * 所有成員可讀名冊；只有管理者取得角色與候選資料並看到管理操作。
 */
export function useProjectDetailPageModel({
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
      const person = added ? personLabel(added) : '成員'
      const text =
        `已將「${person}」以「${role?.name ?? ''}」` + `加入 ${projectCode}。`
      setNotice(text)
      setRowNotice({ userId: newUserId, text })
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
      const text =
        `已將「${personLabel(editing.member)}」在 ${projectCode} ` +
        `的角色改為「${roleName ?? ''}」。`
      setNotice(text)
      setRowNotice({ userId: editing.member.user_id, text })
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
  const roles = dataOf(rolesState).map((role) => ({
    ...role,
    name: projectMemberRoleLabel(role.role_key, role.name),
    description: projectMemberRoleDescription(role.description),
  }))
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

  return {
    mode,
    memberListPath,
    navigate,
    projectId,
    projectListReturnTo,
    returnTo,
    currentUser,
    shellProjectCode,
    isAdmin,
    projectState,
    membersState,
    candidateSearch,
    pickedCandidate,
    setPickedCandidate,
    rolesState,
    manualReloadProject,
    manualReloadRequest,
    busy,
    setBusy,
    guard,
    message,
    notice,
    setNotice,
    memberRows,
    highlightedMemberId,
    batchRoleError,
    batchRoleErrorRef,
    batchRoleNotice,
    batchRoleNoticeRef,
    selectedMemberIds,
    setSelectedMemberIds,
    batchRoleId,
    setBatchRoleId,
    batchConfirmManager,
    setBatchConfirmManager,
    transferTarget,
    setTransferTarget,
    transferRole,
    setTransferRole,
    transferLeave,
    setTransferLeave,
    transferReason,
    setTransferReason,
    transferSource,
    setTransferSource,
    transferExpanded,
    setTransferExpanded,
    confirmTransfer,
    setConfirmTransfer,
    transferError,
    setTransferError,
    newUserId,
    setNewUserId,
    newRoleId,
    setNewRoleId,
    confirmManagerAdd,
    setConfirmManagerAdd,
    addManagerError,
    setAddManagerError,
    addManagerRef,
    userError,
    setUserError,
    rolesError,
    setRolesError,
    userRef,
    addRolesRef,
    editing,
    setEditing,
    reasonRef,
    editManagerRef,
    removeReasonRef,
    removeReason,
    setRemoveReason,
    removeReasonError,
    setRemoveReasonError,
    leaveGuard,
    editRolesRef,
    editHeadingRef,
    removing,
    setRemoving,
    self,
    canManage,
    companyReminder,
    clearMessages,
    submitBatchRole,
    submitAdd,
    submitEdit,
    cancelEdit,
    confirmRemove,
    formKeyDown,
    members,
    candidates,
    roles,
    routeMember,
    reload,
    alertFor,
    projectInfo,
    rolesReady,
    managers,
    transferSourceMember,
    transferCandidates,
    transferTargetMember,
    transferDisabledReason,
  }
}

export type ProjectDetailPageModel = ReturnType<
  typeof useProjectDetailPageModel
>
