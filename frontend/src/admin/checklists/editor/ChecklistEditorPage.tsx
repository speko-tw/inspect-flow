import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { useNavigate, useParams } from 'react-router'

import { BottomBar, Button, Card, Field, Input } from '../../../components'
import AccessDeniedPage from '../../../components/layout/AccessDeniedPage'
import { BackLink } from '../../../layout/BackLink'
import RouteNotFound from '../../../RouteNotFound'
import { httpErrorMessage } from '../../../http'
import {
  checklistsApi,
  systemsApi,
  SheetsApiError,
  SheetsTimeoutError,
  type ChecklistCreate,
  type ChecklistOut,
  type ChecklistPreview,
  type InspectionType,
  type SystemOption,
} from '../../../sheets'
import { useCurrentUser } from '../../../auth/useCurrentUser'
import { readProjectItemDraft } from '../../../shared/projectItemDraftStorage'
import { Notice } from '../../../ui/Notice'
import {
  UnsavedLeaveBox,
  useUnsavedNavigationGuard,
} from '../../../ui/navigation'
import { blockImeEnter, useSubmitGuard } from '../../../ui/submitGuard'
import * as projectShell from '../../projectHome/ProjectSectionShell'
import {
  filledPointRows,
  MAX_INSPECTION_POINTS,
  type PointRow,
} from '../../templates/batchRows'
import { createBlankPointRow } from '../../templates/pointRowIdentity'
import { ApplyChangesDialog } from './ApplyChangesDialog'
import { EditorPointRow } from './EditorPointRow'
import { ChecklistLifecycle } from './ChecklistLifecycle'
import { ChecklistTemplateSection } from './ChecklistTemplateSection'
import { ChecklistConflict } from './ChecklistConflict'
import {
  isChecklistDraft,
  RestoreDraftDialog,
  type ChecklistDraft,
} from './ChecklistDraft'
import { useCreateDraft } from './useCreateDraft'
import { formFromRecord, snapshotOf, type FormState } from './conflict'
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
/** 別人先改過這張檢查表（內容版本不符）。 */
const CHANGED_CODE = 'project_inspection_item.changed'

/** 看過的影響預覽已過期（別人先改、或有單剛被填）。 */
const PREVIEW_STALE_CODE = 'project_inspection_item.preview_stale'

/** 409 preview_stale 的 details 是不是一份完整的影響預覽。 */
function isImpact(value: unknown): value is ChecklistPreview {
  const item = value as Partial<ChecklistPreview> | null
  return (
    !!item &&
    typeof item.preview_token === 'string' &&
    Array.isArray(item.open_sheets)
  )
}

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
  const [pendingToken, setPendingToken] = useState('')
  // 表單開啟時讀到的內容版本：預覽與儲存都要帶，伺服器用它擋掉別人先存的改動。
  const [contentVersion, setContentVersion] = useState('')
  const [inactive, setInactive] = useState(false)
  // 開啟（或上次合併）時的內容：存之前拿它和伺服器現況比，不同就是別人先改過。
  const [baseForm, setBaseForm] = useState<FormState | null>(null)
  const [conflict, setConflict] = useState<{
    mine: FormState
    theirs: FormState
    record: ChecklistOut
    name: string
  } | null>(null)
  // 寫入逾時：不知道有沒有存到，不能說沒存，也不能讓人再送一次。
  const [uncertain, setUncertain] = useState(false)
  const [mergedNote, setMergedNote] = useState('')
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
  const dirty = !loading && Boolean(initial) && snapshot !== initial
  const navigation = useUnsavedNavigationGuard(dirty)
  // 新增時的裝置草稿：離開、當機或重新整理後回來可以接續（IP-R35）。
  const { user } = useCurrentUser()
  const [draftStartup] = useState(() => {
    const stored = checklistId
      ? null
      : readProjectItemDraft<ChecklistDraft>(projectId, user.id)
    return stored && isChecklistDraft(stored.value)
      ? { draft: stored.value, savedAt: stored.savedAt }
      : { draft: null, savedAt: null }
  })
  const [restoreDraft, setRestoreDraft] = useState<ChecklistDraft | null>(
    draftStartup.draft,
  )
  const draftValue = useMemo<ChecklistDraft>(
    () => ({ title, inspectionType, system, instruction, rows }),
    [title, inspectionType, system, instruction, rows],
  )
  const persistence = useCreateDraft({
    projectId,
    userId: user.id,
    draft: draftValue,
    // 還在問「繼續或捨棄」時不能覆寫舊草稿。
    enabled: !checklistId && !loading && restoreDraft === null,
    dirty,
    initialSavedAt: draftStartup.savedAt,
  })
  // 麵包屑最後一層是這張檢查表的名稱（新增時是「新增檢查表」）。
  projectShell.useProjectBreadcrumbLabel(
    checklistId ? (record?.title ?? null) : '新增檢查表',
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
        setBaseForm(found ? formFromRecord(found) : null)
        setContentVersion(found?.content_version ?? '')
        setTitle(found?.title ?? '')
        setType(type)
        setSystem(name)
        setInstruction(found?.instruction ?? '')
        changeRows(next)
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
    const ready = reconcileRows(
      next.map((row) =>
        row.title.trim() && !row.judgment ? { ...row, judgment: 'none' } : row,
      ),
    )
    const tail = ready.at(-1)
    // IP-R35：同次更新備妥尾列，避免子元件稍後用舊列覆蓋首次操作。
    if (
      ready.length < MAX_INSPECTION_POINTS &&
      (!tail || filledPointRows([tail]).length > 0)
    ) {
      ready.push(...blankRows())
    }
    setRows(ready)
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

  function applyDraft(draft: ChecklistDraft) {
    setTitle(draft.title)
    setType(draft.inspectionType)
    setSystem(draft.system)
    setInstruction(draft.instruction)
    changeRows(draft.rows)
  }
  function continueDraft() {
    if (!restoreDraft) return
    applyDraft(restoreDraft)
    setRestoreDraft(null)
  }
  /** 兩個分頁都有草稿：選一份，另一份在選之前都還在。 */
  function resolveDraftConflict(choice: 'theirs' | 'mine') {
    const theirs = persistence.resolve(
      choice,
      choice === 'mine' ? draftValue : undefined,
    )
    if (theirs && isChecklistDraft(theirs)) applyDraft(theirs)
  }
  function discardDraft() {
    persistence.discard()
    setRestoreDraft(null)
  }

  const currentForm = (): FormState => ({
    title,
    inspectionType,
    system,
    instruction,
    rows,
  })

  /** 重讀伺服器上這張檢查表現在的內容。 */
  async function fetchLatest(): Promise<ChecklistOut | undefined> {
    let found: ChecklistOut | undefined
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
    return found
  }

  /** 別人先改過：什麼都不存，並排列出兩份不一樣的地方讓使用者選。 */
  function openConflict(latest: ChecklistOut, name?: string) {
    setPreview(null)
    setUncertain(false)
    setError('')
    setConflict({
      mine: currentForm(),
      theirs: formFromRecord(latest),
      record: latest,
      name: name || '其他人',
    })
  }

  /** 使用者選完：合成的內容放回表單，內容還沒存，也沒有任何一方被蓋掉。 */
  function resolveConflict(merged: FormState) {
    if (!conflict) return
    setTitle(merged.title)
    setType(merged.inspectionType)
    setSystem(merged.system)
    setInstruction(merged.instruction)
    changeRows(merged.rows)
    setRecord(conflict.record)
    setBaseForm(conflict.theirs)
    setContentVersion(conflict.record.content_version)
    // 「沒存的變更」以對方的版本為準：合成後和對方不同的部分才算尚未儲存。
    setInitial(snapshotOf(conflict.theirs))
    setErrors({})
    setConflict(null)
    setPreview(null)
    setMergedNote('已照你的選擇合成，內容還沒存。確認過再按「儲存檢查表」。')
  }

  /** 逾時之後重讀：已經存到就回清單；沒存到就解鎖讓人再存；內容被別人改了就走衝突。 */
  async function recheckAfterTimeout() {
    if (busy || !guard.enter()) return
    setBusy(true)
    setError('')
    try {
      if (!checklistId) {
        const page = await checklistsApi.list(projectId, { limit: 100 })
        const savedItem = page.items.find(
          (item) => item.title === title.trim(),
        )
        if (savedItem) {
          navigation.allowNavigation(() =>
            navigate(back, {
              replace: true,
              state: { checklistSaved: true, savedChecklistId: savedItem.id },
            }),
          )
          return
        }
        setUncertain(false)
        setError('這張檢查表沒有存到，你填的內容還在，可以再存一次。')
        return
      }
      const latest = await fetchLatest()
      if (!latest) {
        setError('讀不到這張檢查表，請稍後再確認一次。')
        return
      }
      const latestSnapshot = snapshotOf(formFromRecord(latest))
      if (latestSnapshot === snapshot) {
        navigation.allowNavigation(() =>
          navigate(back, {
            replace: true,
            state: { checklistSaved: true, savedChecklistId: latest.id },
          }),
        )
      } else if (latest.content_version === contentVersion) {
        setUncertain(false)
        setError('這次沒有存到，你填的內容還在，可以再存一次。')
      } else openConflict(latest)
    } catch {
      setError(
        '還是讀不到目前的內容，不確定有沒有存到。請稍後再按「再確認一次」。',
      )
    } finally {
      setBusy(false)
      guard.leave()
    }
  }

  /** 伺服器回「內容已被別人改過」（409）：開衝突面板，回傳是否已處理。 */
  async function handleChanged(cause: unknown): Promise<boolean> {
    if (
      !checklistId ||
      !(cause instanceof SheetsApiError) ||
      cause.code !== CHANGED_CODE
    )
      return false
    const latest = await fetchLatest()
    if (!latest) return false
    const by = (cause.details as { updated_by?: { name_zh?: string } } | null)
      ?.updated_by
    openConflict(latest, by?.name_zh)
    return true
  }

  /** 取影響預覽（帶開啟時的內容版本，別人先存過會回 409 changed）。 */
  function previewImpact(body: ChecklistCreate): Promise<ChecklistPreview> {
    return checklistsApi.previewChange(projectId, checklistId!, {
      ...body,
      content_version: contentVersion,
    })
  }

  async function persist(
    body: ChecklistCreate,
    apply?: boolean,
    reinspect?: boolean,
    token = '',
  ) {
    try {
      let savedId = checklistId ?? ''
      if (checklistId)
        await checklistsApi.update(projectId, checklistId, {
          ...body,
          content_version: contentVersion,
          preview_token: token,
          ...(apply !== undefined ? { apply_to_open_sheets: apply } : {}),
          ...(apply && reinspect !== undefined ? { reinspect } : {}),
        })
      else {
        const created = await checklistsApi.create(projectId, body)
        savedId = created.id
        // 建立成功才清草稿，而且只清自己那一版；結果不明或失敗時保留。
        persistence.clearMine()
      }
      navigation.allowNavigation(() =>
        navigate(back, {
          replace: true,
          state: { checklistSaved: true, savedChecklistId: savedId },
        }),
      )
    } catch (cause) {
      if (cause instanceof SheetsTimeoutError && cause.uncertain) {
        // 結果不知道：不說沒存，也不讓人直接再送（可能重複寫入）。
        setPreview(null)
        setUncertain(true)
        setError(
          '還不確定有沒有存到。請按「再確認一次」，系統會重新讀取後告訴你。',
        )
        return
      }
      if (await handleChanged(cause)) return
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
        const impact = await previewImpact(body)
        setPreview(impact)
        setPendingBody(body)
        setPendingToken(impact.preview_token)
        setError('查驗單使用狀況已更新，請重新選擇套用範圍。')
      } else if (
        checklistId &&
        cause instanceof SheetsApiError &&
        cause.code === PREVIEW_STALE_CODE
      ) {
        // 你看過的影響已經過期（別人先存了、或有單剛被填）：什麼都沒改，
        // 重取影響讓使用者重看一次，不拿舊的選擇直接套用。
        setPreviewVersion((value) => value + 1)
        // 409 的 details 就是最新的影響預覽；沒帶才重算。
        const impact = isImpact(cause.details)
          ? cause.details
          : await previewImpact(body)
        setPendingBody(body)
        setPendingToken(impact.preview_token)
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
      setMergedNote('')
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
        const impact = await previewImpact(body)
        if (impact.open_sheets.length) {
          setPendingBody(body)
          setPendingToken(impact.preview_token)
          setPreview(impact)
          return
        }
        await persist(body, undefined, undefined, impact.preview_token)
        return
      }
      await persist(body)
    } catch (cause) {
      if (!(await handleChanged(cause))) showError(cause)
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
      <BackLink to={back}>返回檢查表</BackLink>
      <h2>{checklistId ? `修改：${record?.title}` : '新增檢查表'}</h2>
      {restoreDraft && (
        <RestoreDraftDialog
          onContinue={continueDraft}
          onDiscard={discardDraft}
        />
      )}
      {!checklistId && persistence.conflict && (
        <Notice variant="warning" autoReveal={false}>
          另一個分頁有較新的草稿（
          {new Date(persistence.conflict.savedAt).toLocaleTimeString('zh-TW', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          })}
          ）。這一頁先不自動暫存，兩份都還在；請選要用哪一份。{' '}
          <Button onClick={() => resolveDraftConflict('theirs')}>
            用另一個分頁的
          </Button>{' '}
          <Button onClick={() => resolveDraftConflict('mine')}>
            用這一頁的
          </Button>
        </Notice>
      )}
      {!checklistId &&
        (persistence.notice || (persistence.savedAt && dirty)) && (
          <p className="muted-text">
            {persistence.notice ||
              `草稿已暫存 ${new Date(persistence.savedAt!).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })}`}
          </p>
        )}
      {record && (
        <p className="checklist-source">
          <span>{record.source ? '來自範本庫' : '本專案自建'}</span>
          用過 {record.used_sheet_count ?? 0} 次
          {record.source && (
            // 來源範本名稱與分類，沿用舊清單的「來源：名稱（分類 / 系統）」。
            <>
              ｜來源：{record.source.template_name}（
              {record.source.category_name && record.source.system_name
                ? `${record.source.category_name} / ${record.source.system_name}`
                : '未記錄'}
              ）
            </>
          )}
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
      {conflict && baseForm && (
        <ChecklistConflict
          base={baseForm}
          mine={conflict.mine}
          theirs={conflict.theirs}
          theirName={conflict.name}
          disabled={busy}
          onResolve={resolveConflict}
        />
      )}
      {mergedNote && !conflict && (
        <Notice variant="info" autoReveal={false}>
          {mergedNote}
        </Notice>
      )}
      {uncertain && (
        <Notice variant="warning">
          {error}{' '}
          <Button disabled={busy} onClick={() => void recheckAfterTimeout()}>
            再確認一次
          </Button>
        </Notice>
      )}
      <form
        onSubmit={(event) => void save(event)}
        // 輸入法選字時按的 Enter 只是確認選字，不能當成送出。
        onKeyDown={(event) => void blockImeEnter(event)}
        noValidate
      >
        <fieldset
          disabled={
            busy ||
            preview !== null ||
            conflict !== null ||
            uncertain ||
            inactive ||
            record?.is_active === false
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
        {error && !preview && !uncertain && (
          <Notice variant="error">{error}</Notice>
        )}
        <BottomBar desktopSticky note={`共 ${count} 個檢查項目`}>
          <Button type="button" disabled={busy} onClick={() => navigate(back)}>
            取消
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={busy}
            disabled={
              preview !== null ||
              conflict !== null ||
              uncertain ||
              inactive ||
              record?.is_active === false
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
        <ChecklistTemplateSection
          canEdit
          dirty={dirty}
          projectId={projectId}
          record={record}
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
