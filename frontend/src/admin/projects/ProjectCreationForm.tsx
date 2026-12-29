import { OptionalDateInput } from '../../ui/OptionalDateInput'
import { managerCompanyReminder } from './managerCompanyReminder'
import { Notice } from '../../ui/Notice'
import { useEffect, useRef, useState, type FormEvent } from 'react'

import { managementErrorMessage } from '../api'
import { useCurrentUser } from '../../auth/useCurrentUser'
import {
  BottomBar,
  FormErrorSummary,
  FormField,
  FormGroup,
} from '../../components'
import { Input } from '../../components/Input'
import { HttpError } from '../../http'
import { fieldErrorMessage, mapFieldErrors } from '../../ui/fieldErrors'
import { blockImeEnter, useSubmitGuard } from '../../ui/submitGuard'
import {
  createProject,
  ProjectWriteTimeoutError,
  DEFAULT_COMPANY_ROLE,
  listCompanyRoles,
  searchManagerCandidates,
  personLabel,
  type CompanyRole,
  type MemberCandidate,
  type Project,
  type ProjectInput,
} from './api'
import {
  CANDIDATE_TRUNCATED_HINT,
  useCandidateSearch,
} from './useCandidateSearch'

// 表單草稿：日期與專案經理人選用字串保存（輸入框的值）。送出時日期
// 轉成 null；專案經理必選（DOM-R65）。
type ProjectDraft = Omit<
  ProjectInput,
  'planned_start_date' | 'planned_completion_date' | 'manager_user_id'
> & {
  planned_start_date: string
  planned_completion_date: string
  manager_user_id: string
}

const EMPTY_DRAFT: ProjectDraft = {
  company_role: DEFAULT_COMPANY_ROLE,
  project_code: '',
  name: '',
  client_name: '',
  site_location: '',
  planned_start_date: '',
  planned_completion_date: '',
  manager_user_id: '',
}

/**
 * ADM-R32、DOM-R65：開設專案必須指定一位專案經理（可以是自己）。
 *
 * 表單頁父層負責離頁確認與成功導向，這裡只回報送出結果。
 */
export function ProjectCreationForm({
  isAdmin,
  onDirtyChange,
  onCancel,
  onCreated,
}: {
  isAdmin: boolean
  onDirtyChange?: (dirty: boolean) => void
  onCancel: () => void
  onCreated: (project: Project) => void | Promise<void>
}) {
  const guard = useSubmitGuard()
  const { user: currentUser } = useCurrentUser()
  // 預設把自己當專案經理（內建系統帳號不能當經理，所以不預設）；其他人
  // 用搜尋框挑選。
  const self: MemberCandidate | null = currentUser.is_system
    ? null
    : {
        id: currentUser.id,
        username: currentUser.username,
        name_zh: currentUser.name_zh,
        company_name: null,
      }
  const [draft, setDraft] = useState<ProjectDraft>({
    ...EMPTY_DRAFT,
    manager_user_id: self?.id ?? '',
  })
  const [roles, setRoles] = useState<CompanyRole[]>([])
  const search = useCandidateSearch(searchManagerCandidates)
  // 已選的人要在改搜尋後仍留在選單裡，所以另存選中的那一位。
  const [picked, setPicked] = useState<MemberCandidate | null>(self)
  const [loadError, setLoadError] = useState('')
  const [optionsLoading, setOptionsLoading] = useState(true)
  const [optionsRetry, setOptionsRetry] = useState(0)
  const optionsManualPending = useRef<boolean | null>(null)
  const [optionsReveal, setOptionsReveal] = useState(false)
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [submissionUncertain, setSubmissionUncertain] = useState(false)
  const submissionUncertainRef = useRef(false)
  const headingRef = useRef<HTMLHeadingElement | null>(null)
  const Heading = isAdmin ? 'h2' : 'h1'
  const requestErrorRef = useRef<HTMLParagraphElement | null>(null)
  // 預設的專案經理（自己）不算使用者改過的欄位。
  const initialDraft: ProjectDraft = {
    ...EMPTY_DRAFT,
    manager_user_id: self?.id ?? '',
  }
  const dirty = Object.keys(initialDraft).some(
    (field) =>
      draft[field as keyof ProjectDraft] !==
      initialDraft[field as keyof ProjectDraft],
  )

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])

  useEffect(() => {
    if (!error || !requestErrorRef.current) return
    // #734 T7：一般送出錯誤置於按鈕前並聚焦，不捲回頁面頂端。
    const message = requestErrorRef.current
    const block =
      message.getBoundingClientRect().height > window.innerHeight * 0.8
        ? 'start'
        : 'nearest'
    message.scrollIntoView?.({ block })
    message.focus({ preventScroll: true })
  }, [error])

  useEffect(() => {
    setOptionsReveal(optionsManualPending.current === isAdmin)
    optionsManualPending.current = null
    let active = true
    // 專案經理人選改由搜尋框查詢專用的候選端點（限 Admin 與跨專案管理
    // 權，只回名冊欄位），不依賴需要人員管理權的 GET /users（DOM-R65）。
    listCompanyRoles()
      .then((companyRoles) => {
        if (!active) return
        setRoles(companyRoles)
      })
      .catch((caught: unknown) => {
        if (active) setLoadError(managementErrorMessage(caught))
      })
      .finally(() => {
        if (active) setOptionsLoading(false)
      })
    return () => {
      active = false
    }
  }, [isAdmin, optionsRetry, currentUser.id])

  function change(field: keyof ProjectDraft, value: string) {
    setDraft((current) => ({ ...current, [field]: value }))
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submissionUncertainRef.current || !guard.enter()) return
    setError('')
    setFieldErrors({})
    setSaving(true)
    const input: ProjectInput = {
      project_code: draft.project_code.trim(),
      name: draft.name.trim(),
      client_name: draft.client_name.trim(),
      site_location: draft.site_location.trim(),
      company_role: draft.company_role,
      planned_start_date: draft.planned_start_date || null,
      planned_completion_date: draft.planned_completion_date || null,
      manager_user_id: draft.manager_user_id,
    }
    try {
      const project = await createProject(input)
      await onCreated(project)
    } catch (caught) {
      if (caught instanceof ProjectWriteTimeoutError) {
        submissionUncertainRef.current = true
        setSubmissionUncertain(true)
        setError('新增結果還不確定，請先返回專案清單核對；不要再次送出。')
        return
      }
      // 帶欄位指標的 422 顯示在對應欄位旁；對不上欄位的錯誤才放在
      // 表單一般訊息區，不讓錯誤只剩一句通用說明。
      if (caught instanceof HttpError && caught.fields?.length) {
        const mapped = mapFieldErrors(caught.fields, [
          { path: '/project_code', key: 'project_code' },
          { path: '/name', key: 'name' },
          { path: '/client_name', key: 'client_name' },
          { path: '/site_location', key: 'site_location' },
          { path: '/company_role', key: 'company_role' },
          { path: '/manager_user_id', key: 'manager_user_id' },
        ])
        const messages = Object.fromEntries(
          Object.entries(mapped.errors).map(([key, code]) => [
            key,
            fieldErrorMessage(code),
          ]),
        )
        setFieldErrors(messages)
        setError(mapped.unmatched.length ? managementErrorMessage(caught) : '')
      } else {
        setError(managementErrorMessage(caught))
      }
    } finally {
      guard.leave()
      setSaving(false)
    }
  }

  function cancel() {
    onCancel()
  }

  return (
    <form
      className="project-create-form"
      onKeyDown={blockImeEnter}
      onSubmit={submit}
    >
      <Heading ref={headingRef} tabIndex={-1}>
        新增專案
      </Heading>
      {loadError && (
        <div>
          <Notice
            variant="error"
            autoReveal={optionsReveal}
            requestKey={optionsRetry}
          >
            無法載入選項：{loadError}
          </Notice>
          <button
            disabled={optionsLoading}
            onClick={() => {
              optionsManualPending.current = isAdmin
              setOptionsLoading(true)
              setLoadError('')
              setOptionsRetry((value) => value + 1)
            }}
            type="button"
          >
            重新載入選項
          </button>
        </div>
      )}
      <FormErrorSummary
        errors={[
          ['project_code', 'project-code', '專案代號'],
          ['name', 'project-name', '工程名稱'],
          ['client_name', 'client-name', '業主／委託單位'],
          ['site_location', 'site-location', '整體工程地點'],
          ['company_role', 'company-role', '本公司在這個案子的角色'],
          ['manager_user_id', 'manager-user', '專案經理'],
        ].flatMap(([key, fieldId, fieldLabel]) =>
          fieldErrors[key]
            ? [{ fieldId, fieldLabel, message: fieldErrors[key] }]
            : [],
        )}
      />
      <FormGroup title="專案資料">
        <FormField
          id="company-role"
          label="本公司在這個案子的角色"
          required
          description="選您公司在這個工地的身分，會決定報表種類。同一工地要用另一種身分，請另開專案。"
          error={fieldErrors.company_role}
        >
          {(control) => (
            <select
              {...control}
              required
              aria-required="true"
              value={draft.company_role}
              onChange={(event) => change('company_role', event.target.value)}
            >
              {roles.map((role) => (
                <option key={role.value} value={role.value}>
                  {role.label}
                  {role.inspection_level === 'self_inspection'
                    ? '（一級自主檢查）'
                    : role.inspection_level === 'spot_check'
                      ? '（二級抽查（驗））'
                      : ''}
                </option>
              ))}
            </select>
          )}
        </FormField>
        <FormField
          id="project-code"
          label="專案代號"
          required
          error={fieldErrors.project_code}
        >
          {(control) => (
            <Input
              {...control}
              maxLength={32}
              required
              aria-required="true"
              value={draft.project_code}
              onChange={(event) => change('project_code', event.target.value)}
            />
          )}
        </FormField>
        <FormField
          id="project-name"
          label="工程名稱"
          required
          error={fieldErrors.name}
        >
          {(control) => (
            <Input
              {...control}
              maxLength={128}
              required
              aria-required="true"
              value={draft.name}
              onChange={(event) => change('name', event.target.value)}
            />
          )}
        </FormField>
        <FormField
          id="client-name"
          label="業主／委託單位"
          required
          error={fieldErrors.client_name}
        >
          {(control) => (
            <Input
              {...control}
              maxLength={128}
              required
              aria-required="true"
              value={draft.client_name}
              onChange={(event) => change('client_name', event.target.value)}
            />
          )}
        </FormField>
        <FormField
          id="site-location"
          label="整體工程地點"
          required
          error={fieldErrors.site_location}
        >
          {(control) => (
            <Input
              {...control}
              maxLength={256}
              required
              aria-required="true"
              value={draft.site_location}
              onChange={(event) => change('site_location', event.target.value)}
            />
          )}
        </FormField>
        <FormField id="planned-start-date" label="預定開工日">
          {(control) => (
            <OptionalDateInput
              {...control}
              type="date"
              value={draft.planned_start_date}
              onChange={(event) =>
                change('planned_start_date', event.target.value)
              }
            />
          )}
        </FormField>
        <FormField id="planned-completion-date" label="預定完工日">
          {(control) => (
            <OptionalDateInput
              {...control}
              type="date"
              value={draft.planned_completion_date}
              onChange={(event) =>
                change('planned_completion_date', event.target.value)
              }
            />
          )}
        </FormField>
        <FormField
          id="manager-user"
          label="專案經理"
          required
          description="每個專案都要有一位專案經理，可以選自己；之後由專案經理加入其他成員。"
          error={fieldErrors.manager_user_id}
        >
          {(control) => (
            <>
              <input
                aria-label="搜尋人員"
                onChange={(event) => search.setQuery(event.target.value)}
                // 在搜尋框按 Enter 是要搜尋，不是送出整張新增專案表單。
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.preventDefault()
                }}
                placeholder="輸入至少 2 個字搜尋帳號或姓名"
                type="search"
                value={search.query}
              />
              <p className="field-hint">
                {search.status === 'loading'
                  ? '搜尋中…'
                  : search.status === 'failed'
                    ? `搜尋失敗：${search.message}`
                    : search.tooShort
                      ? '輸入至少 2 個字後顯示符合的人員。'
                      : search.candidates.length === 0
                        ? '沒有符合的人員。'
                        : search.hasMore
                          ? CANDIDATE_TRUNCATED_HINT
                          : ''}
              </p>
              <select
                {...control}
                required
                aria-required="true"
                value={draft.manager_user_id}
                onChange={(event) => {
                  change('manager_user_id', event.target.value)
                  setPicked(
                    search.candidates.find(
                      (person) => person.id === event.target.value,
                    ) ?? null,
                  )
                }}
              >
                <option value="">請選擇專案經理</option>
                {picked &&
                  !search.candidates.some(
                    (person) => person.id === picked.id,
                  ) && (
                    <option key={picked.id} value={picked.id}>
                      {personLabel(picked)}
                    </option>
                  )}
                {search.candidates.map((person) => (
                  <option key={person.id} value={person.id}>
                    {personLabel(person)}
                  </option>
                ))}
              </select>
              {managerCompanyReminder(currentUser, picked) && (
                <Notice variant="info" autoReveal={false}>
                  {managerCompanyReminder(currentUser, picked)}
                </Notice>
              )}
            </>
          )}
        </FormField>
      </FormGroup>
      {error && (
        <p ref={requestErrorRef} role="alert" tabIndex={-1}>
          {error}
        </p>
      )}
      {(optionsLoading || loadError) && (
        <p id="project-options-help" className="field-hint">
          {optionsLoading
            ? '正在載入專案選項，完成後即可新增。'
            : '請先重新載入專案選項。'}
        </p>
      )}
      <BottomBar aria-label="專案表單操作" desktopSticky>
        <button disabled={saving} onClick={cancel} type="button">
          取消
        </button>
        <button
          className="btn-primary"
          aria-busy={saving}
          aria-describedby={
            optionsLoading || loadError ? 'project-options-help' : undefined
          }
          disabled={
            saving ||
            submissionUncertain ||
            optionsLoading ||
            Boolean(loadError)
          }
          type="submit"
        >
          {saving ? '正在新增專案…' : '新增專案'}
        </button>
      </BottomBar>
    </form>
  )
}
