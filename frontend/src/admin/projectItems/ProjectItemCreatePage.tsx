import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate, useParams } from 'react-router'

import AccessDeniedPage from '../../components/layout/AccessDeniedPage'
import { useCurrentUser } from '../../auth/useCurrentUser'
import { httpErrorMessage, isForbidden } from '../../http'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { fieldErrorMessage } from '../../ui/fieldErrors'
import { FieldError, RequiredMark } from '../../ui/Form'
import {
  UnsavedLeaveBox,
  useUnsavedNavigationGuard,
} from '../../ui/navigation'
import { Notice } from '../../ui/Notice'
import { useSubmitGuard } from '../../ui/submitGuard'
import { useModalInert } from '../../ui/useModalInert'
import {
  readProjectItemDraft,
  removeProjectItemDraft,
} from '../../shared/projectItemDraftStorage'
import { ManagementApiError } from '../api'
import {
  filledPointRows,
  MAX_INSPECTION_POINTS,
  rowToPoint,
  validatePointRows,
  type PointCell,
  type PointRow,
} from '../templates/batchRows'
import { createBlankPointRow } from '../templates/pointRowIdentity'
import { PointGrid } from '../templates/PointGrid'
import type { CreatedItemNotice } from './createdItemNotice'
import type { ProjectItemCreateApi } from './api'
import { useCreateDraft } from './useCreateDraft'
import './ProjectItemLinks.css'
import './ProjectItemCreatePage.css'

const EDIT_PERMISSION = 'project_inspection_item.edit'
const NAME_CONFLICT_MESSAGES: Readonly<Record<string, string>> = {
  'project_inspection_item.duplicate_name':
    '這個專案已有同名查核項目，請換個名稱。',
  'project_inspection_item.inactive_name':
    '同名項目已停用，請換個名稱，或到「查核項目」清單的已停用區恢復它。',
}

type CreateDraft = { title: string; rows: PointRow[] }
type FocusTarget = {
  rowId?: string
  field?: PointCell
  title?: boolean
}
const TITLE_ERROR_ID = 'project-item-title-error'
const timeFormat = new Intl.DateTimeFormat('zh-TW', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})
const FIELD_NAMES: PointCell[] = [
  'title',
  'judgment',
  'standard',
  'unit',
  'photos',
  'instruction',
]

/**
 * 依 UDS-R07：編輯時只處理被編輯列、被編輯欄的本地錯誤，通過本地重驗
 * 才清除；其他列與其他欄的錯誤不動。判定改變會連帶影響標準與單位的
 * 規則，因此一併重驗這兩欄。已被移除的列的錯誤直接丟掉。
 */
function clearEditedErrors(
  errors: Record<string, string>,
  previous: PointRow[],
  next: PointRow[],
): Record<string, string> {
  const before = new Map(previous.map((row) => [row.id, row]))
  const live = new Set(next.map((row) => row.id))
  const result = Object.fromEntries(
    Object.entries(errors).filter(([key]) => {
      const rowId = key.slice(0, key.indexOf(':'))
      return rowId === 'item' || live.has(rowId)
    }),
  )
  const fresh = validatePointRows(next)
  if (!fresh['item:rows']) delete result['item:rows']
  for (const row of next) {
    const old = before.get(row.id)
    if (!old || old === row) continue
    // IP-R35：全空列不參與送出；立即清本地錯誤，避免失焦時尾端動作跳位。
    if (filledPointRows([row]).length === 0) {
      FIELD_NAMES.forEach((name) => delete result[`${row.id}:${name}`])
      continue
    }
    const edited = new Set(
      FIELD_NAMES.filter((name) => old[name] !== row[name]),
    )
    if (edited.has('judgment')) {
      edited.add('standard')
      edited.add('unit')
    }
    const rowFresh = validatePointRows([row])
    edited.forEach((name) => {
      const key = `${row.id}:${name}`
      if (!rowFresh[key]) delete result[key]
    })
  }
  return result
}

/** 這次編輯直接改到的欄位鍵（列 ID:欄位），用來標示伺服器舊錯誤待驗證。 */
function editedKeys(previous: PointRow[], next: PointRow[]): string[] {
  const before = new Map(previous.map((row) => [row.id, row]))
  return next.flatMap((row) => {
    const old = before.get(row.id)
    if (!old || old === row) return []
    return FIELD_NAMES.filter((name) => old[name] !== row[name]).map(
      (name) => `${row.id}:${name}`,
    )
  })
}

/**
 * 找到暫存草稿時必須先選擇的 modal（ADM-R38 例外）：以 portal 掛在 body，
 * 並讓其餘畫面 inert，焦點不會跑到底層表單。
 */
function RestoreDraftDialog({
  onContinue,
  onDiscard,
}: {
  onContinue: () => void
  onDiscard: () => void
}) {
  const [root, setRoot] = useState<HTMLDivElement | null>(null)
  useModalInert(true, root)
  return createPortal(
    <ConfirmBox
      cancelLabel="繼續編輯"
      confirmLabel="捨棄草稿"
      modal
      onCancel={onContinue}
      onConfirm={onDiscard}
      role="dialog"
      rootRef={setRoot}
      title="找到暫存的草稿"
      variant="danger"
    >
      <p>草稿只保存在這台裝置。要繼續編輯，或捨棄這份草稿？</p>
    </ConfirmBox>,
    document.body,
  )
}

const blankDraft = (): CreateDraft => ({
  title: '',
  rows: [createBlankPointRow()],
})

function createErrorMessage(error: unknown): string {
  if (isForbidden(error)) return '你沒有權限在這個專案新增查核項目。'
  return httpErrorMessage(error, {
    codes: {
      'request.validation_failed': '請檢查項目名稱與查核項次的必填欄位。',
      'resource.not_found': '找不到這個專案，請返回專案重新選擇。',
    },
    fallback: '新增失敗，請稍後再試。',
  })
}

function isDraft(value: unknown): value is CreateDraft {
  if (!value || typeof value !== 'object') return false
  const draft = value as Partial<CreateDraft>
  return (
    typeof draft.title === 'string' &&
    Array.isArray(draft.rows) &&
    draft.rows.length > 0 &&
    new Set(draft.rows.map((row) => row?.id)).size === draft.rows.length &&
    draft.rows.every(
      (row) =>
        row &&
        typeof row.id === 'string' &&
        /^[A-Za-z0-9_-]{1,100}$/.test(row.id) &&
        typeof row.title === 'string' &&
        ['', 'none', 'text', 'numeric'].includes(row.judgment) &&
        typeof row.standard === 'string' &&
        typeof row.unit === 'string' &&
        typeof row.photos === 'string' &&
        typeof row.instruction === 'string',
    )
  )
}

function pointErrorsToCells(
  fields: Array<{ path: string; code: string }>,
  rows: PointRow[],
): Record<string, string> {
  const result: Record<string, string> = {}
  fields.forEach(({ path, code }) => {
    if (path === '/title') return
    const match = path.match(/^\/inspection_points\/(\d+)\/(.*)$/)
    if (!match) return
    const row = filledPointRows(rows)[Number(match[1])]
    if (!row) return
    const nested = match[2]
    const field: PointCell = nested.startsWith('numeric_standard')
      ? nested === 'numeric_standard/unit'
        ? 'unit'
        : 'standard'
      : nested.startsWith('evidence_requirements')
        ? 'photos'
        : nested.startsWith('measurement_fields')
          ? nested.includes('/name')
            ? 'title'
            : 'unit'
          : nested.startsWith('text_standard')
            ? 'standard'
            : nested === 'instruction'
              ? 'instruction'
              : nested === 'title'
                ? 'title'
                : 'judgment'
    result[`${row.id}:${field}`] = fieldErrorMessage(code)
  })
  return result
}

/** IP-R34／IP-R35：在專案內以表格直接建立項目並保護本機草稿。 */
export default function ProjectItemCreatePage({
  api,
  viewerPermissions,
}: {
  api: ProjectItemCreateApi
  /** 專案有效權限碼；後端已把模組可使用總開關算進去（IP-R30）。 */
  viewerPermissions: string[]
}) {
  const { projectId = '' } = useParams()
  const { user } = useCurrentUser()
  return (
    <ProjectItemCreateEditor
      key={`${projectId}:${user.id}`}
      api={api}
      projectId={projectId}
      userId={user.id}
      viewerPermissions={viewerPermissions}
    />
  )
}

function ProjectItemCreateEditor({
  api,
  projectId,
  userId,
  viewerPermissions,
}: {
  api: ProjectItemCreateApi
  projectId: string
  userId: string
  viewerPermissions: string[]
}) {
  const navigate = useNavigate()
  const guard = useSubmitGuard()
  const [draftStartup] = useState(() => {
    const stored = readProjectItemDraft<CreateDraft>(projectId, userId)
    if (stored && isDraft(stored.value)) {
      return {
        status: 'choose' as const,
        draft: stored.value,
        savedAt: stored.savedAt,
        removeInvalid: false,
      }
    }
    return {
      status: 'ready' as const,
      draft: null,
      savedAt: null,
      removeInvalid: Boolean(stored),
    }
  })
  const [draft, setDraft] = useState<CreateDraft>(blankDraft)
  const [draftStatus, setDraftStatus] = useState<'choose' | 'ready'>(
    draftStartup.status,
  )
  const [restoreDraft, setRestoreDraft] = useState<CreateDraft | null>(
    draftStartup.draft,
  )
  const [titleError, setTitleError] = useState('')
  // 伺服器 422 的錯誤留到下次送出才重驗；本地錯誤則在被編輯欄通過
  // 重驗時清除（UDS-R07、IP-AC38）。
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({})
  // UDS-R32：被改動過的欄位，其伺服器舊錯誤標「待驗證」，送出時才重驗。
  const [staleKeys, setStaleKeys] = useState<ReadonlySet<string>>(new Set())
  const [blurErrors, setBlurErrors] = useState<Record<string, string>>({})
  const [attemptedSave, setAttemptedSave] = useState(false)
  const [error, setError] = useState('')
  // 欄位錯誤已把焦點交給欄位；只有沒有對應欄位的失敗才由訊息承接焦點。
  const [errorReveal, setErrorReveal] = useState(true)
  const [errorKey, setErrorKey] = useState(0)
  const [busy, setBusy] = useState(false)
  const [focusTick, setFocusTick] = useState(0)
  const focusTarget = useRef<FocusTarget | null>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const rowsRef = useRef(draft.rows)
  // 「有內容才算 dirty」：只多一列空白、或標題只有空白，不該擋離頁。
  const dirty =
    draft.title.trim() !== '' || filledPointRows(draft.rows).length > 0
  const leaveGuard = useUnsavedNavigationGuard(dirty)
  const itemCount = filledPointRows(draft.rows).length
  const persistence = useCreateDraft({
    projectId,
    userId,
    draft,
    enabled: draftStatus === 'ready',
    dirty,
    initialSavedAt: draftStartup.savedAt,
  })

  useLayoutEffect(() => {
    rowsRef.current = draft.rows
  })

  useEffect(() => {
    if (draftStartup.removeInvalid) {
      removeProjectItemDraft(projectId, userId)
    }
  }, [draftStartup.removeInvalid, projectId, userId])

  // 焦點請求一次性：套用後即清除，之後在別處輸入不會被拉回。
  const requestFocus = useCallback((target: FocusTarget) => {
    focusTarget.current = target
    setFocusTick((tick) => tick + 1)
  }, [])

  useEffect(() => {
    const target = focusTarget.current
    if (!target) return
    focusTarget.current = null
    if (target.title) {
      titleRef.current?.focus()
    } else if (target.rowId && target.field) {
      const { rowId, field } = target
      document
        .querySelector<HTMLElement>(
          `[data-point-row="${rowId}"][data-point-field="${field}"]`,
        )
        ?.focus()
    }
  }, [focusTick])

  const allErrors = useMemo(
    () => ({
      ...Object.fromEntries(
        Object.entries(serverErrors).map(([key, message]) => [
          key,
          staleKeys.has(key) && !message.includes('待驗證')
            ? `${message}（待驗證）`
            : message,
        ]),
      ),
      ...blurErrors,
      ...(attemptedSave ? validatePointRows(draft.rows) : {}),
    }),
    [serverErrors, staleKeys, blurErrors, attemptedSave, draft.rows],
  )

  function chooseContinue() {
    if (!restoreDraft) return
    const lastRow = restoreDraft.rows.at(-1)
    const restored =
      lastRow &&
      filledPointRows([lastRow]).length > 0 &&
      filledPointRows(restoreDraft.rows).length < MAX_INSPECTION_POINTS
        ? [...restoreDraft.rows, createBlankPointRow()]
        : restoreDraft.rows
    setDraft({ ...restoreDraft, rows: restored })
    setRestoreDraft(null)
    setDraftStatus('ready')
    requestFocus({ title: true })
  }

  function chooseDiscard() {
    persistence.discard()
    setRestoreDraft(null)
    setDraftStatus('ready')
    requestFocus({ title: true })
  }

  const updateRows = useCallback((rows: PointRow[]) => {
    const previous = rowsRef.current
    setDraft((current) => ({ ...current, rows }))
    setBlurErrors((current) => clearEditedErrors(current, previous, rows))
    // 移除的列一併清掉伺服器錯誤；被改動的欄位標待驗證。
    const live = new Set(rows.map((row) => row.id))
    setServerErrors((current) => {
      const kept = Object.entries(current).filter(([key]) =>
        live.has(key.slice(0, key.indexOf(':'))),
      )
      return kept.length === Object.keys(current).length
        ? current
        : Object.fromEntries(kept)
    })
    const edited = editedKeys(previous, rows)
    if (edited.length) {
      setStaleKeys((current) => new Set([...current, ...edited]))
    }
    // 補空白尾列只是檢視同步；只有資料編輯才清除頁面送出錯誤。
    if (
      edited.length ||
      filledPointRows(previous).some((row) => !live.has(row.id)) ||
      rows.some(
        (row) =>
          !previous.some((old) => old.id === row.id) &&
          filledPointRows([row]).length > 0,
      )
    ) {
      setError('')
    }
  }, [])

  const validateRow = useCallback((row: PointRow) => {
    const ownKeys = (key: string) => key.startsWith(`${row.id}:`)
    // IP-R35：空白卡片不算項次；離開空卡不應產生全表的零項次錯誤。
    const emptyRow = filledPointRows([row]).length === 0
    const rowErrors = emptyRow ? {} : validatePointRows([row])
    setBlurErrors((current) => ({
      ...Object.fromEntries(
        Object.entries(current).filter(([key]) => !ownKeys(key)),
      ),
      ...rowErrors,
    }))
  }, [])

  const focusGridError = useCallback(
    (rowId: string, field: PointCell) => requestFocus({ rowId, field }),
    [requestFocus],
  )

  function validateAll(): boolean {
    const nextErrors = validatePointRows(draft.rows)
    const titleOk = Boolean(draft.title.trim())
    setTitleError(titleOk ? '' : '請填寫查核項目名稱')
    setBlurErrors({})
    const first = Object.keys(nextErrors)[0]
    // 名稱錯誤優先：名稱空白時焦點一律留給名稱欄，不被列錯誤覆蓋。
    if (!titleOk) {
      requestFocus({ title: true })
    } else if (first === 'item:rows') {
      const row =
        draft.rows.find(
          (candidate) => filledPointRows([candidate]).length === 0,
        ) ?? draft.rows[0]
      if (row) requestFocus({ rowId: row.id, field: 'title' })
    } else if (first) {
      const [rowId, field] = first.split(':') as [string, PointCell]
      requestFocus({ rowId, field })
    }
    return titleOk && Object.keys(nextErrors).length === 0
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setAttemptedSave(true)
    setServerErrors({})
    setStaleKeys(new Set())
    if (!validateAll() || !guard.enter()) return
    setBusy(true)
    setError('')
    const points = filledPointRows(draft.rows).map((row, index) =>
      rowToPoint(row, index + 1),
    )
    try {
      const created = await api.create(projectId, {
        title: draft.title,
        instruction: '',
        inspection_points: points,
      })
      persistence.discard()
      const notice: CreatedItemNotice = { createdItemTitle: created.title }
      leaveGuard.allowNavigation(() =>
        navigate(`/projects/${projectId}/inspection-items/${created.id}`, {
          state: notice,
        }),
      )
    } catch (caught) {
      if (caught instanceof ManagementApiError && caught.status === 409) {
        setTitleError(
          NAME_CONFLICT_MESSAGES[caught.code ?? ''] ??
            '查核項目名稱發生衝突，請確認名稱後再試。',
        )
        requestFocus({ title: true })
      } else if (
        caught instanceof ManagementApiError &&
        caught.status === 422 &&
        caught.fields?.length
      ) {
        const mapped = pointErrorsToCells(caught.fields, draft.rows)
        const titleField = caught.fields.find(
          (field) => field.path === '/title',
        )
        if (titleField) {
          setTitleError('請檢查查核項目名稱')
          requestFocus({ title: true })
        }
        setServerErrors(mapped)
        const first = Object.keys(mapped)[0]
        if (first && !titleField) {
          const [rowId, field] = first.split(':') as [string, PointCell]
          requestFocus({ rowId, field })
        }
        setErrorReveal(false)
        setErrorKey((key) => key + 1)
        setError('請檢查欄位內容，修正後再新增。')
      } else {
        setErrorReveal(true)
        setErrorKey((key) => key + 1)
        setError(createErrorMessage(caught))
      }
    } finally {
      guard.leave()
      setBusy(false)
    }
  }

  if (!viewerPermissions.includes(EDIT_PERMISSION)) {
    return <AccessDeniedPage headingLevel={2} />
  }

  const choosing = draftStatus === 'choose'
  // UDS-R27：停用的按鈕要在旁邊說明原因，並以 aria-describedby 關聯。
  const saveDisabledReason = persistence.suspended ? persistence.notice : ''
  const statusText =
    persistence.savedAt && dirty && !persistence.suspended
      ? `草稿已暫存 ${timeFormat.format(persistence.savedAt)}`
      : persistence.notice || '草稿只保存在本機，不會新增項目。'

  return (
    <section className="project-item-create" aria-label="新增專案查核項目">
      <div className="project-item-create__body">
        <h1>新增專案查核項目</h1>
        <p className="tpl-hint muted-text">
          在本專案整理多個查核項次；完成後一次新增。範本庫仍可用於其他專案。
        </p>
        <form noValidate onSubmit={submit}>
          <fieldset disabled={busy} className="project-item-create__fieldset">
            <div className="project-item-create__title">
              <label htmlFor="project-item-title">
                查核項目名稱 <RequiredMark />
              </label>
              <input
                ref={titleRef}
                id="project-item-title"
                aria-label="查核項目名稱"
                aria-describedby={titleError ? TITLE_ERROR_ID : undefined}
                aria-invalid={Boolean(titleError)}
                aria-required="true"
                maxLength={256}
                value={draft.title}
                onChange={(event) => {
                  setDraft((current) => ({
                    ...current,
                    title: event.target.value,
                  }))
                  setTitleError('')
                  setError('')
                }}
              />
              <FieldError id={TITLE_ERROR_ID}>{titleError}</FieldError>
            </div>
            <div className="project-item-create__notice" role="note">
              尚未新增，資料只存在這台裝置；沒按「新增查核項目」就不會存進系統。離開頁面時仍會提醒。
            </div>
            <PointGrid
              rows={draft.rows}
              errors={allErrors}
              onRowsChange={updateRows}
              onBlurValidate={validateRow}
              onFocusError={focusGridError}
            />
            {error && (
              <Notice
                autoReveal={errorReveal}
                requestKey={errorKey}
                variant="error"
              >
                {error}
              </Notice>
            )}
            <div className="project-item-create__footer">
              <p
                aria-live="polite"
                className="project-item-create__draft-status"
                id="project-item-draft-status"
              >
                {statusText}
              </p>
              <div>
                <Link
                  className="btn"
                  to={`/projects/${projectId}/inspection-items`}
                >
                  返回專案查核項目
                </Link>
                <button
                  type="button"
                  aria-describedby={
                    saveDisabledReason
                      ? 'project-item-draft-status'
                      : undefined
                  }
                  onClick={persistence.saveNow}
                  disabled={choosing || persistence.suspended}
                >
                  暫時保存
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  aria-busy={busy}
                  disabled={busy || choosing}
                >
                  {busy
                    ? '正在儲存查核項目…'
                    : `新增查核項目（${itemCount} 個項次）`}
                </button>
              </div>
            </div>
          </fieldset>
        </form>
      </div>
      <UnsavedLeaveBox guard={leaveGuard} />
      {choosing && (
        <RestoreDraftDialog
          onContinue={chooseContinue}
          onDiscard={chooseDiscard}
        />
      )}
    </section>
  )
}
