import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { Link, useNavigate, useParams } from 'react-router'

import { BottomBar, Button, Card, Field, Input } from '../../../components'
import AccessDeniedPage from '../../../components/layout/AccessDeniedPage'
import RouteNotFound from '../../../RouteNotFound'
import { httpErrorMessage } from '../../../http'
import {
  checklistsApi,
  systemsApi,
  SheetsApiError,
  type ChecklistCreate,
  type ChecklistOut,
  type ChecklistPreview,
  type InspectionType,
  type SystemOption,
} from '../../../sheets'
import { Notice } from '../../../ui/Notice'
import {
  UnsavedLeaveBox,
  useUnsavedNavigationGuard,
} from '../../../ui/navigation'
import { useSubmitGuard } from '../../../ui/submitGuard'
import * as projectShell from '../../projectHome/ProjectSectionShell'
import { filledPointRows, type PointRow } from '../../templates/batchRows'
import { createBlankPointRow } from '../../templates/pointRowIdentity'
import { ApplyChangesDialog } from './ApplyChangesDialog'
import {
  PREVIEW_STALE_CODE,
  previewTokenOf,
  withPreviewToken,
} from './previewToken'
import { EditorPointRow } from './EditorPointRow'
import { ChecklistLifecycle } from './ChecklistLifecycle'
import {
  blankRows,
  fromPoint,
  reconcileRows,
  toPoints,
  validateRows,
  type EditorRow,
} from './model'
import { PointGrid } from './shared/PointGrid'
import './ChecklistEditor.css'

const COMMON_INTAKE = [
  '與核可送審資料相符',
  '數量與送貨單相符',
  '外觀無變形、損傷、鏽蝕、受潮',
  '證明文件齊全且批號相符',
  '存放墊高防雨、已驗未驗分開',
]

function errorMessage(error: unknown): string {
  return httpErrorMessage(error, {
    codes: {
      'project_inspection_item.duplicate_name': '已有同名檢查表，請換個名稱。',
      'project_inspection_item.time_role_duplicate':
        '整張檢查表只能各有一個開始與結束欄。',
    },
  })
}

/** T22：專案檢查表新增與修改，共用資料層與可預覽的貼上編輯器。 */
/** 別人先改了，或有單剛被填：影響範圍已重算，請使用者再看一次。 */
const STALE_MESSAGE =
  '這張檢查表或使用它的查驗單剛剛有變動，影響範圍已重新計算。請再看一次再儲存。'

export default function ChecklistEditorPage({
  viewerPermissions,
}: {
  viewerPermissions: string[]
}) {
  const lifecycle = projectShell.useProjectLifecycleState()
  const allowed = viewerPermissions.includes('project_inspection_item.edit')
  if (!allowed) return <AccessDeniedPage />
  if (lifecycle !== 'ACTIVE')
    return (
      <Notice variant="info">
        專案目前唯讀，恢復進行中後才能修改檢查表。
      </Notice>
    )
  return <ChecklistEditorForm />
}

function ChecklistEditorForm() {
  const { projectId = '', checklistId } = useParams()
  const navigate = useNavigate()
  const back = `/projects/${projectId}/checklists`
  const [record, setRecord] = useState<ChecklistOut | null>(null)
  const [title, setTitle] = useState('')
  const [inspectionType, setType] = useState<InspectionType | ''>('INTAKE')
  const [system, setSystem] = useState('')
  const [systems, setSystems] = useState<SystemOption[]>([])
  const [instruction, setInstruction] = useState('')
  const [rows, setRows] = useState<EditorRow[]>(blankRows)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [missing, setMissing] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<ChecklistPreview | null>(null)
  const [previewVersion, setPreviewVersion] = useState(0)
  const [pendingBody, setPendingBody] = useState<ChecklistCreate | null>(null)
  // 預覽附的 token：儲存時帶回去，證明「這一份影響是你看過的」。
  const [pendingToken, setPendingToken] = useState<string | undefined>()
  const [inactive, setInactive] = useState(false)
  const moveFocus = useRef<{ id: string; direction: number } | null>(null)
  const [initial, setInitial] = useState('')
  const guard = useSubmitGuard()
  const snapshot = JSON.stringify([
    title,
    inspectionType,
    system,
    instruction,
    toPoints(rows),
  ])
  const navigation = useUnsavedNavigationGuard(
    !loading && Boolean(initial) && snapshot !== initial,
  )

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      setLoadError('')
      setMissing(false)
      try {
        const options = await systemsApi.list(projectId)
        let found: ChecklistOut | undefined
        if (checklistId) {
          let cursor: string | null = null
          do {
            const page = await checklistsApi.list(projectId, {
              include: 'points',
              limit: 100,
              cursor,
            })
            found = page.items.find((item) => item.id === checklistId)
            cursor = page.next_cursor
          } while (!found && cursor)
        }
        if (!active) return
        if (checklistId && !found) {
          setMissing(true)
          return
        }
        const next = found?.inspection_points?.map(fromPoint) ?? blankRows()
        const type = found ? (found.inspection_type ?? '') : 'INTAKE'
        const name = found?.default_system?.name ?? ''
        setRecord(found ?? null)
        setTitle(found?.title ?? '')
        setType(type)
        setSystem(name)
        setInstruction(found?.instruction ?? '')
        setRows(next)
        setSystems(options.items)
        setInitial(
          JSON.stringify([
            found?.title ?? '',
            type,
            name,
            found?.instruction ?? '',
            toPoints(next),
          ]),
        )
      } catch (cause) {
        if (active) setLoadError(errorMessage(cause))
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [projectId, checklistId, attempt])

  useEffect(() => {
    const key = Object.keys(errors)[0]
    if (!key) return
    if (key === 'points') {
      document.getElementById('checklist-points')?.focus()
      return
    }
    if (key === 'title') {
      document.getElementById('checklist-name')?.focus()
      return
    }
    const [rowId, field] = key.split(':')
    if (field?.startsWith('field-')) {
      const index = field.slice('field-'.length)
      const name = errors[key].includes('單位') ? 'unit' : 'name'
      document.getElementById(`measurement-${rowId}-${index}-${name}`)?.focus()
    } else document.getElementById(`point-${rowId}-${field}`)?.focus()
  }, [errors])

  useLayoutEffect(() => {
    const pending = moveFocus.current
    if (!pending) return
    moveFocus.current = null
    const name = pending.direction < 0 ? 'up' : 'down'
    const target = document.getElementById(`move-${pending.id}-${name}`)
    const alternate = document.getElementById(
      `move-${pending.id}-${name === 'up' ? 'down' : 'up'}`,
    )
    if (target instanceof HTMLButtonElement && !target.disabled) target.focus()
    else alternate?.focus()
  }, [rows])

  function showError(cause: unknown) {
    if (cause instanceof SheetsApiError) {
      const code = cause.code?.split('.').at(-1)
      const inline: Record<string, [string, string]> = {
        inactive_name: ['title', '同名檢查表已停用，可到檢查表清單恢復。'],
        duplicate_name: ['title', '已有同名檢查表，請換個名稱。'],
        inactive: ['title', '檢查表已停用，請先恢復再修改。'],
        structure_locked: [
          'points',
          '實測欄或項目結構有變，請一起更新並重新查核。',
        ],
        points_required: ['points', '請至少填寫一個檢查項目。'],
      }
      if (code && inline[code]) {
        const [field, message] = inline[code]
        setErrors({ [field]: message })
        setPreview(null)
        if (code === 'inactive') {
          setInactive(true)
          setPreview(null)
          setRecord((current) =>
            current ? { ...current, is_active: false } : null,
          )
        }
        return
      }
    }
    setError(`尚未儲存：${errorMessage(cause)}。你填的內容還在。`)
  }

  function changeRows(next: PointRow[]) {
    setRows(
      reconcileRows(
        next.map((row) =>
          row.title.trim() && !row.judgment
            ? { ...row, judgment: 'none' }
            : row,
        ),
      ),
    )
    setErrors({})
  }
  function changeRow(row: EditorRow) {
    changeRows(rows.map((item) => (item.id === row.id ? row : item)))
  }
  function moveRow(id: string, direction: number) {
    const next = [...rows]
    const from = next.findIndex((row) => row.id === id)
    const to = from + direction
    if (to < 0 || to >= next.length) return
    ;[next[from], next[to]] = [next[to], next[from]]
    moveFocus.current = { id, direction }
    changeRows(next)
  }

  async function persist(
    body: ChecklistCreate,
    apply?: boolean,
    reinspect?: boolean,
    token?: string,
  ) {
    try {
      if (checklistId)
        await checklistsApi.update(
          projectId,
          checklistId,
          withPreviewToken(
            {
              ...body,
              ...(apply !== undefined ? { apply_to_open_sheets: apply } : {}),
              ...(apply && reinspect !== undefined ? { reinspect } : {}),
            },
            token,
          ),
        )
      else await checklistsApi.create(projectId, body)
      navigation.allowNavigation(() =>
        navigate(back, {
          state: { checklistSaved: true },
        }),
      )
    } catch (cause) {
      // 預覽與儲存之間可能有新單開出，重新取影響範圍而不猜使用者選擇。
      if (
        checklistId &&
        cause instanceof SheetsApiError &&
        [
          'project_inspection_item.apply_choice_required',
          'project_inspection_item.reinspection_choice_required',
        ].includes(cause.code ?? '')
      ) {
        setPreviewVersion((value) => value + 1)
        const impact = await checklistsApi.previewChange(
          projectId,
          checklistId,
          body,
        )
        setPreview(impact)
        setPendingBody(body)
        setPendingToken(previewTokenOf(impact))
        setError('查驗單使用狀況已更新，請重新選擇套用範圍。')
      } else if (
        checklistId &&
        cause instanceof SheetsApiError &&
        cause.code === PREVIEW_STALE_CODE
      ) {
        // 你看過的影響已經過期（別人先存了、或有單剛被填）：什麼都沒改，
        // 重取影響讓使用者重看一次，不拿舊的選擇直接套用。
        setPreviewVersion((value) => value + 1)
        const impact = await checklistsApi.previewChange(
          projectId,
          checklistId,
          body,
        )
        setPendingBody(body)
        setPendingToken(previewTokenOf(impact))
        setError(STALE_MESSAGE)
        if (impact.open_sheets.length) setPreview(impact)
        else setPreview(null)
      } else showError(cause)
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (
      busy ||
      preview ||
      inactive ||
      record?.is_active === false ||
      !guard.enter()
    )
      return
    try {
      setError('')
      const nextErrors = validateRows(rows)
      if (!title.trim() || title.trim().length > 256)
        nextErrors.title = '檢查表名稱須為 1～256 字'
      setErrors(nextErrors)
      if (Object.keys(nextErrors).length) {
        if (nextErrors.title)
          document.getElementById('checklist-name')?.focus()
        return
      }
      setBusy(true)
      const selected = systems.find((item) => item.name === system)
      const body: ChecklistCreate = {
        title: title.trim(),
        instruction,
        inspection_type: inspectionType || null,
        default_system: system
          ? {
              name: system,
              code: selected
                ? selected.code
                : system === record?.default_system?.name
                  ? record.default_system.code
                  : null,
            }
          : null,
        inspection_points: toPoints(rows),
      }
      if (checklistId) {
        const impact = await checklistsApi.previewChange(
          projectId,
          checklistId,
          body,
        )
        const token = previewTokenOf(impact)
        if (impact.open_sheets.length) {
          setPendingBody(body)
          setPendingToken(token)
          setPreview(impact)
          return
        }
        await persist(body, undefined, undefined, token)
        return
      }
      await persist(body)
    } catch (cause) {
      showError(cause)
    } finally {
      setBusy(false)
      guard.leave()
    }
  }

  if (loading) return <p role="status">正在讀取檢查表…</p>
  if (missing)
    return (
      <RouteNotFound
        title="找不到這張檢查表"
        message="網址可能輸入錯誤，或這張檢查表已不存在。"
      />
    )
  if (loadError)
    return (
      <Notice variant="error">
        {loadError}
        <Button onClick={() => setAttempt((value) => value + 1)}>
          重新讀取
        </Button>
      </Notice>
    )
  const count = filledPointRows(rows).length
  return (
    <div className="checklist-editor">
      <Link to={back}>← 回檢查表</Link>
      <h2>{checklistId ? `修改：${record?.title}` : '新增檢查表'}</h2>
      {record && (
        <p className="checklist-source">
          <span>{record.source ? '來自範本庫' : '本專案自建'}</span>
          用過 {record.used_sheet_count ?? 0} 次
        </p>
      )}
      <p className="muted-text">
        {count} 個檢查項目
        {record && `，${record.used_sheet_count ?? 0} 張查驗單使用`}
        ；改完按「儲存檢查表」。
      </p>
      {record && !!record.used_sheet_count && (
        <Notice variant="info">
          已有 {record.used_sheet_count} 張查驗單用到這張表。
          儲存時，如果還有沒完成的單，會問你要不要一起更新；
          已完成的單永遠留著開單當時的項目。
        </Notice>
      )}
      {(inactive || record?.is_active === false) && (
        <Notice variant="info">檢查表已停用，請先恢復再修改。</Notice>
      )}
      <form onSubmit={(event) => void save(event)} noValidate>
        <fieldset
          disabled={
            busy || preview !== null || inactive || record?.is_active === false
          }
          className="checklist-form-fields"
        >
          <Card>
            <Field
              id="checklist-name"
              label="檢查表名稱"
              required
              error={errors.title}
              hint="照紙本表單的抬頭寫；通用的表不要寫進某一種材料的名字"
            >
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </Field>
            <div className="checklist-default-section">
              <p className="checklist-hint">
                預設值只在開單時帶入，開單時可以改。
              </p>
              <div className="checklist-defaults">
                <label htmlFor="checklist-type">
                  預設類型（選填）
                  <select
                    id="checklist-type"
                    value={inspectionType}
                    onChange={(e) =>
                      setType(e.target.value as InspectionType | '')
                    }
                  >
                    <option value="">尚未設定</option>
                    <option value="INTAKE">進料</option>
                    <option value="BUILD">施工</option>
                    <option value="TEST">測試</option>
                  </select>
                </label>
                <label htmlFor="checklist-system">
                  預設系統（選填）
                  <select
                    id="checklist-system"
                    value={system}
                    onChange={(e) => setSystem(e.target.value)}
                  >
                    <option value="">不限系統（通用）</option>
                    {system &&
                      !systems.some((item) => item.name === system) && (
                        <option value={system}>{system}</option>
                      )}
                    {systems.map((item) => (
                      <option key={item.name} value={item.name}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          </Card>
          <div
            id="checklist-points"
            tabIndex={-1}
            aria-describedby={
              errors.points ? 'checklist-points-error' : undefined
            }
          >
            {errors.points && (
              <p id="checklist-points-error" role="alert">
                {errors.points}
              </p>
            )}
            <PointGrid
              sheetFormat
              rows={rows}
              errors={Object.fromEntries(
                Object.entries(errors).filter(
                  ([key]) => key !== 'title' && !key.includes(':field-'),
                ),
              )}
              onRowsChange={changeRows}
              onBlurValidate={() => {}}
              onFocusError={(id, field) =>
                document.getElementById(`point-${id}-${field}`)?.focus()
              }
              renderRow={(props) => (
                <EditorPointRow
                  {...props}
                  errors={errors}
                  onChange={changeRow}
                  onMove={(direction) => moveRow(props.row.id, direction)}
                  canMoveDown={props.index < count - 1}
                />
              )}
              extraActions={
                inspectionType === 'INTAKE' && (
                  <Button
                    type="button"
                    disabled={
                      count +
                        COMMON_INTAKE.filter(
                          (name) => !rows.some((row) => row.title === name),
                        ).length >
                      200
                    }
                    onClick={() =>
                      changeRows([
                        ...filledPointRows(rows),
                        ...COMMON_INTAKE.filter(
                          (name) => !rows.some((row) => row.title === name),
                        ).map((name) => ({
                          ...createBlankPointRow(),
                          title: name,
                          judgment: 'none' as const,
                        })),
                      ])
                    }
                  >
                    ＋ 帶入常用項目
                  </Button>
                )
              }
            />
          </div>
          <Card>
            <details className="checklist-description">
              <summary>說明（選填）</summary>
              <label
                htmlFor="checklist-instruction"
                className="visually-hidden"
              >
                檢查表說明
              </label>
              <textarea
                id="checklist-instruction"
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
              />
            </details>
          </Card>
        </fieldset>
        {Object.keys(errors).length > 0 && (
          <Notice variant="error">
            請修正標出的欄位後再儲存。
            <ul>
              {[...new Set(Object.values(errors))].map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          </Notice>
        )}
        {error && !preview && <Notice variant="error">{error}</Notice>}
        <BottomBar note={`共 ${count} 個檢查項目`}>
          <Button type="button" disabled={busy} onClick={() => navigate(back)}>
            取消
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={busy}
            disabled={
              preview !== null || inactive || record?.is_active === false
            }
          >
            儲存檢查表
          </Button>
        </BottomBar>
      </form>
      {preview && (
        <ApplyChangesDialog
          key={previewVersion}
          preview={preview}
          busy={busy}
          error={error}
          onCancel={() => {
            setPreview(null)
            setError('')
          }}
          onConfirm={(apply, reinspect) => {
            if (!pendingBody || !guard.enter()) return
            setBusy(true)
            setError('')
            void persist(pendingBody, apply, reinspect, pendingToken)
              .catch((cause) => setError(errorMessage(cause)))
              .finally(() => {
                setBusy(false)
                guard.leave()
              })
          }}
        />
      )}
      {record && (
        <ChecklistLifecycle
          record={record}
          onDone={() => navigation.allowNavigation(() => navigate(back))}
        />
      )}
      <UnsavedLeaveBox guard={navigation} />
    </div>
  )
}
