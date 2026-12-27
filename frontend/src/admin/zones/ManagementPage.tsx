import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import {
  BottomBar,
  Button,
  DataTable,
  FormField,
  Input,
  RowActions,
} from '../../components'
import {
  installSheetsMockFromEnv,
  sheetsMockControls,
  batchesApi,
  zonesApi,
  summaryApi,
  SheetsTimeoutError,
  type BatchItem,
  type ZoneItem,
  type WorkflowSummary,
} from '../../sheets'
import { StatusBadge } from '../../ui/Badge'
import { Notice } from '../../ui/Notice'
import { ConfirmBox } from '../../ui/ConfirmBox'
import {
  UnsavedLeaveBox,
  useUnsavedNavigationGuard,
} from '../../ui/navigation'
import { HttpError } from '../../http'
import ProjectSectionShell from '../projectHome/ProjectSectionShell'
import { nameKey, previewZones } from './paste'
import '../projects/ProjectCards.css'
import './management.css'

type Item = BatchItem | ZoneItem

/** 寫入逾時時結果未知：不說成功也不說失敗。 */
function isUncertainWrite(error: unknown): boolean {
  return error instanceof SheetsTimeoutError && error.uncertain
}

function errorMessage(error: unknown): string {
  if (error instanceof SheetsTimeoutError) {
    return error.uncertain
      ? '還不確定有沒有成功，已重新讀取清單，請核對後再決定；輸入已保留。'
      : '這次等太久，輸入已保留，請稍後重試。'
  }
  if (error instanceof HttpError) {
    if (error.code?.includes('in_use'))
      return '已有查驗單使用，不能刪除。位置可改用停用。'
    if (error.code?.includes('protected'))
      return '跨區／整棟是內建位置，不能修改。'
    if (error.code?.includes('conflict') || error.fields?.length)
      return '名稱重複或資料不符規則，請檢查後重試。'
    if (error.status === 403) return '沒有管理權限，請向專案經理確認。'
  }
  return '無法完成操作，輸入已保留，請重試。'
}

/** SHT-R100～104、R06：沿用資料層管理位置與批次，不建立替代 API。 */
export default function ManagementPage({
  batch = false,
}: {
  batch?: boolean
}) {
  const { projectId = '' } = useParams()
  const title = batch ? '批次' : '位置'
  const [items, setItems] = useState<Item[]>([])
  const [summary, setSummary] = useState<WorkflowSummary | null>(null)
  const [summaryFailed, setSummaryFailed] = useState(false)
  const [itemsFailed, setItemsFailed] = useState(false)
  const [loaded, setLoaded] = useState(false)
  // 專案資料與清單各自載入、各自重試：一個失敗不拖垮另一個。
  const [reloadSummary, setReloadSummary] = useState(0)
  const [reloadItems, setReloadItems] = useState(0)
  const [error, setError] = useState('')
  const [result, setResult] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  // 進頁不展開表單；按「新增位置」或某列的「改名」才展開。
  const [editing, setEditing] = useState<Item | 'new' | null>(null)
  const [name, setName] = useState('')
  const [filter, setFilter] = useState('all')
  const [floor, setFloor] = useState('')
  const [paste, setPaste] = useState<string | null>(null)
  const [preview, setPreview] = useState(false)
  const [deleting, setDeleting] = useState<Item | null>(null)
  const dirty =
    editing === 'new'
      ? Boolean(name || floor)
      : editing !== null &&
        (name !== editing.name ||
          floor !== ('floor' in editing ? (editing.floor ?? '') : ''))
  const rowLocked = busy || dirty || paste !== null
  const guard = useUnsavedNavigationGuard(dirty || Boolean(paste))
  useEffect(() => {
    let active = true
    const initialize = async () => {
      if (!sheetsMockControls()) await installSheetsMockFromEnv()
      return summaryApi.get(projectId)
    }
    initialize()
      .then((next) => {
        if (!active) return
        setSummary(next)
        setSummaryFailed(false)
      })
      .catch(() => {
        if (active) setSummaryFailed(true)
      })
    return () => {
      active = false
    }
  }, [projectId, reloadSummary])
  useEffect(() => {
    let active = true
    const initialize = async () => {
      if (!sheetsMockControls()) await installSheetsMockFromEnv()
      return batch
        ? batchesApi.list(projectId)
        : zonesApi.list(projectId, { include_inactive: true })
    }
    initialize()
      .then((list) => {
        if (!active) return
        setItems(list.items)
        setItemsFailed(false)
        setLoaded(true)
      })
      .catch(() => {
        if (!active) return
        setItemsFailed(true)
        setLoaded(true)
      })
    return () => {
      active = false
    }
  }, [projectId, batch, reloadItems])
  const permissions = summary?.viewer_permission_codes ?? []
  const canManage =
    summary?.project.lifecycle_state === 'ACTIVE' &&
    (batch
      ? permissions.includes('inspection_task.manage')
      : permissions.includes('project_zone.manage'))
  const rows =
    paste === null
      ? []
      : previewZones(
          paste,
          items.map((item) => item.name),
        )
  const validPaste = rows.length > 0 && rows.every((row) => !row.errors.length)
  const pasteNote = preview && !validPaste ? pasteBlockedNote(rows) : undefined
  function start(item: Item | 'new') {
    setPaste(null)
    setEditing(item)
    setName(item === 'new' ? '' : item.name)
    setFloor(item !== 'new' && 'floor' in item ? (item.floor ?? '') : '')
    setError('')
    setResult('')
  }
  async function reread(): Promise<boolean> {
    try {
      const list = batch
        ? await batchesApi.list(projectId)
        : await zonesApi.list(projectId, { include_inactive: true })
      setItems(list.items)
      setItemsFailed(false)
      return true
    } catch {
      return false
    }
  }
  async function perform(action: () => Promise<unknown>, message: string) {
    if (lock.current || !canManage) return
    lock.current = true
    setBusy(true)
    setError('')
    setResult('')
    try {
      await action()
    } catch (caught) {
      // 逾時：不知道有沒有寫進去，先重讀核對，保留輸入，不說成功也不說失敗。
      if (isUncertainWrite(caught)) await reread()
      setError(errorMessage(caught))
      lock.current = false
      setBusy(false)
      return
    }
    // 寫入已成功：表單收起、結果照實說；重讀失敗不能倒過來說成「沒成功」。
    setEditing(null)
    setPaste(null)
    setPreview(false)
    setDeleting(null)
    setName('')
    setFloor('')
    if (await reread()) setResult(message)
    else {
      setResult(
        `${message}但清單沒有重新讀到最新內容，目前畫面可能不是最新的。`,
      )
      setItemsFailed(true)
    }
    lock.current = false
    setBusy(false)
  }
  function save() {
    const trimmed = name.trim()
    if (!trimmed || [...trimmed].length > 128 || [...floor].length > 32) {
      setError('名稱須為 1～128 字，樓層最多 32 字。')
      return
    }
    if (
      items.some(
        (item) =>
          item.id !== (editing === 'new' ? '' : editing?.id) &&
          nameKey(item.name) === nameKey(trimmed),
      )
    ) {
      setError('名稱重複，請使用不同名稱。')
      return
    }
    void perform(() => {
      if (batch)
        return editing === 'new'
          ? batchesApi.create(projectId, { name: trimmed })
          : batchesApi.rename(projectId, (editing as Item).id, {
              name: trimmed,
            })
      const body = { name: trimmed, floor: floor.trim() || null }
      return editing === 'new'
        ? zonesApi.create(projectId, body)
        : zonesApi.update(projectId, (editing as Item).id, body)
    }, `${title}已儲存。`)
  }
  const controls = (item: Item) => {
    if ('kind' in item && item.kind === 'WHOLE')
      return (
        <span className="text-note">
          內建位置，供跨區或整棟查驗使用，不能改名、停用或刪除。
        </span>
      )
    // 沒讀到專案資料就不知道能不能改，不顯示「只能查看」也不顯示操作。
    if (!summary) return null
    if (!canManage) return <span>只能查看</span>
    return (
      <div className="t20-row-controls">
        <RowActions>
          <Button disabled={rowLocked} onClick={() => start(item)}>
            改名
          </Button>
          {'is_active' in item && (
            <Button
              disabled={rowLocked}
              onClick={() =>
                void perform(
                  () =>
                    zonesApi.update(projectId, item.id, {
                      is_active: !item.is_active,
                    }),
                  item.is_active
                    ? '位置已停用，新開單不再顯示；既有單不受影響。'
                    : '位置已恢復。',
                )
              }
            >
              {item.is_active ? '停用' : '恢復'}
            </Button>
          )}
          <Button
            variant="danger"
            disabled={rowLocked || item.sheet_count > 0}
            aria-describedby={
              item.sheet_count > 0 ? 't20-delete-reason' : undefined
            }
            onClick={() => {
              setDeleting(item)
              setError('')
            }}
          >
            刪除
          </Button>
        </RowActions>
      </div>
    )
  }
  const shown = items.filter((item) =>
    batch || filter === 'all' || !('is_active' in item)
      ? true
      : item.is_active === (filter === 'active'),
  )
  const idle = editing === null && paste === null
  return (
    <ProjectSectionShell
      activeSection={batch ? 'batches' : 'zones'}
      projectId={projectId}
      project={
        summary
          ? {
              ...summary.project,
              lifecycle_state:
                summary.project.lifecycle_state === 'ARCHIVED'
                  ? 'ARCHIVED'
                  : summary.project.lifecycle_state === 'CLOSED'
                    ? 'CLOSED'
                    : 'ACTIVE',
            }
          : null
      }
      viewerPermissions={permissions}
    >
      <section className="t20-management">
        {/* 與其他專案分頁相同的標題列（標題左、動作右，沒有黃色色條）。 */}
        <div className="project-page-heading">
          <h2>{`${title}管理`}</h2>
          {canManage && idle && (
            <div className="card-actions">
              {!batch && (
                <Button
                  disabled={busy}
                  onClick={() => {
                    setPaste('')
                    setResult('')
                  }}
                >
                  一次貼上
                </Button>
              )}
              <Button
                variant="primary"
                disabled={busy}
                onClick={() => start('new')}
              >
                新增{title}
              </Button>
            </div>
          )}
        </div>
        {/* 兩句說明併成一段；刪除鈕停用的原因也在這一段，用 aria-describedby 指過來。 */}
        <p className="text-note" id="t20-delete-reason">
          {batch
            ? '管理開單時使用的批次標籤。'
            : '專案共用位置；停用不影響既有單。'}
          {canManage && items.some((item) => item.sheet_count > 0)
            ? batch
              ? '有查驗單使用的批次不能刪除。'
              : '有查驗單使用的位置不能刪除，可改用停用。'
            : ''}
        </p>
        <UnsavedLeaveBox guard={guard} />
        {!loaded && (
          <Notice variant="info" autoReveal={false}>
            正在載入{title}…
          </Notice>
        )}
        {summaryFailed && (
          <Notice variant="error" autoReveal={false}>
            沒有讀到專案資料，無法確認你能不能修改。{' '}
            <Button onClick={() => setReloadSummary((value) => value + 1)}>
              重新載入專案資料
            </Button>
          </Notice>
        )}
        {loaded && itemsFailed && (
          <Notice variant="error" autoReveal={false}>
            沒有讀到最新的{title}清單
            {items.length > 0 && '，下面可能不是最新的'}。{' '}
            <Button onClick={() => setReloadItems((value) => value + 1)}>
              重新載入清單
            </Button>
          </Notice>
        )}
        {summary && !canManage && (
          <Notice variant="info">
            目前只能查看，修改需專案工程師以上權限且專案須為進行中。
          </Notice>
        )}
        {loaded && (
          <div className="t20-toolbar">
            {!batch && (
              <>
                <label className="visually-hidden" htmlFor="t20-filter">
                  顯示位置
                </label>
                <select
                  id="t20-filter"
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                >
                  <option value="all">全部位置</option>
                  <option value="active">啟用</option>
                  <option value="inactive">停用</option>
                </select>
              </>
            )}
            <nav aria-label="管理頁面">
              <Link
                to={`/projects/${projectId}/${batch ? 'zones' : 'batches'}`}
              >
                {batch ? '位置管理' : '批次管理'}
              </Link>
            </nav>
          </div>
        )}
        {editing !== null && canManage && (
          <form
            id="t20-edit"
            onKeyDown={(event) => {
              // Esc 取消編輯（輸入法選字中的 Esc 只是取消選字，不算）。
              if (
                event.key !== 'Escape' ||
                busy ||
                event.nativeEvent.isComposing
              )
                return
              event.preventDefault()
              setEditing(null)
              setName('')
              setFloor('')
            }}
            onSubmit={(event) => {
              event.preventDefault()
              save()
            }}
          >
            <h2>{editing === 'new' ? `新增${title}` : `修改${title}`}</h2>
            <fieldset disabled={busy}>
              <FormField id="t20-name" label={`${title}名稱`} required>
                {(control) => (
                  <Input
                    {...control}
                    value={name}
                    maxLength={128}
                    required
                    autoFocus
                    onChange={(event) => setName(event.target.value)}
                  />
                )}
              </FormField>
              {!batch && (
                <FormField
                  id="t20-floor"
                  label="樓層"
                  description="選填；不會從位置名稱推測樓層。"
                >
                  {(control) => (
                    <Input
                      {...control}
                      value={floor}
                      maxLength={32}
                      onChange={(event) => setFloor(event.target.value)}
                    />
                  )}
                </FormField>
              )}
            </fieldset>
          </form>
        )}
        {loaded && (items.length > 0 || !itemsFailed) && (
          <DataTable
            label={`${title}清單`}
            rows={shown}
            rowKey={(item) => item.id}
            columns={[
              {
                key: 'name',
                label: `${title}名稱`,
                card: 'title',
                render: (item) => item.name,
              },
              ...(!batch
                ? [
                    {
                      key: 'floor',
                      label: '樓層',
                      className: 't20-floor',
                      // 樓層、張數、狀態併在同一排，手機每張卡少一行。
                      card: 'tags' as const,
                      // 沒填就不顯示，不寫「未設定」。
                      render: (item: Item) =>
                        'floor' in item ? (item.floor ?? '') : '',
                    },
                    {
                      key: 'status',
                      label: '狀態',
                      fit: true,
                      card: 'status' as const,
                      render: (item: Item) =>
                        'is_active' in item ? (
                          <StatusBadge
                            status={item.is_active ? 'ACTIVE' : 'INACTIVE'}
                          />
                        ) : (
                          ''
                        ),
                    },
                  ]
                : []),
              {
                key: 'count',
                label: '查驗單',
                fit: true,
                card: 'tags',
                render: (item) =>
                  item.sheet_count > 0
                    ? `${item.sheet_count} 張單使用中`
                    : '沒有單用到',
              },
              {
                key: 'actions',
                label: '操作',
                card: 'action',
                render: controls,
              },
            ]}
            emptyState={
              <p>
                {batch
                  ? '還沒有批次'
                  : filter !== 'all' && items.length > 0
                    ? '沒有符合篩選的位置，請切換顯示條件。'
                    : '還沒有位置，新增後開單就選得到'}
              </p>
            }
          />
        )}
        {paste !== null && (
          <section aria-label="一次貼上位置">
            <h2>一次貼上多個位置</h2>
            <label htmlFor="t20-paste">
              位置名稱、樓層（選填），以 Tab 分隔；最多 100 列
            </label>
            <textarea
              id="t20-paste"
              value={paste}
              disabled={busy}
              onChange={(event) => {
                setPaste(event.target.value)
                setPreview(false)
              }}
            />
            {preview && (
              <DataTable
                label="貼上預覽"
                rows={rows}
                rowKey={(row) => String(row.line)}
                columns={[
                  { key: 'line', label: '列', render: (row) => row.line },
                  {
                    key: 'name',
                    label: '位置名稱',
                    render: (row) => row.name,
                  },
                  {
                    key: 'floor',
                    label: '樓層',
                    render: (row) => row.floor ?? '',
                  },
                  {
                    key: 'error',
                    label: '檢查結果',
                    render: (row) => row.errors.join('；') || '可新增',
                  },
                ]}
              />
            )}
          </section>
        )}
        {result && <Notice variant="success">{result}</Notice>}
        {error && <Notice variant="error">{error}</Notice>}
        {deleting && (
          <ConfirmBox
            title={`刪除${title}？`}
            confirmLabel={`刪除${title}`}
            variant="danger"
            busy={busy}
            onCancel={() => setDeleting(null)}
            onConfirm={() =>
              void perform(
                () =>
                  batch
                    ? batchesApi.remove(projectId, deleting.id)
                    : zonesApi.remove(projectId, deleting.id),
                `${title}已刪除。`,
              )
            }
          >
            <p>刪除「{deleting.name}」後無法復原。</p>
          </ConfirmBox>
        )}
        {canManage && !deleting && !idle && (
          <BottomBar
            aria-label={`${title}表單操作`}
            desktopSticky
            note={editing === null ? pasteNote : undefined}
          >
            {editing !== null ? (
              <>
                <Button
                  disabled={busy}
                  onClick={() => {
                    setEditing(null)
                    setName('')
                    setFloor('')
                  }}
                >
                  取消
                </Button>
                <Button
                  variant="primary"
                  form="t20-edit"
                  type="submit"
                  disabled={busy}
                >
                  儲存{title}
                </Button>
              </>
            ) : (
              <>
                <Button
                  disabled={busy}
                  onClick={() => {
                    setPaste(null)
                    setPreview(false)
                  }}
                >
                  取消
                </Button>
                <Button
                  variant="primary"
                  disabled={busy || (preview && !validPaste)}
                  onClick={() =>
                    preview
                      ? void perform(
                          () =>
                            zonesApi.batchCreate(projectId, {
                              rows: rows.map(({ name, floor }) => ({
                                name,
                                floor,
                              })),
                            }),
                          `已新增 ${rows.length} 個位置。`,
                        )
                      : setPreview(true)
                  }
                >
                  {preview ? `新增 ${rows.length} 個位置` : '預覽位置'}
                </Button>
              </>
            )}
          </BottomBar>
        )}
      </section>
    </ProjectSectionShell>
  )
}

/** 貼上預覽有問題時，在停用的「新增」旁說明為什麼、是哪幾列。 */
function pasteBlockedNote(rows: Array<{ line: number; errors: string[] }>) {
  const duplicated = rows.filter((row) =>
    row.errors.some((error) => error.includes('重名')),
  )
  const others = rows.filter(
    (row) =>
      row.errors.length > 0 &&
      !row.errors.some((error) => error.includes('重名')),
  )
  const parts = [
    duplicated.length ? `${duplicated.length} 個名稱重複` : '',
    others.length ? `${others.length} 列要修正` : '',
  ].filter(Boolean)
  const where = [...duplicated, ...others]
    .sort((a, b) => a.line - b.line)
    .map((row) => row.line)
  return `有 ${parts.join('、')}，改好才能新增（第 ${where.join('、')} 列）`
}
