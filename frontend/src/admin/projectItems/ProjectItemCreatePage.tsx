import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { Link, useNavigate, useParams } from 'react-router'

import AccessDeniedPage from '../../components/layout/AccessDeniedPage'
import { useCurrentUser } from '../../auth/useCurrentUser'
import { httpErrorMessage, isForbidden } from '../../http'
import { fieldErrorMessage } from '../../ui/fieldErrors'
import {
  UnsavedLeaveBox,
  useUnsavedNavigationGuard,
} from '../../ui/navigation'
import { useSubmitGuard } from '../../ui/submitGuard'
import {
  readProjectItemDraft,
  removeProjectItemDraft,
  writeProjectItemDraft,
} from '../../shared/projectItemDraftStorage'
import { ManagementApiError } from '../api'
import {
  filledPointRows,
  rowToPoint,
  validatePointRows,
  type PointCell,
  type PointRow,
} from '../templates/batchRows'
import { createBlankPointRow } from '../templates/pointRowIdentity'
import { PointGrid } from '../templates/PointGrid'
import type { CreatedItemNotice } from './createdItemNotice'
import type { ProjectItemCreateApi } from './api'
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
  const [savedAt, setSavedAt] = useState<number | null>(draftStartup.savedAt)
  const [draftSaveError, setDraftSaveError] = useState('')
  const [titleError, setTitleError] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [attemptedSave, setAttemptedSave] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [focusRequest, setFocusRequest] = useState<{
    rowId?: string
    field?: PointCell
    title?: boolean
    addRow?: boolean
  } | null>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [baseline] = useState(() => JSON.stringify(draft))
  const dirty = JSON.stringify(draft) !== baseline
  const leaveGuard = useUnsavedNavigationGuard(dirty)
  const itemCount = filledPointRows(draft.rows).length

  useEffect(() => {
    if (draftStartup.removeInvalid) {
      removeProjectItemDraft(projectId, userId)
    }
  }, [draftStartup.removeInvalid, projectId, userId])

  useEffect(() => {
    if (draftStatus !== 'ready' || !dirty) return
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      if (writeProjectItemDraft(projectId, userId, draft)) {
        setSavedAt(Date.now())
        setDraftSaveError('')
      } else {
        setSavedAt(null)
        setDraftSaveError('本機暫存失敗，請保持頁面開啟。')
      }
      saveTimer.current = null
    }, 450)
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
  }, [draft, draftStatus, dirty, projectId, userId])

  useEffect(
    () => () => {
      if (saveTimer.current) clearTimeout(saveTimer.current)
    },
    [],
  )

  useEffect(() => {
    if (!focusRequest) return
    if (focusRequest.title) {
      titleRef.current?.focus()
      return
    }
    if (focusRequest.addRow) {
      document.querySelector<HTMLElement>('[data-point-add-row]')?.focus()
      return
    }
    if (focusRequest.rowId && focusRequest.field) {
      document
        .querySelector<HTMLElement>(
          `[data-point-row="${focusRequest.rowId}"][data-point-field="${focusRequest.field}"]`,
        )
        ?.focus()
    }
  }, [draft.rows, focusRequest])

  const localErrors = attemptedSave ? validatePointRows(draft.rows) : {}
  const allErrors = { ...errors, ...localErrors }

  function chooseContinue() {
    if (!restoreDraft) return
    const lastRow = restoreDraft.rows.at(-1)
    const restored =
      lastRow && filledPointRows([lastRow]).length > 0
        ? [...restoreDraft.rows, createBlankPointRow()]
        : restoreDraft.rows
    setDraft({ ...restoreDraft, rows: restored })
    setRestoreDraft(null)
    setDraftStatus('ready')
  }

  function chooseDiscard() {
    removeProjectItemDraft(projectId, userId)
    setRestoreDraft(null)
    setSavedAt(null)
    setDraftStatus('ready')
  }

  const updateRows = useCallback((rows: PointRow[]) => {
    setDraft((current) => ({ ...current, rows }))
    setErrors({})
    setError('')
  }, [])

  const validateRow = useCallback(
    (row: PointRow) => {
      if (
        draft.rows.at(-1)?.id === row.id &&
        filledPointRows([row]).length === 0
      ) {
        setErrors((current) =>
          Object.fromEntries(
            Object.entries(current).filter(
              ([key]) => !key.startsWith(`${row.id}:`),
            ),
          ),
        )
        return
      }
      const rowErrors = validatePointRows([row])
      setErrors((current) => ({
        ...Object.fromEntries(
          Object.entries(current).filter(
            ([key]) => !key.startsWith(`${row.id}:`),
          ),
        ),
        ...rowErrors,
      }))
    },
    [draft.rows],
  )

  const focusGridError = useCallback((rowId: string, field: PointCell) => {
    setFocusRequest({ rowId, field })
  }, [])

  function validateAll(): boolean {
    const nextErrors = validatePointRows(draft.rows)
    if (!draft.title.trim()) {
      setTitleError('請填寫查核項目名稱')
      setFocusRequest({ title: true })
    } else {
      setTitleError('')
    }
    setErrors(nextErrors)
    const first = Object.keys(nextErrors)[0]
    if (first === 'item:rows') {
      const stripMode =
        document
          .querySelector('.point-grid')
          ?.getAttribute('data-point-mode') === 'strip'
      if (stripMode) {
        setFocusRequest({ addRow: true })
      } else {
        const row =
          draft.rows.find(
            (candidate) => filledPointRows([candidate]).length === 0,
          ) ?? draft.rows[0]
        if (row) setFocusRequest({ rowId: row.id, field: 'title' })
      }
    } else if (first && draft.title.trim()) {
      const [rowId, field] = first.split(':') as [string, PointCell]
      setFocusRequest({ rowId, field })
    }
    return Boolean(draft.title.trim()) && Object.keys(nextErrors).length === 0
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setAttemptedSave(true)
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
      if (saveTimer.current) clearTimeout(saveTimer.current)
      saveTimer.current = null
      removeProjectItemDraft(projectId, userId)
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
        setFocusRequest({ title: true })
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
          setFocusRequest({ title: true })
        }
        setErrors(mapped)
        const first = Object.keys(mapped)[0]
        if (first && !titleField) {
          const [rowId, field] = first.split(':') as [string, PointCell]
          setFocusRequest({ rowId, field })
        }
        setError('請檢查欄位內容，修正後再建立。')
      } else {
        setError(createErrorMessage(caught))
      }
    } finally {
      guard.leave()
      setBusy(false)
    }
  }

  function manualSave() {
    if (draftStatus !== 'ready') return
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = null
    if (writeProjectItemDraft(projectId, userId, draft)) {
      setSavedAt(Date.now())
      setDraftSaveError('')
    } else {
      setSavedAt(null)
      setDraftSaveError('本機暫存失敗，請保持頁面開啟。')
    }
  }

  if (!viewerPermissions.includes(EDIT_PERMISSION)) {
    return <AccessDeniedPage headingLevel={2} />
  }

  return (
    <section className="project-item-create" aria-label="新增專案查核項目">
      <h1>新增專案查核項目</h1>
      <p className="tpl-hint muted-text">
        在本專案整理多個查核項次；完成後一次建立。範本庫仍可用於其他專案。
      </p>
      <form onSubmit={submit}>
        <fieldset disabled={busy} className="project-item-create__fieldset">
          <div className="project-item-create__title">
            <label htmlFor="project-item-title">查核項目名稱 *</label>
            <input
              ref={titleRef}
              id="project-item-title"
              aria-label="查核項目名稱"
              aria-invalid={Boolean(titleError)}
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
            {titleError && <small role="alert">{titleError}</small>}
          </div>
          <div className="project-item-create__notice" role="note">
            尚未建立，資料只存在這台裝置；沒按「建立」就不會存進系統。離開頁面時仍會提醒。
          </div>
          <PointGrid
            rows={draft.rows}
            errors={allErrors}
            onRowsChange={updateRows}
            onBlurValidate={validateRow}
            onFocusError={focusGridError}
          />
          {error && (
            <p role="alert" className="project-item-create__error">
              {error}
            </p>
          )}
          <div className="project-item-create__footer">
            <div aria-live="polite">
              {savedAt
                ? `草稿已暫存 ${new Intl.DateTimeFormat('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false }).format(savedAt)}`
                : draftSaveError || '草稿只保存在本機，不會建立項目。'}
            </div>
            <div>
              <button
                type="button"
                onClick={manualSave}
                disabled={draftStatus !== 'ready'}
              >
                暫時保存
              </button>
              <button type="submit" disabled={busy || draftStatus !== 'ready'}>
                {busy
                  ? '正在儲存查核項目…'
                  : `建立查核項目（${itemCount} 個項次）`}
              </button>
              <Link to={`/projects/${projectId}/inspection-items`}>
                返回專案查核項目
              </Link>
            </div>
          </div>
        </fieldset>
      </form>
      <UnsavedLeaveBox guard={leaveGuard} />
      {draftStatus === 'choose' && (
        <div
          className="project-item-create__modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="restore-draft-title"
        >
          <section>
            <h2 id="restore-draft-title">找到暫存的草稿</h2>
            <p>草稿只保存在這台裝置。要繼續編輯，或捨棄這份草稿？</p>
            <button type="button" onClick={chooseDiscard}>
              捨棄
            </button>
            <button type="button" onClick={chooseContinue}>
              繼續編輯
            </button>
          </section>
        </div>
      )}
    </section>
  )
}
