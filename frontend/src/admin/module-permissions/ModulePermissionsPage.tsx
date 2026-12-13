import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
} from 'react'

import { useCurrentUser } from '../../auth/useCurrentUser'
import { isForbidden, isNotFound } from '../../http'
import AccessDeniedPage from '../../components/layout/AccessDeniedPage'
import { Button, Card, EmptyState } from '../../components'
import { Notice } from '../../ui/Notice'
import {
  UnsavedLeaveBox,
  useUnsavedNavigationGuard,
} from '../../ui/navigation'
import {
  createUser,
  listAllPages,
  listCompanies,
  managementErrorMessage,
} from '../api'
import type { Company, CreatedUser } from '../api'
import './ModulePermissionsPage.css'
import {
  addProjectMember,
  listProjectMembers,
  setProjectMemberRoles,
  type Project,
} from '../projects/api'
import { getCreatorRole, listRoles, type Role } from '../roles/api'
import {
  applyPermissionBundle,
  getRevokeImpact,
  getUserEffectiveAccess,
  getUserModulePermissions,
  grantModulePermission,
  listPermissionBundles,
  revokeModulePermission,
  setModuleDelegation,
  type PermissionBundle,
} from './api'
import { AccessPermissionsCard } from './page/AccessPermissionsCard'
import { capabilitySummaryText } from './page/capabilitySummary'
import { CatalogLoadErrors } from './page/CatalogLoadErrors'
import { DelegatedPermissionsCard } from './page/DelegatedPermissionsCard'
import { DelegationCard } from './page/DelegationCard'
import {
  DiagnosticControls,
  diagnosticNeedsProject,
} from './page/DiagnosticControls'
import { DiagnosticResultNotice } from './page/DiagnosticResultNotice'
import { DiagnosticRoleChoices } from './page/DiagnosticRoleChoices'
import {
  projectMemberRoleDiagnostic,
  type DiagnosticResult,
} from './page/diagnostics'
import {
  IDENTITY_FIELDS,
  identityErrorsFromApiError,
  type IdentityErrors,
  type IdentityField,
} from './page/identityFields'
import {
  EXTERNAL_ALLOWED_PERMISSION_CODES,
  JOB_REAPPLY_EXPLANATION,
  PROFILE_ACCESS,
  PROFILE_BUNDLES,
  PROFILE_ROLE_CODES,
  profileDefaultBundle,
  profileDefaultRole,
  samePermissionCodes,
  type Profile,
  type Provisioning,
} from './page/moduleProfiles'
import { runProvisioningSteps } from './page/provisioning'
import { ParticipatedProjects } from './page/ParticipatedProjects'
import { PermissionBundlesCard } from './page/PermissionBundlesCard'
import { RevokePanel } from './page/RevokePanel'
import {
  usePermissionsCatalog,
  useUsersCatalog,
} from './page/useAccountCatalogs'
import { useOperationFeedback } from './page/useOperationFeedback'
import { useRevokeFocus, type RevokeRequest } from './page/useRevokeFocus'
import { useParticipation, useUserAccess } from './page/useUserAccess'
import { useSubmitGuard } from '../../ui/submitGuard'
import { WizardActions, WIZARD_STEP_LABELS } from './page/WizardActions'
import { WizardConfirmStep } from './page/WizardConfirmStep'
import { WizardDoneStep } from './page/WizardDoneStep'
import { WizardIdentityStep } from './page/WizardIdentityStep'
import { WizardMessages } from './page/WizardMessages'
import { WizardProfileStep } from './page/WizardProfileStep'
import { WizardProjectStep } from './page/WizardProjectStep'

// 測試與外部以本檔為入口取用診斷文案函式。
export { projectMemberRoleDiagnostic }

function message(error: unknown): string {
  return managementErrorMessage(error)
}

function ModulePermissionsNavigationGuard({
  hasUnsavedChanges,
}: {
  hasUnsavedChanges: boolean
}) {
  const guard = useUnsavedNavigationGuard(hasUnsavedChanges)
  return <UnsavedLeaveBox guard={guard} />
}

type ModulePermissionsPageProps = {
  embedded?: boolean
  openWizardRequest?: number
  selectedUserId?: string
  onTemporaryPassword?: (
    username: string,
    password: string,
    source?: 'created' | 'reset',
    displayName?: string,
  ) => void
  onTemporaryPasswordVisible?: (visible: boolean) => void
  onRequestTemporaryPasswordLeave?: (action: () => void) => void
  externalNavigationGuard?: boolean
  onDirtyChange?: (dirty: boolean) => void
  onWizardBackToList?: () => void
  onWizardViewUser?: (id: string) => void
  onForbidden?: () => void
  onWizardCancel?: () => void
  onCreationComplete?: (created: CreatedUser) => void
}

/** ADM-R47、ADM-R56：保留就地授權，新增由詳情承接一次性結果。 */
export default function ModulePermissionsPage(
  props: ModulePermissionsPageProps = {},
) {
  // ADM-R56：切換帳號或重新開精靈時重建狀態，避免帶入上一份草稿。
  const remountKey =
    props.selectedUserId ?? `wizard:${props.openWizardRequest ?? 0}`
  return <ModulePermissionsPageContent key={remountKey} {...props} />
}

function ModulePermissionsPageContent({
  embedded = true,
  openWizardRequest = 0,
  selectedUserId,
  onTemporaryPassword,
  onTemporaryPasswordVisible,
  onRequestTemporaryPasswordLeave,
  externalNavigationGuard = false,
  onDirtyChange,
  onWizardBackToList,
  onWizardViewUser,
  onWizardCancel,
  onForbidden,
  onCreationComplete,
}: ModulePermissionsPageProps) {
  const { user: currentUser } = useCurrentUser()
  const wizardOptionsLoaded = useRef({
    companies: false,
    projects: false,
    roles: false,
  })
  const wizardOptionsRequests = useRef<{
    companies: Promise<void> | null
    projects: Promise<void> | null
    roles: Promise<void> | null
  }>({ companies: null, projects: null, roles: null })
  const wizardRoleData = useRef<{
    roles: Role[]
    bundles: PermissionBundle[]
    creatorRoleId: string
  }>({ roles: [], bundles: [], creatorRoleId: '' })
  const [companies, setCompanies] = useState<Company[]>([])
  const [bundles, setBundles] = useState<PermissionBundle[]>([])
  const [roles, setRoles] = useState<Role[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [projectOptionsStatus, setProjectOptionsStatus] = useState<
    'idle' | 'loading' | 'ready' | 'error'
  >('idle')
  const [projectOptionsError, setProjectOptionsError] = useState('')
  const projectOptionsRequest = useRef<Promise<void> | null>(null)
  const [advancedStatus, setAdvancedStatus] = useState<
    'idle' | 'loading' | 'ready' | 'error'
  >('idle')
  const [advancedError, setAdvancedError] = useState('')
  const advancedRequest = useRef<Promise<void> | null>(null)
  const advancedLoaded = useRef(false)
  const [candidateRoles, setCandidateRoles] = useState<Role[]>([])
  const [selectedCandidateRole, setSelectedCandidateRole] = useState('')
  const [safeCandidateRole, setSafeCandidateRole] = useState('')
  const [currentProjectRoleCodes, setCurrentProjectRoleCodes] = useState<
    string[]
  >([])
  const [selectedUserState, setSelectedUserState] = useState('')
  const selectedUser = selectedUserId ?? selectedUserState

  const [profile, setProfile] = useState<Profile | null>(null)
  const [step, setStep] = useState(0)
  const [identityErrors, setIdentityErrors] = useState<IdentityErrors>({})
  const [identityFocusRequest, setIdentityFocusRequest] = useState(0)
  const [wizardOpen, setWizardOpen] = useState(
    () => openWizardRequest > 0 && selectedUserId === undefined,
  )
  const [existingAccount, setExistingAccount] = useState(false)
  const [error, setError] = useState('')
  const [optionsError, setOptionsError] = useState('')
  const [profileError, setProfileError] = useState('')
  const [moreOpen, setMoreOpen] = useState(false)
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  const [forbidden, setForbidden] = useState(false)
  useEffect(() => {
    if (forbidden) onForbidden?.()
  }, [forbidden, onForbidden])
  const [nonmemberProject, setNonmemberProject] = useState('')
  const [notice, setNotice] = useState('')
  const [diagnosticError, setDiagnosticError] = useState('')
  const [diagnosticResult, setDiagnosticResult] =
    useState<DiagnosticResult | null>(null)
  const [diagnosticProject, setDiagnosticProject] = useState('')
  const [diagnosticAction, setDiagnosticAction] = useState('task-list')
  const {
    setOperationError,
    setOperationNotice,
    operationFeedback,
    clearDiagnosticFeedback,
  } = useOperationFeedback(selectedUser, diagnosticProject, diagnosticAction)

  const [busy, setBusy] = useState(false)
  // UDS-R27：busy 要等重繪才生效，快速連按要在提交端同步擋下。
  const createGuard = useSubmitGuard()
  const [revoke, setRevoke] = useState<RevokeRequest | null>(null)
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [nameEn, setNameEn] = useState('')
  const [department, setDepartment] = useState('')
  const [location, setLocation] = useState('')
  const [employeeNo, setEmployeeNo] = useState('')
  const [companyId, setCompanyId] = useState('')
  const [projectId, setProjectId] = useState('')
  const [createdId, setCreatedId] = useState('')
  const [createdUsername, setCreatedUsername] = useState('')
  const [temporaryPassword, setTemporaryPassword] = useState('')
  const [createdName, setCreatedName] = useState('')
  const [provisioning, setProvisioning] = useState<Provisioning | null>(null)
  const [partial, setPartial] = useState('')
  const diagnosticRequest = useRef(0)
  const diagnosticSelection = useRef({
    selectedUser,
    diagnosticProject,
    diagnosticAction,
  })
  useLayoutEffect(() => {
    // T5：換人或換問題後，較晚回來的舊診斷不能蓋掉新結果。
    diagnosticSelection.current = {
      selectedUser,
      diagnosticProject,
      diagnosticAction,
    }
    diagnosticRequest.current += 1
  }, [selectedUser, diagnosticProject, diagnosticAction])

  const [creatorRoleId, setCreatorRoleId] = useState('')
  const diagnosticKey = [
    selectedUser,
    diagnosticProject,
    diagnosticAction,
  ].join(':')
  const [previousDiagnosticKey, setPreviousDiagnosticKey] =
    useState(diagnosticKey)
  if (previousDiagnosticKey !== diagnosticKey) {
    setPreviousDiagnosticKey(diagnosticKey)
    setNotice('')
    setDiagnosticError('')
    setNonmemberProject('')
    setDiagnosticResult(null)
    setCandidateRoles([])
    clearDiagnosticFeedback()
  }

  const wizardHasDraft = Boolean(
    wizardOpen &&
    step !== 4 &&
    (username ||
      email ||
      name ||
      nameEn ||
      department ||
      location ||
      employeeNo ||
      companyId ||
      projectId ||
      profile ||
      busy ||
      partial),
  )
  useLayoutEffect(() => {
    onDirtyChange?.(wizardHasDraft)
  }, [onDirtyChange, wizardHasDraft])
  useEffect(() => {
    onTemporaryPasswordVisible?.(Boolean(temporaryPassword))
    return () => onTemporaryPasswordVisible?.(false)
  }, [onTemporaryPasswordVisible, temporaryPassword])
  const {
    revokeTrigger,
    accessHeadingRef,
    diagnosticHeadingRef,
    revokeFocusPending,
  } = useRevokeFocus(revoke, busy)
  const wizardHeadingRef = useRef<HTMLHeadingElement>(null)

  const wizardStepsRef = useRef<HTMLElement>(null)
  // ADM-R56：步驟標題先聚焦，欄位摘要的被動 effect 才能接手錯誤焦點。
  useLayoutEffect(() => {
    if (!wizardOpen) return
    wizardStepsRef.current?.scrollIntoView?.({ block: 'start' })
    wizardHeadingRef.current?.focus({ preventScroll: true })
  }, [wizardOpen, step])

  function missingIdentityFields(): IdentityField[] {
    const values = { username, name, email }
    return (Object.keys(values) as Array<keyof typeof values>).filter(
      (field) => !values[field].trim(),
    )
  }

  const identitySetters: Record<IdentityField, (value: string) => void> = {
    username: setUsername,
    name: setName,
    email: setEmail,
    employee_no: setEmployeeNo,
    name_en: setNameEn,
    department: setDepartment,
    location: setLocation,
    company_id: setCompanyId,
  }

  function updateIdentity(field: IdentityField, value: string) {
    identitySetters[field](value)
    // 一改動就收掉該欄的錯誤，避免已補齊的欄位還掛著紅字。
    if (identityErrors[field]) {
      setIdentityErrors((current) => {
        const next = { ...current }
        delete next[field]
        return next
      })
    }
  }

  // 最後一步的按鈕不能按時，一定要在旁邊說原因，不能只是變灰。
  const missingForCreate = existingAccount
    ? []
    : missingIdentityFields().map((field) => IDENTITY_FIELDS[field].label)
  const createBlockReason = busy
    ? existingAccount
      ? '正在套用職務，請稍候。'
      : '正在建立帳號，請稍候。'
    : missingForCreate.length > 0
      ? `還缺${missingForCreate.join('、')}，請回到第一步補上。`
      : ''

  const loadProjectOptions = useCallback((): Promise<void> => {
    if (wizardOptionsLoaded.current.projects) return Promise.resolve()
    if (projectOptionsRequest.current) return projectOptionsRequest.current
    setProjectOptionsStatus('loading')
    setProjectOptionsError('')
    // ADM-R45：診斷與精靈共用一次載入，滑鼠首次開啟選單前即有明確狀態。
    const pending = listAllPages<Project>('/projects')
      .then((rows) => {
        setProjects(rows)
        wizardOptionsLoaded.current.projects = true
        setProjectOptionsStatus('ready')
      })
      .catch((caught: unknown) => {
        if (active.current && isForbidden(caught)) setForbidden(true)
        setProjectOptionsStatus('error')
        setProjectOptionsError(message(caught))
        throw caught
      })
      .finally(() => {
        if (projectOptionsRequest.current === pending)
          projectOptionsRequest.current = null
      })
    projectOptionsRequest.current = pending
    return pending
  }, [])

  const loadWizardOptions = useCallback(
    async (nextStep: number) => {
      if (!embedded || !currentUser.is_admin || !wizardOpen) return
      // 同一步可能由導覽與送出觸發；共用請求，但失敗後必須允許重試。
      const loadOnce = async (
        key: 'companies' | 'projects' | 'roles',
        load: () => Promise<void>,
      ) => {
        if (wizardOptionsLoaded.current[key]) return
        if (wizardOptionsRequests.current[key]) {
          await wizardOptionsRequests.current[key]
          return
        }
        const pending = load()
        wizardOptionsRequests.current[key] = pending
        try {
          await pending
        } catch (caught) {
          if (active.current && isForbidden(caught)) setForbidden(true)
          throw caught
        } finally {
          if (wizardOptionsRequests.current[key] === pending)
            wizardOptionsRequests.current[key] = null
        }
      }

      if (nextStep === 0 && !existingAccount) {
        await loadOnce('companies', async () => {
          setCompanies(await listCompanies())
          wizardOptionsLoaded.current.companies = true
        })
      }
      if (nextStep >= 2) {
        await loadProjectOptions()
      }
      if (nextStep >= 3) {
        await loadOnce('roles', async () => {
          const [roleRows, bundleRows, creatorRole] = await Promise.all([
            listRoles(),
            listPermissionBundles(),
            getCreatorRole(),
          ])
          setRoles(roleRows)
          setBundles(bundleRows)
          setCreatorRoleId(creatorRole.role_id)
          // 同次送出接著要選角色；ref 讓它不必等待 React 提交 state。
          wizardRoleData.current = {
            roles: roleRows,
            bundles: bundleRows,
            creatorRoleId: creatorRole.role_id,
          }
          wizardOptionsLoaded.current.roles = true
        })
      }
    },
    [
      currentUser.is_admin,
      embedded,
      existingAccount,
      loadProjectOptions,
      wizardOpen,
    ],
  )

  function goToStep(nextStep: number) {
    // 第一步先擋缺漏，不然要到最後一步才發現建立不了。
    if (step === 0 && nextStep > 0 && !existingAccount) {
      const errors: IdentityErrors = Object.fromEntries(
        missingIdentityFields().map((field) => [
          field,
          `請填寫${IDENTITY_FIELDS[field].label}。`,
        ]),
      )
      // DOM-R28：與後端帳號識別規則一致，離開第一步前就近指出欄位。
      if (
        username.trim() &&
        !/^[A-Za-z][A-Za-z0-9._-]{2,31}$/.test(username.trim())
      )
        errors.username =
          '帳號名稱須為 3–32 字，英文字母開頭，可用英文、數字、. _ -。'
      if (
        email.trim() &&
        (!email.trim().includes('@') || /\s/u.test(email.trim()))
      )
        errors.email = '電子郵件必須含 @，且不能有空白。'
      if (Object.keys(errors).length > 0) {
        setIdentityErrors(errors)
        setIdentityFocusRequest((value) => value + 1)
        return
      }
    }
    if (nextStep >= 2 && profile === null) {
      setProfileError('請先選一個職務，系統才知道要開通哪些功能。')
      return
    }
    setProfileError('')
    setError('')
    setStep(nextStep)
    void loadWizardOptions(nextStep).catch((caught: unknown) =>
      setOptionsError(message(caught)),
    )
  }

  function resetWizard() {
    setUsername('')
    setEmail('')
    setName('')
    setNameEn('')
    setDepartment('')
    setLocation('')
    setEmployeeNo('')
    setCompanyId('')
    setProjectId('')
    setProfile(null)
    setStep(0)
    setIdentityErrors({})
    setOptionsError('')
    setProfileError('')
    setMoreOpen(false)
    setExistingAccount(false)
    setCreatedId('')
    setCreatedUsername('')
    setCreatedName('')
    setTemporaryPassword('')
    setProvisioning(null)
    setPartial('')
    setError('')
  }

  function leaveTemporaryPasswordPage(action: () => void) {
    if (onRequestTemporaryPasswordLeave) {
      onRequestTemporaryPasswordLeave(action)
    } else {
      action()
    }
  }

  const userPath = currentUser.is_admin ? '/users' : '/module-delegate/users'

  const { users, setUsers, usersCatalogState, reloadUsersCatalog } =
    useUsersCatalog({
      embedded,
      isAdmin: currentUser.is_admin,
      selectedUserId,
      userPath,
      wizardOpen,
      setForbidden,
    })
  const { permissions, permissionsCatalogState, reloadPermissionsCatalog } =
    usePermissionsCatalog(setForbidden)

  const refresh = useCallback((): Promise<void> => {
    if (advancedRequest.current) return advancedRequest.current
    setAdvancedStatus('loading')
    setAdvancedError('')
    const pending = (async () => {
      const bundleRows = currentUser.is_admin
        ? await listPermissionBundles()
        : []
      const [companyRows, roleRows, , creatorRole] = currentUser.is_admin
        ? await Promise.all([
            listCompanies(),
            listRoles(),
            embedded ? Promise.resolve() : loadProjectOptions(),
            getCreatorRole(),
          ])
        : [[], [], undefined, { role_id: '' }]
      setCompanies(companyRows)
      setBundles(bundleRows)
      setRoles(roleRows)
      setCreatorRoleId(creatorRole.role_id)
      advancedLoaded.current = true
      setAdvancedStatus('ready')
    })()
      .catch((caught: unknown) => {
        if (active.current && isForbidden(caught)) setForbidden(true)
        setAdvancedStatus('error')
        setAdvancedError(message(caught))
        throw caught
      })
      .finally(() => {
        if (advancedRequest.current === pending) advancedRequest.current = null
      })
    advancedRequest.current = pending
    return pending
  }, [currentUser.is_admin, embedded, loadProjectOptions])

  const diagnosticVisible =
    Boolean(selectedUser) &&
    currentUser.is_admin &&
    !(wizardOpen && step === 4)
  useEffect(() => {
    if (!diagnosticVisible) return
    void loadProjectOptions().catch(() => undefined)
  }, [diagnosticVisible, loadProjectOptions])

  useEffect(() => {
    let active = true
    async function load() {
      try {
        if (embedded && currentUser.is_admin && wizardOpen) {
          await loadWizardOptions(step)
          return
        }
        if (embedded && currentUser.is_admin && selectedUserId) return
        await refresh().catch(() => undefined)
      } catch (caught) {
        if (active && isForbidden(caught)) setForbidden(true)
        if (active) setOptionsError(message(caught))
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [
    currentUser.is_admin,
    embedded,
    existingAccount,
    loadWizardOptions,
    refresh,
    selectedUserId,
    step,
    wizardOpen,
  ])

  const {
    userAccess,
    setUserAccess,
    accessDraft,
    setAccessDraft,
    delegatedModules,
    setDelegatedModules,
    accessLoadedFor,
    accessLoad,
    accessReady,
    restartAccessLoad,
  } = useUserAccess(selectedUser, setForbidden)
  const { participationForSelectedUser, reloadParticipation } =
    useParticipation(selectedUser, currentUser.is_admin)

  const selectedAccount = users.find((user) => user.id === selectedUser)
  const selectedUserIsExternal = Boolean(
    selectedAccount?.is_external_collaborator,
  )
  const visiblePermissions =
    !selectedAccount || permissionsCatalogState.status !== 'ready'
      ? []
      : selectedUserIsExternal
        ? permissions.filter((item) =>
            EXTERNAL_ALLOWED_PERMISSION_CODES.has(item.code),
          )
        : permissions
  const capabilitySummaryReady =
    (Boolean(selectedAccount) || usersCatalogState.status === 'ready') &&
    permissionsCatalogState.status === 'ready' &&
    accessReady
  const capabilitySummaryLoading =
    (!selectedAccount && usersCatalogState.status === 'loading') ||
    permissionsCatalogState.status === 'loading' ||
    (accessLoad.userId === selectedUser && accessLoad.status === 'loading')
  const capabilitySummaryError =
    (!selectedAccount && usersCatalogState.status === 'error') ||
    permissionsCatalogState.status === 'error' ||
    (accessLoad.userId === selectedUser && accessLoad.status === 'error')

  const catalogErrors = (
    <CatalogLoadErrors
      usersCatalogState={usersCatalogState}
      permissionsCatalogState={permissionsCatalogState}
      onReloadUsers={reloadUsersCatalog}
      onReloadPermissions={reloadPermissionsCatalog}
    />
  )

  function selectUser(userId: string) {
    // ADM-R47：同網址、同帳號的重新套用也要重新取得權限快照。
    restartAccessLoad(userId, userId === selectedUser)
    setSelectedUserState(userId)
  }

  function startExistingJob() {
    const selected = users.find((user) => user.id === selectedUser)
    if (!selected || selected.is_admin) return
    resetWizard()
    setExistingAccount(true)
    setProfile(null)
    setStep(1)
    setWizardOpen(true)
  }

  function toggleAccessDraft(code: string, checked: boolean) {
    setAccessDraft((current) =>
      checked
        ? [...new Set([...current, code])]
        : current.filter((item) => item !== code),
    )
  }

  async function refreshEffectiveAccess() {
    if (!selectedUser) return
    const access = await getUserEffectiveAccess(
      selectedUser,
      diagnosticProject || undefined,
    )
    return access
  }

  async function submitAccessDraft(scope: 'access' | 'diagnostic' = 'access') {
    if (!selectedUser) return
    const granted = accessDraft.filter((code) => !userAccess.includes(code))
    const revoked = userAccess.filter((code) => !accessDraft.includes(code))
    // ADM-R10：收回前先查影響並確認，本次不混送尚未確認的新增授權。
    if (revoked.length > 0) {
      setBusy(true)
      setOperationError(scope, '')
      setOperationError('revoke', '')
      try {
        const impact = await getRevokeImpact(selectedUser, revoked[0])
        setRevoke({ code: revoked[0], impact, scope })
      } catch (caught) {
        setOperationError(scope, message(caught))
      } finally {
        setBusy(false)
      }
      return
    }
    if (granted.length === 0) return
    setBusy(true)
    setOperationError(scope, '')
    try {
      for (const code of granted) {
        await grantModulePermission(selectedUser, code)
      }
      const access = await getUserModulePermissions(selectedUser)
      if (diagnosticSelection.current.selectedUser !== selectedUser) return
      setUserAccess(access.permission_codes)
      setAccessDraft(access.permission_codes)
      const targetName =
        users.find((user) => user.id === selectedUser)?.name_zh ||
        users.find((user) => user.id === selectedUser)?.username ||
        '此帳號'
      const grantedNames = permissions
        .filter((item) => granted.includes(item.code))
        .map((item) => item.description.replace('模組', '功能'))
      if (scope === 'diagnostic' || diagnosticResult || notice)
        await diagnose()
      setOperationNotice(
        scope,
        `已為${targetName}開通${grantedNames.join('、')}。`,
      )
    } catch (caught) {
      setOperationError(scope, message(caught))
      // 逐項授予可能只成功一部分；以伺服器現況重建草稿，避免假設全敗。
      const access = await getUserModulePermissions(selectedUser)
      if (diagnosticSelection.current.selectedUser !== selectedUser) return
      setUserAccess(access.permission_codes)
      setAccessDraft(access.permission_codes)
    } finally {
      setBusy(false)
    }
  }

  async function confirmRevoke() {
    if (!selectedUser || !revoke) return
    setBusy(true)
    try {
      await revokeModulePermission(selectedUser, revoke.code)
      setUserAccess((current) =>
        current.filter((code) => code !== revoke.code),
      )
      setAccessDraft((current) =>
        current.filter((code) => code !== revoke.code),
      )
      revokeFocusPending.current = revoke.scope
      setRevoke(null)
      const targetName =
        users.find((user) => user.id === selectedUser)?.name_zh ||
        users.find((user) => user.id === selectedUser)?.username ||
        '此帳號'
      const permissionName =
        permissions
          .find((item) => item.code === revoke.code)
          ?.description.replace('模組', '功能') ?? revoke.code
      setOperationNotice(
        revoke.scope,
        `已收回${targetName}的${permissionName}。`,
      )
      await diagnose()
    } catch (caught) {
      setOperationError('revoke', message(caught))
    } finally {
      setBusy(false)
    }
  }

  async function createStaff() {
    if (!profile) {
      setError('請先選擇職務，再繼續設定。')
      return
    }
    try {
      await loadWizardOptions(3)
    } catch (caught) {
      setOptionsError(message(caught))
      return
    }
    const bundleName = PROFILE_BUNDLES[profile]
    const matchingBundle = profileDefaultBundle(
      wizardRoleData.current.bundles.length
        ? wizardRoleData.current.bundles
        : bundles,
      profile,
    )
    const role = profileDefaultRole(
      wizardRoleData.current.roles.length
        ? wizardRoleData.current.roles
        : roles,
      profile,
      wizardRoleData.current.creatorRoleId || creatorRoleId,
    )
    if (bundleName && !matchingBundle) {
      setError(`無法建立帳號：找不到唯一的預設權限組合「${bundleName}」。`)
      return
    }
    if (!role && profile !== 'manager') {
      setError(
        `無法建立帳號：找不到唯一且符合權限需求的預設專案角色「${PROFILE_ACCESS[profile].projectRole}」。`,
      )
      return
    }
    const existing = existingAccount
      ? users.find((user) => user.id === selectedUser)
      : undefined
    if (existingAccount && (!existing || existing.is_admin)) {
      setError('找不到可套用職務的帳號，請重新選取。')
      return
    }
    if (existingAccount && profile === 'system') {
      setError('系統管理者不套用一般職務。')
      return
    }
    if (
      existing &&
      existing.is_external_collaborator !== (profile === 'external')
    ) {
      setError('帳號外部身分與所選職務不符，未變更權限。')
      return
    }
    setBusy(true)
    setError('')
    setPartial('')
    try {
      const created = existingAccount
        ? undefined
        : await createUser({
            username: username.trim(),
            email: email.trim(),
            name_zh: name.trim(),
            name_en: nameEn.trim() || null,
            company_id: companyId || null,
            department: department.trim() || null,
            location: location.trim() || null,
            employee_no: employeeNo.trim() || null,
            is_external_collaborator: profile === 'external',
            is_admin: profile === 'system',
          })
      const target = existing ?? created
      if (!target) throw new Error('找不到授權對象。')
      setCreatedId(target.id)
      setCreatedName(target.name_zh || target.username)
      setTemporaryPassword(created?.temporary_password ?? '')
      if (created) {
        setUsers((current) => [
          created,
          ...current.filter((row) => row.id !== created.id),
        ])
      }
      selectUser(target.id)
      const nextProvisioning: Provisioning = {
        userId: target.id,
        bundleId: matchingBundle?.id ?? null,
        roleId: role?.id ?? '',
        projectId,
        bundleDone: profile === 'system',
        memberDone: !projectId || profile === 'manager',
        mergeExistingRoles: existingAccount,
      }
      setProvisioning(nextProvisioning)
      if (created) setCreatedUsername(created.username)
      const completed = await finishProvisioning(nextProvisioning, created)
      if (created && completed) {
        onCreationComplete?.(created)
        onTemporaryPassword?.(
          created.username,
          created.temporary_password,
          'created',
          created.name_zh || created.username,
        )
      }
    } catch (caught) {
      const errorMessage = managementErrorMessage(caught)
      const fields = identityErrorsFromApiError(caught, errorMessage)
      if (Object.keys(fields).length > 0) {
        setIdentityErrors(fields)
        if (
          fields.employee_no ||
          fields.name_en ||
          fields.department ||
          fields.location
        )
          setMoreOpen(true)
        setStep(0)
        setIdentityFocusRequest((value) => value + 1)
      } else setError(errorMessage)
    } finally {
      setBusy(false)
    }
  }

  // 建立帳號、套用組合及加入專案不是同一筆交易；逐步記住成功結果，
  // 重試只補未完成步驟，保留已建立帳號及其一次性臨時密碼。
  async function finishProvisioning(
    pending: Provisioning,
    created?: CreatedUser,
  ): Promise<boolean> {
    let next = pending
    try {
      next = await runProvisioningSteps(pending, (progress) => {
        next = progress
        setProvisioning(progress)
      })
      setPartial(
        next.mergeExistingRoles
          ? '職務、權限組合及所選專案已完成。'
          : '帳號、權限組合及所選專案已完成。',
      )
      setStep(4)
      setUsername('')
      setEmail('')
      setName('')
      setNameEn('')
      setDepartment('')
      setLocation('')
      setEmployeeNo('')
      setCompanyId('')
      setProjectId('')
      if (created) {
        setCreatedName(created.name_zh || created.username)
        setTemporaryPassword(created.temporary_password)
      }
      return true
    } catch (caught) {
      setError(message(caught))
      setPartial(
        next.mergeExistingRoles
          ? '帳號資料保留；後續權限或專案加入未完成。'
          : '帳號已建立；後續權限或專案加入未完成。',
      )
      return false
    }
  }

  async function retryProvisioning() {
    if (!provisioning) return
    setBusy(true)
    setError('')
    const completed = await finishProvisioning(provisioning)
    if (completed && createdUsername && temporaryPassword) {
      const account = users.find((item) => item.id === createdId)
      if (account)
        onCreationComplete?.({
          ...account,
          temporary_password: temporaryPassword,
        })
      onTemporaryPassword?.(
        createdUsername,
        temporaryPassword,
        'created',
        createdName,
      )
    }
    setBusy(false)
  }

  function startAnotherStaff() {
    leaveTemporaryPasswordPage(() => {
      resetWizard()
      setWizardOpen(true)
    })
  }

  // 寫入成功不等於有效權限已生效；層別用來核對重查後的缺口。
  async function diagnose(repaired?: {
    layer: 'module' | 'project_role'
    label: string
  }) {
    const selection = diagnosticSelection.current
    if (
      selection.selectedUser !== selectedUser ||
      selection.diagnosticProject !== diagnosticProject ||
      selection.diagnosticAction !== diagnosticAction
    )
      return
    const requestId = ++diagnosticRequest.current
    const active = () => requestId === diagnosticRequest.current
    setOperationError('diagnostic', '')
    setNonmemberProject('')
    setNotice('')
    setDiagnosticResult(null)
    setCandidateRoles([])
    setSelectedCandidateRole('')
    setSafeCandidateRole('')
    if (!selectedUser) return
    const needsProject = ['task-list', 'members'].includes(diagnosticAction)
    if (needsProject && !diagnosticProject) {
      setNotice('請選擇專案，才能檢查有效權限。')
      return
    }
    setDiagnosticError('')
    const recheckFailed = () => {
      if (repaired)
        setOperationNotice(
          'diagnostic',
          `已補上${repaired.label}，但重新檢查失敗，請重試檢查。`,
        )
    }
    // 只依重查結果描述剩餘缺口，避免把成功寫入誤報為補救完成。
    const repairFeedback = (remaining: {
      module?: boolean
      project_role?: boolean
      project_member?: boolean
    }) => {
      if (!repaired) return
      const gaps = [
        remaining.module ? '功能權限' : '',
        remaining.project_role ? '專案角色' : '',
        remaining.project_member ? '專案成員身分' : '',
      ].filter(Boolean)
      const stillMissing =
        remaining[repaired.layer] ||
        (repaired.layer === 'project_role' && remaining.project_member)
      setOperationNotice(
        'diagnostic',
        stillMissing
          ? `補救已送出，但仍缺${gaps.join('與')}，請重試檢查。`
          : `已補上${repaired.label}${
              gaps.length ? `；還缺${gaps.join('與')}。` : '。'
            }`,
      )
    }
    try {
      const access = await refreshEffectiveAccess()
      if (!access || !active()) return
      setCurrentProjectRoleCodes(
        (access.project_roles ?? []).flatMap((role) => role.permission_codes),
      )
      const actionBySelection: Record<string, string> = {
        'task-list': 'task_list',
        'create-project': 'create_project',
        template: 'manage_template_library',
        members: 'manage_project_members',
      }
      const diagnostic = access.diagnostics.find(
        (item) => item.action === actionBySelection[diagnosticAction],
      )
      if (!diagnostic) {
        setNotice('目前無法檢查這項操作的有效權限。')
        recheckFailed()
        return
      }
      if (diagnostic.allowed) {
        setCandidateRoles([])
        setNotice('這個人具備此操作所需的有效權限。')
        repairFeedback({})
        return
      }
      const roleMissing = diagnostic.missing_layers.includes('project_role')
      const availableRoles = roleMissing ? await listRoles() : roles
      if (!active()) return
      if (roleMissing) setRoles(availableRoles)
      const candidates = roleMissing
        ? availableRoles.filter(
            (role) =>
              diagnostic.required_project_codes.some((code) =>
                role.permission_codes.includes(code),
              ) &&
              (!users.find((user) => user.id === selectedUser)
                ?.is_external_collaborator ||
                role.is_external_allowed),
          )
        : []
      setCandidateRoles(candidates)
      const selected = users.find((user) => user.id === selectedUser)
      const minimumFieldRoleCodes = PROFILE_ROLE_CODES.field ?? []
      const minimalCandidates = candidates.filter(
        (role) =>
          role.name === '現場工程師' &&
          role.is_assignable === true &&
          role.is_external_allowed === false &&
          samePermissionCodes(role.permission_codes, minimumFieldRoleCodes),
      )
      if (
        diagnostic.action === 'task_list' &&
        !selected?.is_external_collaborator &&
        minimalCandidates.length === 1 &&
        minimalCandidates[0].permission_codes.includes(
          'inspection_task.inspect',
        )
      ) {
        setSafeCandidateRole(minimalCandidates[0].id)
        setSelectedCandidateRole(minimalCandidates[0].id)
      }
      const assigned = new Set(
        access.module_permissions.map((item) => item.code),
      )
      // 相容舊診斷：只從已登記的功能代碼補救，不猜專案角色代碼。
      const requiredModuleCodes = diagnostic.required_module_codes.length
        ? diagnostic.required_module_codes
        : diagnostic.missing_layers.includes('module')
          ? permissions
              .filter((item) => diagnostic.missing_codes.includes(item.code))
              .map((item) => item.code)
          : []
      const missingModuleCodes = requiredModuleCodes.filter(
        (code) => !assigned.has(code),
      )
      const actionMessages: Record<string, string> = {
        create_project: '缺少建立專案的權限。',
        manage_template_library: '缺少管理範本庫的權限。',
        manage_project_members: '缺少專案管理功能的權限。',
        task_list: '缺少查核功能的權限。',
      }
      setDiagnosticResult({
        requiredModuleCodes,
        missingModuleCodes,
        missingRole: roleMissing,
        moduleMessage:
          diagnostic.missing_layers.includes('module') ||
          missingModuleCodes.length > 0
            ? (actionMessages[diagnostic.action] ??
              '缺少功能權限，請檢查已設定的權限。')
            : '',
        roleMessage:
          diagnostic.action === 'manage_project_members'
            ? projectMemberRoleDiagnostic(
                selected?.name_zh || selected?.username,
                projects.find((row) => row.id === diagnosticProject)?.name,
                access.project_roles,
              )
            : '這個專案裡沒有可以查看或執行任務的角色。',
        nonmember: false,
      })
      repairFeedback({
        module:
          diagnostic.missing_layers.includes('module') ||
          missingModuleCodes.length > 0,
        project_role: roleMissing,
      })
    } catch (caught) {
      if (!active()) return
      if (isNotFound(caught) && needsProject && diagnosticProject) {
        setNonmemberProject(diagnosticProject)

        try {
          // T6：非成員的專案查詢沒有診斷資料，另讀既有功能權限入口。
          const access = await getUserModulePermissions(selectedUser)
          if (!active()) return
          const code =
            diagnosticAction === 'members' ? 'project.use' : 'inspection.use'
          const missing = !access.permission_codes.includes(code)
          setDiagnosticResult({
            requiredModuleCodes: [code],
            missingModuleCodes: missing ? [code] : [],
            missingRole: false,
            moduleMessage: !missing
              ? ''
              : diagnosticAction === 'members'
                ? '他也還沒開通專案管理功能的權限。'
                : '他也還沒開通查核功能的權限。',
            roleMessage: '',
            nonmember: true,
          })
          repairFeedback({ module: missing, project_member: true })
        } catch (permissionError) {
          if (!active()) return
          recheckFailed()
          setDiagnosticError(message(permissionError))
        }
      } else {
        recheckFailed()
        setDiagnosticError(message(caught))
      }
    }
  }

  async function repairDiagnosticModules() {
    if (!selectedUser || !diagnosticResult || busy) return
    const selection = diagnosticSelection.current
    const stillCurrent = () => diagnosticSelection.current === selection
    setBusy(true)
    setOperationError('diagnostic', '')
    try {
      // 用 API 宣告的需求與最新實際權限差集，不套用編輯草稿中的其他權限。
      const latest = await getUserModulePermissions(selectedUser)
      const missing = diagnosticResult.requiredModuleCodes.filter(
        (code) => !latest.permission_codes.includes(code),
      )
      for (const code of missing) {
        await grantModulePermission(selectedUser, code)
      }
      const updated = await getUserModulePermissions(selectedUser)
      if (!stillCurrent()) return
      setUserAccess(updated.permission_codes)
      setAccessDraft((current) => [
        ...new Set([
          ...current,
          ...updated.permission_codes.filter(
            (code) => !latest.permission_codes.includes(code),
          ),
        ]),
      ])
      await diagnose({ layer: 'module', label: '功能權限' })
    } catch (caught) {
      if (stillCurrent()) setDiagnosticError(message(caught))
    } finally {
      setBusy(false)
    }
  }

  async function repairDiagnosticRole() {
    if (!selectedUser || !diagnosticProject) return
    const selected = users.find((user) => user.id === selectedUser)
    if (!selected || selected.is_admin) return
    const candidate = roles.find((role) => role.id === selectedCandidateRole)
    if (!candidate) {
      setOperationError(
        'diagnostic',
        '請先選擇符合需求的專案角色，沒有變更資料。',
      )
      return
    }
    setBusy(true)
    setOperationError('diagnostic', '')
    try {
      const members = await listProjectMembers(diagnosticProject)
      const member = members.find((item) => item.user_id === selectedUser)
      if (member) {
        if (member.role_ids.includes(candidate.id)) {
          setOperationError(
            'diagnostic',
            '目前角色已包含所需權限，沒有變更資料。',
          )
          return
        }
        await setProjectMemberRoles(diagnosticProject, selectedUser, [
          ...member.role_ids,
          candidate.id,
        ])
      } else {
        await addProjectMember(diagnosticProject, selectedUser, [candidate.id])
      }
      // 補上角色後，「參與專案與角色」清單要跟著更新，
      // 否則畫面會一直顯示補上前的角色（#708）。
      reloadParticipation()
      await diagnose({
        layer: 'project_role',
        label: `「${candidate.name}」角色`,
      })
    } catch (caught) {
      setOperationError('diagnostic', message(caught))
    } finally {
      setBusy(false)
    }
  }

  async function applyBundle(bundle: PermissionBundle) {
    if (!selectedUser || busy) return
    const scope = `bundle:${bundle.id}`
    setOperationError(scope, '')
    setBusy(true)
    try {
      await applyPermissionBundle(selectedUser, bundle.id)
      const access = await getUserModulePermissions(selectedUser)
      if (diagnosticSelection.current.selectedUser !== selectedUser) return
      setUserAccess(access.permission_codes)
      setAccessDraft(access.permission_codes)
      if (diagnosticResult || notice) await diagnose()
      setOperationNotice(scope, '權限組合已完整套用。')
    } catch (caught) {
      setOperationError(scope, message(caught))
    } finally {
      setBusy(false)
    }
  }

  async function changeDelegation(module: string, enabled: boolean) {
    const scope = `delegation:${module}`
    setOperationError(scope, '')
    try {
      await setModuleDelegation(selectedUser, module, enabled)
      setDelegatedModules((current) =>
        enabled
          ? [...new Set([...current, module])]
          : current.filter((item) => item !== module),
      )
      setOperationNotice(
        scope,
        enabled ? '已委派權限管理。' : '已收回權限委派。',
      )
    } catch (caught) {
      setOperationError(scope, message(caught))
    }
  }

  const hasGrants = accessDraft.some((code) => !userAccess.includes(code))
  const hasRevokes = userAccess.some((code) => !accessDraft.includes(code))
  const accessChangeLabel = hasGrants
    ? hasRevokes
      ? '儲存權限變更'
      : '開通所選權限'
    : '收回所選權限'
  // UDS-R26：只有收回（立即撤權）的觸發鈕用外框紅，其餘是一般主要。
  const accessChangeVariant = !hasGrants && hasRevokes ? 'danger' : 'primary'

  const revokePanel = revoke && (
    <RevokePanel
      revoke={revoke}
      permissions={permissions}
      busy={busy}
      feedback={operationFeedback('revoke')}
      onCancel={() => {
        revokeFocusPending.current = revoke.scope
        setRevoke(null)
      }}
      onConfirm={confirmRevoke}
    />
  )

  const canRepairProjectRole =
    diagnosticResult?.missingRole &&
    candidateRoles.length > 0 &&
    Boolean(diagnosticProject)
  const diagnosticRoleChoices = (
    <DiagnosticRoleChoices
      canRepair={Boolean(canRepairProjectRole)}
      safeCandidateRole={safeCandidateRole}
      candidateRoles={candidateRoles}
      selectedCandidateRole={selectedCandidateRole}
      currentProjectRoleCodes={currentProjectRoleCodes}
      diagnosticProject={diagnosticProject}
      busy={busy}
      onSelectRole={setSelectedCandidateRole}
      onRepair={() => void repairDiagnosticRole()}
    />
  )

  function changeDiagnosticAction(action: string) {
    setDiagnosticError('')
    setNonmemberProject('')
    setDiagnosticAction(action)
    if (!diagnosticNeedsProject(action)) {
      setDiagnosticProject('')
    }
    setNotice('')
    setCandidateRoles([])
  }

  function changeDiagnosticProject(projectId: string) {
    setDiagnosticError('')
    setNonmemberProject('')
    setDiagnosticProject(projectId)
    setNotice('')
    setCandidateRoles([])
  }

  function selectProfile(next: Profile) {
    setProfile(next)
    setProfileError('')
    if (next === 'manager') setProjectId('')
  }

  function submitFromButton(event: MouseEvent<HTMLButtonElement>) {
    revokeTrigger.current = event.currentTarget
    void submitAccessDraft()
  }

  if (forbidden) return onForbidden ? null : <AccessDeniedPage />

  return (
    <div className="admin-page permission-management">
      {!externalNavigationGuard && (
        <ModulePermissionsNavigationGuard hasUnsavedChanges={wizardHasDraft} />
      )}

      {!wizardOpen && error && <Notice variant="error">{error}</Notice>}

      {embedded && !currentUser.is_admin && selectedUser && (
        <DelegatedPermissionsCard
          headingRef={accessHeadingRef}
          selectedUser={selectedUser}
          accessLoad={accessLoad}
          catalogErrors={catalogErrors}
          busy={busy}
          capabilitySummaryReady={capabilitySummaryReady}
          visiblePermissions={visiblePermissions}
          accessDraft={accessDraft}
          userAccess={userAccess}
          accessChangeLabel={accessChangeLabel}
          accessChangeVariant={accessChangeVariant}
          feedback={operationFeedback('access')}
          revokePanel={revoke?.scope === 'access' && revokePanel}
          onToggle={toggleAccessDraft}
          onReloadAccess={() => restartAccessLoad(selectedUser, true)}
          onSubmit={submitFromButton}
        />
      )}
      {wizardOpen && currentUser.is_admin && (
        <Card>
          {step === 4 ? (
            <WizardDoneStep
              existingAccount={existingAccount}
              createdName={createdName}
              createdUsername={createdUsername}
              temporaryPassword={temporaryPassword}
              onStartAnother={startAnotherStaff}
              onBackToList={() =>
                leaveTemporaryPasswordPage(() =>
                  onWizardBackToList
                    ? onWizardBackToList()
                    : setWizardOpen(false),
                )
              }
              onViewCreated={() => {
                leaveTemporaryPasswordPage(() => {
                  setWizardOpen(false)
                  setTemporaryPassword('')
                  selectUser(createdId)
                  onWizardViewUser?.(createdId)
                })
              }}
            />
          ) : (
            <>
              <h2 ref={wizardHeadingRef} tabIndex={-1}>
                {existingAccount ? '重新套用職務' : WIZARD_STEP_LABELS[step]}
              </h2>
              <p>帳號資料與職務，建立後都能在帳號頁修改。</p>
              <nav
                ref={wizardStepsRef}
                aria-label="新增帳號步驟"
                className="wizard-steps"
              >
                {WIZARD_STEP_LABELS.map((label, index) => (
                  <span key={label}>
                    {index > 0 && <span aria-hidden="true"> › </span>}
                    {/* 已完成的步驟前面補 ✓（CSS），不只靠粗體辨認目前步驟。 */}
                    <span
                      aria-current={step === index ? 'step' : undefined}
                      data-state={
                        step === index
                          ? 'current'
                          : step > index
                            ? 'done'
                            : 'todo'
                      }
                    >
                      {label}
                    </span>
                  </span>
                ))}
              </nav>
              {step === 0 && !existingAccount && (
                <WizardIdentityStep
                  values={{
                    username,
                    name,
                    email,
                    employee_no: employeeNo,
                    name_en: nameEn,
                    department,
                    location,
                    company_id: companyId,
                  }}
                  errors={identityErrors}
                  focusRequest={identityFocusRequest}
                  companies={companies}
                  locked={Boolean(createdId)}
                  moreOpen={moreOpen}
                  onMoreToggle={setMoreOpen}
                  onChange={updateIdentity}
                />
              )}
              {step === 1 && (
                <WizardProfileStep
                  profile={profile}
                  profileError={profileError}
                  locked={Boolean(createdId)}
                  onSelect={selectProfile}
                />
              )}
              {step === 2 && (
                <WizardProjectStep
                  projects={projects}
                  projectId={projectId}
                  profile={profile}
                  locked={Boolean(createdId)}
                  loading={projectOptionsStatus === 'loading'}
                  onChange={setProjectId}
                />
              )}
              {step === 3 && profile && (
                <WizardConfirmStep
                  profile={profile}
                  existingAccount={existingAccount}
                  displayName={
                    (existingAccount
                      ? users.find((user) => user.id === selectedUser)?.name_zh
                      : name) || '新同仁'
                  }
                  username={username}
                  name={name}
                  email={email}
                  companies={companies}
                  companyId={companyId}
                  projects={projects}
                  projectId={projectId}
                  roles={roles}
                  creatorRoleId={creatorRoleId}
                  createdId={createdId}
                  busy={busy}
                  partial={partial}
                  temporaryPassword={temporaryPassword}
                  onRetry={() => void retryProvisioning()}
                />
              )}
              {step === 3 && !existingAccount && !createdId && (
                <p className="notice-info">
                  按下後會產生一組臨時密碼，只顯示這一次。請先準備好複製或抄寫。
                </p>
              )}
              <WizardMessages
                step={step}
                error={error}
                optionsError={optionsError}
                partial={partial}
                onReloadOptions={() => {
                  setOptionsError('')
                  void loadWizardOptions(step).catch((caught: unknown) =>
                    setOptionsError(message(caught)),
                  )
                }}
              />
              <WizardActions
                step={step}
                busy={busy}
                createdId={createdId}
                existingAccount={existingAccount}
                createBlockReason={createBlockReason}
                canCancel={Boolean(onWizardCancel)}
                onCancel={() => onWizardCancel?.()}
                onBack={() => goToStep(step - 1)}
                onCreate={() => void createGuard.run(createStaff)}
                onNext={() => goToStep(step + 1)}
              />
            </>
          )}
        </Card>
      )}
      {/* 完成頁只放臨時密碼與下一步；剛建好的帳號沒有可看的能力。 */}
      {selectedUser && currentUser.is_admin && !(wizardOpen && step === 4) && (
        <Card className="permission-capabilities">
          <h2>{embedded ? '能做什麼' : '帳號能力與快速檢查'}</h2>
          {embedded &&
            currentUser.is_admin &&
            selectedAccount &&
            !selectedAccount.is_admin && (
              <div className="permission-job-reapply">
                <Button onClick={startExistingJob} type="button">
                  重新套用職務
                </Button>
                <p>{JOB_REAPPLY_EXPLANATION}</p>
              </div>
            )}
          <div aria-label="帳號能力摘要" role="region">
            <p role="status">
              可使用功能：
              {capabilitySummaryText({
                loading: capabilitySummaryLoading,
                error: capabilitySummaryError,
                ready: capabilitySummaryReady,
                targetIsAdmin: users.find((user) => user.id === selectedUser)
                  ?.is_admin,
                permissions,
                userAccess,
              })}
            </p>
            {catalogErrors}
            {accessLoad.userId === selectedUser &&
              accessLoad.status === 'error' && (
                <>
                  <Notice autoReveal={false} variant="error">
                    {accessLoad.error}
                  </Notice>
                  <Button
                    onClick={() => restartAccessLoad(selectedUser, true)}
                    type="button"
                  >
                    重新載入權限
                  </Button>
                </>
              )}
            <ParticipatedProjects
              participation={participationForSelectedUser}
              onReload={reloadParticipation}
            />
            <section aria-label="為什麼他不能做這件事？">
              <h3 ref={diagnosticHeadingRef} tabIndex={-1}>
                為什麼他不能做這件事？
              </h3>
              <DiagnosticControls
                diagnosticAction={diagnosticAction}
                diagnosticProject={diagnosticProject}
                projects={projects}
                projectOptionsStatus={projectOptionsStatus}
                projectOptionsError={projectOptionsError}
                checkDisabled={
                  accessLoadedFor !== selectedUser ||
                  (diagnosticNeedsProject(diagnosticAction) &&
                    !diagnosticProject)
                }
                onActionChange={changeDiagnosticAction}
                onProjectChange={changeDiagnosticProject}
                onReloadProjects={() =>
                  void loadProjectOptions().catch(() => undefined)
                }
                onCheck={() => void diagnose()}
              />
              {/* 結果訊息跟在觸發它的「檢查」按鈕後面，才讀得出因果。 */}
              {diagnosticError && (
                <Notice variant="error">{diagnosticError}</Notice>
              )}
              {notice && <Notice variant="info">{notice}</Notice>}
              {diagnosticResult && (
                <DiagnosticResultNotice
                  result={diagnosticResult}
                  nonmemberProject={nonmemberProject}
                  diagnosticAction={diagnosticAction}
                  busy={busy}
                  roleChoices={diagnosticRoleChoices}
                  onRepairModules={() => void repairDiagnosticModules()}
                />
              )}
              {operationFeedback('diagnostic')}
              {revoke?.scope === 'diagnostic' && revokePanel}
            </section>
          </div>
        </Card>
      )}
      {selectedUserId &&
        currentUser.is_admin &&
        !(wizardOpen && step === 4) && (
          <details
            className="permission-advanced-settings"
            onToggle={(event) => {
              // #712：展開進階設定時才載入組合、角色與其他管理選項。
              // 原生 toggle 可能早於 React 提交 ready，成功快取以 ref 同步判斷。
              if (!event.currentTarget.open || advancedLoaded.current) return
              void refresh().catch(() => undefined)
            }}
          >
            <summary>進階設定</summary>
            {advancedStatus === 'loading' && (
              <EmptyState kind="loading" subject="進階設定" />
            )}
            {advancedStatus === 'error' && (
              <div>
                <Notice autoReveal={false} variant="error">
                  進階設定載入失敗：{advancedError}
                </Notice>
                <Button
                  onClick={() => void refresh().catch(() => undefined)}
                  type="button"
                >
                  重新載入進階設定
                </Button>
              </div>
            )}
            <AccessPermissionsCard
              headingRef={accessHeadingRef}
              selectedUser={selectedUser}
              busy={busy}
              accessLoadedFor={accessLoadedFor}
              userAccess={userAccess}
              accessDraft={accessDraft}
              visiblePermissions={visiblePermissions}
              accessChangeLabel={accessChangeLabel}
              accessChangeVariant={accessChangeVariant}
              feedback={operationFeedback('access')}
              revokePanel={revoke?.scope === 'access' && revokePanel}
              onToggle={toggleAccessDraft}
              onSubmit={submitFromButton}
            />
            {embedded && currentUser.is_admin && (
              <PermissionBundlesCard
                bundles={bundles}
                selectedUser={selectedUser}
                busy={busy}
                operationFeedback={operationFeedback}
                onApply={(bundle) => void applyBundle(bundle)}
              />
            )}
            {currentUser.is_admin && (
              <DelegationCard
                selectedUser={selectedUser}
                accessLoadedFor={accessLoadedFor}
                delegatedModules={delegatedModules}
                operationFeedback={operationFeedback}
                onChange={(module, enabled) =>
                  void changeDelegation(module, enabled)
                }
              />
            )}
          </details>
        )}
    </div>
  )
}
