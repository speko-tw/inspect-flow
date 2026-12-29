import { OptionalDateInput } from '../../ui/OptionalDateInput'
import { ProjectCompanies } from './ProjectCompanies'
import { type ProjectLifecycleState } from '../../projects/lifecycle'
import { Notice } from '../../ui/Notice'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { useLocation, useNavigate, useParams } from 'react-router'

import { useCurrentUser } from '../../auth/useCurrentUser'
import { BackLink } from '../../layout/BackLink'
import { ProjectNotFound } from '../../RouteNotFound'
import { ConfirmBox } from '../../ui/ConfirmBox'
import {
  BottomBar,
  FormErrorSummary,
  FormField,
  FormGroup,
} from '../../components'
import { FieldError, FormSubmitButton, RequiredMark } from '../../ui/Form'
import { fieldErrorMessage, mapFieldErrors } from '../../ui/fieldErrors'
import { blockImeEnter, useSubmitGuard } from '../../ui/submitGuard'
import {
  UnsavedLeaveBox,
  useUnsavedNavigationGuard,
} from '../../ui/navigation'
import { HttpError, isForbidden, isNotFound } from '../../http'
import { Input } from '../../components/Input'
import { managementErrorMessage } from '../api'
import { ROUTES } from '../../routes'
import ProjectDeniedPage from '../projectHome/ProjectDeniedPage'
import ProjectSectionShell from '../projectHome/ProjectSectionShell'
import { getWorkflowSummary } from '../projectHome/api'
import {
  getProject,
  listCompanyRoles,
  updateProject,
  ProjectReadTimeoutError,
  ProjectWriteTimeoutError,
  type CompanyRole,
  type Project,
  type ProjectFieldsInput,
  withProjectReadDeadline,
} from './api'

const REASON_MAX_LENGTH = 256

type Draft = Omit<
  ProjectFieldsInput,
  'planned_start_date' | 'planned_completion_date'
> & {
  planned_start_date: string
  planned_completion_date: string
}

type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string; projectId: string }
  | {
      kind: 'denied'
      projectId: string
      lifecycleState?: ProjectLifecycleState
      canEditCompanies?: boolean
      /** 結案／封存的修改頁仍要顯示專案名稱與導覽。 */
      project?: { project_code: string; name: string }
      viewerPermissions?: string[]
    }
  | { kind: 'not-found'; projectId: string }
  | {
      kind: 'ready'
      projectId: string
      project: Project
      companyRoles: CompanyRole[]
      viewerPermissions: string[]
    }

type ReturnState = { returnTo?: unknown; returnQuery?: unknown }

function toDraft(project: Project): Draft {
  return {
    company_role: project.company_role,
    project_code: project.project_code,
    name: project.name,
    client_name: project.client_name,
    site_location: project.site_location,
    planned_start_date: project.planned_start_date ?? '',
    planned_completion_date: project.planned_completion_date ?? '',
  }
}

function toInput(draft: Draft): ProjectFieldsInput {
  return {
    ...draft,
    project_code: draft.project_code.trim(),
    name: draft.name.trim(),
    client_name: draft.client_name.trim(),
    site_location: draft.site_location.trim(),
    planned_start_date: draft.planned_start_date || null,
    planned_completion_date: draft.planned_completion_date || null,
  }
}

/** ADM-R54：只接受清單或同專案首頁，避免回傳 state 導向其他路由。 */
function safeReturnTo(value: unknown, projectId: string): string {
  if (
    value === ROUTES.adminProjects.path ||
    value === ROUTES.projectListManage.path
  )
    return value
  return `/projects/${projectId}`
}

function safeProjectQuery(value: unknown): string {
  if (typeof value !== 'string') return ''
  if (/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(value.trim())) return ''
  return value
}

/** ADM-R54：以專案權限守門的獨立專案修改頁。 */
export default function ProjectEditPage() {
  const { projectId = '' } = useParams()
  const { user } = useCurrentUser()
  const location = useLocation()
  const navigate = useNavigate()
  const guard = useSubmitGuard()
  const routeState = location.state as ReturnState | null
  const returnTo = safeReturnTo(routeState?.returnTo, projectId)
  const returnQuery =
    returnTo === ROUTES.adminProjects.path ||
    returnTo === ROUTES.projectListManage.path
      ? safeProjectQuery(routeState?.returnQuery)
      : ''
  const returnState = returnQuery ? { projectQuery: returnQuery } : null
  const backLabel =
    returnTo === ROUTES.projectListManage.path
      ? '返回專案管理'
      : returnTo === ROUTES.adminProjects.path
        ? '返回我的專案'
        : '返回概況'
  const [loadState, setLoadState] = useState<LoadState>({ kind: 'loading' })
  const [retry, setRetry] = useState(0)
  const [companiesDirty, setCompaniesDirty] = useState(false)
  const [companySaveRequest, setCompanySaveRequest] = useState(0)
  // 公司區塊回到無變更時歸零，之後再改不會自動重跳「還沒儲存」提醒。
  const handleCompaniesDirty = useCallback((dirty: boolean) => {
    setCompaniesDirty(dirty)
    if (!dirty) setCompanySaveRequest(0)
  }, [])
  const [loadRetryProject, setLoadRetryProject] = useState('')
  const loadManualPending = useRef('')
  const [rolesRetryProject, setRolesRetryProject] = useState('')
  const [rolesRetry, setRolesRetry] = useState(0)
  const [draftState, setDraftState] = useState<{
    projectId: string
    draft: Draft
  } | null>(null)
  const [roleState, setRoleState] = useState<{
    projectId: string
    status: 'loading' | 'ready' | 'error'
    roles: CompanyRole[]
  } | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [writeUncertain, setWriteUncertain] = useState(false)
  const [writeVerificationMessage, setWriteVerificationMessage] = useState('')
  const writeUncertainRef = useRef(false)
  const verificationPending = useRef(false)
  const [confirmWriteVerification, setConfirmWriteVerification] =
    useState(false)
  const [confirmRoleChangeOpen, setConfirmRoleChangeOpen] = useState(false)
  const [focusTarget, setFocusTarget] = useState<string | null>(null)
  const [focusRequest, setFocusRequest] = useState(0)
  const [reasonFocusRequest, setReasonFocusRequest] = useState(0)
  const mounted = useRef(false)
  const currentProjectId = useRef(projectId)
  currentProjectId.current = projectId
  const headingRef = useRef<HTMLHeadingElement | null>(null)
  const reasonRef = useRef<HTMLTextAreaElement | null>(null)
  const roleSelectRef = useRef<HTMLSelectElement | null>(null)
  const errorRef = useRef<HTMLParagraphElement | null>(null)
  const returnFocusToRole = useRef(false)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  useEffect(() => {
    setLoadRetryProject(
      loadManualPending.current === projectId ? projectId : '',
    )
    loadManualPending.current = ''
    setRolesRetryProject('')
    let active = true
    let verificationTimedOut = false
    const verifyingWrite = verificationPending.current
    const controller = verifyingWrite ? new AbortController() : null
    const load = getWorkflowSummary(projectId).then(async (summary) => {
      if (!active || verificationTimedOut) return
      if (
        (summary.project.lifecycle_state ?? 'ACTIVE') !== 'ACTIVE' ||
        (!user.is_admin &&
          !(
            summary.can_update_companies ??
            summary.viewer_permission_codes.includes('project.update')
          ))
      ) {
        setLoadState({
          kind: 'denied',
          projectId,
          lifecycleState: summary.project.lifecycle_state,
          project: {
            project_code: summary.project.project_code,
            name: summary.project.name,
          },
          viewerPermissions: summary.viewer_permission_codes,
          canEditCompanies:
            user.is_admin ||
            (summary.can_update_companies ??
              summary.viewer_permission_codes.includes('project.update')),
        })
        return
      }
      const [project, companyRoles] = await Promise.all([
        getProject(projectId, controller?.signal),
        listCompanyRoles(controller?.signal),
      ])
      if (active && !verificationTimedOut) {
        setLoadState({
          kind: 'ready',
          projectId,
          project,
          companyRoles,
          viewerPermissions: summary.viewer_permission_codes,
        })
        setRoleState({ projectId, status: 'ready', roles: companyRoles })
        if (verificationPending.current) {
          verificationPending.current = false
          writeUncertainRef.current = false
          setWriteUncertain(false)
          setDraftState({ projectId, draft: toDraft(project) })
          setConfirmRoleChangeOpen(false)
          setReason('')
          setReasonError('')
          setError('')
          setWriteVerificationMessage(
            '已重新讀取專案狀態，請核對內容後再儲存；系統沒有重送更新。',
          )
        } else {
          setDraftState((current) =>
            current?.projectId === projectId
              ? current
              : { projectId, draft: toDraft(project) },
          )
        }
      }
    })
    const pending = verifyingWrite
      ? withProjectReadDeadline(load, () => {
          verificationTimedOut = true
          controller?.abort()
        })
      : load
    void pending.catch((caught: unknown) => {
      if (!active) return
      if (isForbidden(caught)) {
        setLoadState({ kind: 'denied', projectId })
      } else if (isNotFound(caught)) {
        setLoadState({ kind: 'not-found', projectId })
      } else {
        setLoadState({
          kind: 'error',
          message: verificationPending.current
            ? caught instanceof ProjectReadTimeoutError
              ? '重新讀取逾時，儲存結果仍不確定；請稍後再讀取，系統不會重送更新。'
              : `重新讀取失敗，儲存結果仍不確定：${managementErrorMessage(caught)}`
            : managementErrorMessage(caught),
          projectId,
        })
      }
    })
    return () => {
      active = false
      controller?.abort()
    }
  }, [projectId, retry, user.is_admin])

  useEffect(() => {
    if (!focusTarget || !focusRequest) return
    const targetId =
      focusTarget === 'name'
        ? 'project-name'
        : focusTarget.replaceAll('_', '-')
    const target = document.getElementById(`edit-${targetId}`)
    if (!target) return
    target.scrollIntoView?.({ block: 'nearest' })
    target.focus({ preventScroll: true })
  }, [focusRequest, focusTarget])

  useEffect(() => {
    if (reasonFocusRequest === 0 || !reasonError) return
    reasonRef.current?.scrollIntoView?.({ block: 'nearest' })
    reasonRef.current?.focus({ preventScroll: true })
  }, [reasonError, reasonFocusRequest])

  useEffect(() => {
    if (!error) return
    errorRef.current?.scrollIntoView?.({ block: 'nearest' })
    errorRef.current?.focus({ preventScroll: true })
  }, [error])

  useEffect(() => {
    if (!confirmRoleChangeOpen && returnFocusToRole.current) {
      returnFocusToRole.current = false
      // 確認框關閉後版面縮短，焦點的角色下拉要明確捲回視窗內，並留出上方標籤。
      roleSelectRef.current?.scrollIntoView?.({ block: 'center' })
      roleSelectRef.current?.focus({ preventScroll: true })
    }
  }, [confirmRoleChangeOpen])

  const ready = loadState.kind === 'ready' ? loadState : null
  const readyProjectId = ready?.projectId
  useEffect(() => {
    if (!readyProjectId) return
    headingRef.current?.scrollIntoView?.({ block: 'start' })
    headingRef.current?.focus()
  }, [readyProjectId])

  const project = ready?.project ?? null
  const draft =
    project && draftState?.projectId === projectId
      ? draftState.draft
      : project
        ? toDraft(project)
        : null
  const companyRoles =
    roleState?.projectId === projectId ? roleState.roles : []
  const roleStatus =
    roleState?.projectId === projectId ? roleState.status : 'loading'
  const isDirty = Boolean(
    project &&
    draft &&
    Object.keys(draft).some(
      (key) =>
        draft[key as keyof Draft] !== toDraft(project)[key as keyof Draft],
    ),
  )
  const leaveGuard = useUnsavedNavigationGuard(isDirty || companiesDirty)

  async function retryRoles() {
    setRolesRetryProject(projectId)
    setRolesRetry((value) => value + 1)
    setFieldErrors((current) => ({ ...current, company_role: '' }))
    setError('')
    setRoleState({ projectId, status: 'loading', roles: [] })
    try {
      const roles = await listCompanyRoles()
      setRoleState({ projectId, status: 'ready', roles })
    } catch {
      setRoleState({ projectId, status: 'error', roles: [] })
    }
  }

  function change(field: keyof Draft, value: string) {
    if (!draft || !project) return
    setDraftState({ projectId, draft: { ...draft, [field]: value } })
    setFieldErrors((current) => ({ ...current, [field]: '' }))
    if (!writeUncertainRef.current) setError('')
    if (field === 'company_role') {
      setReasonError('')
      setConfirmRoleChangeOpen(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (writeUncertainRef.current || !draft || !project || !guard.enter())
      return
    setError('')
    setWriteVerificationMessage('')
    setFieldErrors({})
    setReasonError('')
    if (companiesDirty) {
      setCompanySaveRequest((value) => value + 1)
      guard.leave()
      return
    }
    if (draft.company_role !== project.company_role) {
      setConfirmRoleChangeOpen(true)
      guard.leave()
      return
    }
    await persist(null)
  }

  async function persist(roleChangeReason: string | null) {
    if (writeUncertainRef.current || !draft || !project) return
    const input = toInput(draft)
    const original = toInput(toDraft(project))
    const changed = Object.fromEntries(
      Object.entries(input).filter(
        ([key, value]) => original[key as keyof ProjectFieldsInput] !== value,
      ),
    )
    if (Object.keys(changed).length === 0) {
      guard.leave()
      leaveGuard.allowNavigation(() =>
        navigate(returnTo, { replace: true, state: returnState }),
      )
      return
    }
    if (changed.company_role !== undefined && roleChangeReason !== null) {
      changed.company_role_change_reason = roleChangeReason
    }
    setSaving(true)
    try {
      const saved = await updateProject(projectId, changed)
      if (!mounted.current || currentProjectId.current !== projectId) return
      const state = {
        projectNotice: `專案「${saved.name}」已儲存。`,
        ...(returnState ?? {}),
      }
      leaveGuard.allowNavigation(() =>
        navigate(returnTo, { replace: true, state }),
      )
    } catch (caught) {
      if (!mounted.current || currentProjectId.current !== projectId) return
      if (caught instanceof ProjectWriteTimeoutError) {
        writeUncertainRef.current = true
        setWriteUncertain(true)
        setConfirmRoleChangeOpen(false)
        setWriteVerificationMessage('')
        setError('儲存結果還不確定，請重新讀取並核對。')
      } else if (isForbidden(caught)) {
        setLoadState({ kind: 'denied', projectId })
      } else if (
        caught instanceof HttpError &&
        caught.code === 'project.company_role_reason_required'
      ) {
        setReasonFocusRequest((value) => value + 1)
        setReasonError('改本公司角色必須填寫變更原因。')
      } else if (caught instanceof HttpError && caught.fields?.length) {
        const mapped = mapFieldErrors(caught.fields, [
          { path: '/project_code', key: 'project_code' },
          { path: '/name', key: 'name' },
          { path: '/client_name', key: 'client_name' },
          { path: '/site_location', key: 'site_location' },
          { path: '/company_role', key: 'company_role' },
          { path: '/company_role_change_reason', key: 'reason' },
        ])
        const messages = Object.fromEntries(
          Object.entries(mapped.errors).map(([key, code]) => [
            key,
            key === 'company_role'
              ? '這個角色不能使用，請重新選擇。'
              : fieldErrorMessage(code),
          ]),
        )
        if (messages.reason) {
          setReasonFocusRequest((value) => value + 1)
          setReasonError('變更原因最多 256 個字元。')
        } else {
          setConfirmRoleChangeOpen(false)
        }
        setFieldErrors(messages)
        if (!messages.reason) {
          const first = [
            'project_code',
            'name',
            'client_name',
            'site_location',
            'company_role',
          ].find((key) => messages[key])
          if (first) {
            setFocusTarget(first)
            setFocusRequest((value) => value + 1)
          }
        }
        if (mapped.unmatched.length) {
          setError(managementErrorMessage(caught))
        }
      } else {
        setError(managementErrorMessage(caught))
      }
    } finally {
      if (mounted.current && currentProjectId.current === projectId) {
        setSaving(false)
        guard.leave()
      }
    }
  }

  async function confirmRoleChange() {
    if (writeUncertainRef.current) return
    if (companiesDirty) {
      setConfirmRoleChangeOpen(false)
      setCompanySaveRequest((value) => value + 1)
      return
    }
    const trimmed = reason.trim()
    if (!trimmed) {
      setReasonFocusRequest((value) => value + 1)
      setReasonError('請填寫變更原因。')
      return
    }
    if (trimmed.length > REASON_MAX_LENGTH) {
      setReasonFocusRequest((value) => value + 1)
      setReasonError(`變更原因最多 ${REASON_MAX_LENGTH} 個字元。`)
      return
    }
    setReasonError('')
    if (!guard.enter()) return
    await persist(trimmed)
  }

  if (
    loadState.kind === 'loading' ||
    ('projectId' in loadState && loadState.projectId !== projectId)
  ) {
    return <p role="status">正在載入專案…</p>
  }
  if (loadState.kind === 'denied') {
    const lifecycleState = loadState.lifecycleState
    if (!lifecycleState || lifecycleState === 'ACTIVE')
      return <ProjectDeniedPage />
    const editable =
      lifecycleState !== 'ARCHIVED' && Boolean(loadState.canEditCompanies)
    return (
      <ProjectSectionShell
        activeSection="home"
        backLabel={backLabel}
        backState={returnState}
        backTo={returnTo}
        project={
          loadState.project
            ? { ...loadState.project, lifecycle_state: lifecycleState }
            : null
        }
        projectId={projectId}
        viewerPermissions={loadState.viewerPermissions ?? []}
      >
        <section
          className="project-edit-page"
          aria-labelledby="project-edit-heading"
        >
          <h2 id="project-edit-heading">
            {editable ? '修改相關公司' : '查看相關公司'}
          </h2>
          <ProjectCompanies
            projectId={projectId}
            readOnly={!editable}
            onDirtyChange={handleCompaniesDirty}
          />
          <UnsavedLeaveBox guard={leaveGuard} />
        </section>
      </ProjectSectionShell>
    )
  }
  if (loadState.kind === 'not-found') return <ProjectNotFound />
  if (loadState.kind === 'error') {
    return (
      <section aria-label="載入專案失敗">
        <BackLink state={returnState} to={returnTo}>
          {backLabel}
        </BackLink>
        <Notice
          variant="error"
          autoReveal={loadRetryProject === projectId}
          requestKey={retry}
        >
          {loadState.message}
        </Notice>
        <button
          onClick={() => {
            loadManualPending.current = projectId
            setLoadState({ kind: 'loading' })
            setError('')
            setFieldErrors({})
            setReasonError('')
            setConfirmRoleChangeOpen(false)
            setRetry((value) => value + 1)
          }}
          type="button"
        >
          重新載入
        </button>
      </section>
    )
  }
  if (!ready || !project || !draft) return null

  return (
    <ProjectSectionShell
      activeSection="home"
      backLabel={backLabel}
      backState={returnState}
      backTo={returnTo}
      project={ready.project}
      projectId={projectId}
      viewerPermissions={ready.viewerPermissions}
    >
      <section
        className="project-edit-page"
        aria-labelledby="project-edit-heading"
      >
        <UnsavedLeaveBox guard={leaveGuard} />
        <h2 id="project-edit-heading" ref={headingRef} tabIndex={-1}>
          修改專案
        </h2>
        <section className="project-settings-card" aria-label="專案資料">
          <form
            id="project-edit-form"
            className="project-create-form"
            onKeyDown={(event) => {
              if (blockImeEnter(event)) return
              // 下拉選單按 Enter 不應直接送出整張表單。
              if (
                event.key === 'Enter' &&
                event.target instanceof HTMLSelectElement
              )
                event.preventDefault()
            }}
            onSubmit={submit}
          >
            <FormErrorSummary
              errors={[
                [
                  'company_role',
                  'edit-company-role',
                  '本公司在這個案子的角色',
                ],
                ['project_code', 'edit-project-code', '專案代號'],
                ['name', 'edit-project-name', '工程名稱'],
                ['client_name', 'edit-client-name', '業主／委託單位'],
                ['site_location', 'edit-site-location', '整體工程地點'],
              ].flatMap(([key, fieldId, fieldLabel]) =>
                fieldErrors[key]
                  ? [{ fieldId, fieldLabel, message: fieldErrors[key] }]
                  : [],
              )}
            />
            <fieldset disabled={saving}>
              <FormGroup title="專案資料">
                <FormField
                  description="選您公司在這個工地的身分，會決定報表種類。同一工地要用另一種身分，請另開專案。"
                  error={fieldErrors.company_role}
                  id="edit-company-role"
                  label="本公司在這個案子的角色"
                  required
                  aria-required="true"
                >
                  {(control) => (
                    <select
                      {...control}
                      disabled={roleStatus !== 'ready'}
                      onChange={(event) =>
                        change('company_role', event.target.value)
                      }
                      ref={roleSelectRef}
                      required
                      aria-required="true"
                      value={draft.company_role}
                    >
                      {companyRoles.map((role) => (
                        <option key={role.value} value={role.value}>
                          {role.label}
                        </option>
                      ))}
                      {!companyRoles.some(
                        (role) => role.value === draft.company_role,
                      ) && (
                        <option value={draft.company_role}>
                          {draft.company_role}
                        </option>
                      )}
                    </select>
                  )}
                </FormField>
                {roleStatus === 'error' && (
                  <Notice
                    variant="error"
                    autoReveal={rolesRetryProject === projectId}
                    requestKey={rolesRetry}
                  >
                    無法載入角色選項。{' '}
                    <button onClick={() => void retryRoles()} type="button">
                      重新載入
                    </button>
                  </Notice>
                )}
                <FormField
                  error={fieldErrors.project_code}
                  id="edit-project-code"
                  label="專案代號"
                  required
                  aria-required="true"
                >
                  {(control) => (
                    <Input
                      {...control}
                      maxLength={32}
                      onChange={(event) =>
                        change('project_code', event.target.value)
                      }
                      required
                      aria-required="true"
                      value={draft.project_code}
                    />
                  )}
                </FormField>
                <FormField
                  error={fieldErrors.name}
                  id="edit-project-name"
                  label="工程名稱"
                  required
                  aria-required="true"
                >
                  {(control) => (
                    <Input
                      {...control}
                      maxLength={128}
                      onChange={(event) => change('name', event.target.value)}
                      required
                      aria-required="true"
                      value={draft.name}
                    />
                  )}
                </FormField>
                <FormField
                  description="此文字會列印於專案資料；下方相關公司另用於帶入統編、地址等公司資料。"
                  error={fieldErrors.client_name}
                  id="edit-client-name"
                  label="業主／委託單位"
                  required
                  aria-required="true"
                >
                  {(control) => (
                    <Input
                      {...control}
                      maxLength={128}
                      onChange={(event) =>
                        change('client_name', event.target.value)
                      }
                      required
                      aria-required="true"
                      value={draft.client_name}
                    />
                  )}
                </FormField>
                <FormField
                  error={fieldErrors.site_location}
                  id="edit-site-location"
                  label="整體工程地點"
                  required
                  aria-required="true"
                >
                  {(control) => (
                    <Input
                      {...control}
                      maxLength={256}
                      onChange={(event) =>
                        change('site_location', event.target.value)
                      }
                      required
                      aria-required="true"
                      value={draft.site_location}
                    />
                  )}
                </FormField>
                <FormField id="edit-start-date" label="預定開工日">
                  {(control) => (
                    <OptionalDateInput
                      {...control}
                      onChange={(event) =>
                        change('planned_start_date', event.target.value)
                      }
                      type="date"
                      value={draft.planned_start_date}
                    />
                  )}
                </FormField>
                <FormField id="edit-completion-date" label="預定完工日">
                  {(control) => (
                    <OptionalDateInput
                      {...control}
                      onChange={(event) =>
                        change('planned_completion_date', event.target.value)
                      }
                      type="date"
                      value={draft.planned_completion_date}
                    />
                  )}
                </FormField>
              </FormGroup>
            </fieldset>
            {error && (
              <p ref={errorRef} role="alert" tabIndex={-1}>
                {error}
              </p>
            )}
            {writeVerificationMessage && (
              <Notice variant="info">{writeVerificationMessage}</Notice>
            )}
            {writeUncertain && (
              <button
                className="btn"
                onClick={() => setConfirmWriteVerification(true)}
                type="button"
              >
                重新讀取已儲存內容…
              </button>
            )}
          </form>
          {confirmWriteVerification && writeUncertain && (
            <ConfirmBox
              cancelLabel="繼續編輯"
              confirmLabel="捨棄變更"
              onCancel={() => setConfirmWriteVerification(false)}
              onConfirm={() => {
                setConfirmWriteVerification(false)
                verificationPending.current = true
                loadManualPending.current = projectId
                setLoadState({ kind: 'loading' })
                setError('')
                setWriteVerificationMessage('')
                setRetry((value) => value + 1)
              }}
              title="重新讀取專案"
              variant="danger"
            >
              <p>將捨棄本頁專案與公司設定草稿。</p>
            </ConfirmBox>
          )}
          {confirmRoleChangeOpen && (
            <ConfirmBox
              asForm
              busy={saving}
              cancelLabel="取消"
              confirmLabel="確認修改角色"
              label="修改本公司角色"
              noValidate
              onCancel={() => {
                returnFocusToRole.current = true
                setConfirmRoleChangeOpen(false)
              }}
              onConfirm={confirmRoleChange}
              variant="neutral"
            >
              <p>
                要把「{project.name}」的本公司角色由「
                {companyRoles.find(
                  (role) => role.value === project.company_role,
                )?.label ?? project.company_role}
                」改為「
                {companyRoles.find((role) => role.value === draft.company_role)
                  ?.label ?? draft.company_role}
                」嗎？
              </p>
              <p>
                之後新增的查驗單改為新的檢查層級，既有查驗單與已產生的報告維持原樣。
              </p>
              <label htmlFor="edit-company-role-reason">
                <span className="required-label">
                  變更原因 <RequiredMark />
                </span>
                <textarea
                  aria-describedby={
                    reasonError ? 'edit-company-role-reason-error' : undefined
                  }
                  aria-invalid={reasonError ? 'true' : undefined}
                  id="edit-company-role-reason"
                  maxLength={REASON_MAX_LENGTH}
                  onChange={(event) => {
                    setReason(event.target.value)
                    setReasonError('')
                  }}
                  ref={reasonRef}
                  required
                  aria-required="true"
                  value={reason}
                />
              </label>
              <FieldError id="edit-company-role-reason-error">
                {reasonError}
              </FieldError>
            </ConfirmBox>
          )}
          {confirmRoleChangeOpen && (
            <p id="project-confirm-help" className="field-hint">
              請先回答上方的確認
            </p>
          )}
          {roleStatus === 'loading' && (
            <p id="project-role-help" className="field-hint">
              正在載入角色選項，完成後即可儲存。
            </p>
          )}
        </section>
        <ProjectCompanies
          projectId={projectId}
          disabled={saving}
          saveRequest={companySaveRequest}
          onDirtyChange={handleCompaniesDirty}
        />
        <BottomBar
          aria-label="專案表單操作"
          className="project-edit-actions"
          desktopSticky
        >
          <button
            className="btn"
            disabled={saving || confirmRoleChangeOpen}
            onClick={() => navigate(returnTo, { state: returnState })}
            type="button"
          >
            取消
          </button>
          <FormSubmitButton
            form="project-edit-form"
            aria-busy={saving}
            className={confirmRoleChangeOpen ? 'btn' : 'btn-primary'}
            aria-describedby={
              confirmRoleChangeOpen
                ? 'project-confirm-help'
                : roleStatus === 'loading'
                  ? 'project-role-help'
                  : undefined
            }
            disabled={
              writeUncertain ||
              confirmRoleChangeOpen ||
              saving ||
              roleStatus === 'loading'
            }
          >
            {saving ? '儲存中…' : '儲存專案'}
          </FormSubmitButton>
        </BottomBar>
      </section>
    </ProjectSectionShell>
  )
}
