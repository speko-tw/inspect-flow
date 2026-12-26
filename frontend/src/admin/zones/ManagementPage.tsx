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
  type BatchItem,
  type ZoneItem,
  type WorkflowSummary,
} from '../../sheets'
import { Notice } from '../../ui/Notice'
import { ConfirmBox } from '../../ui/ConfirmBox'
import {
  UnsavedLeaveBox,
  useUnsavedNavigationGuard,
} from '../../ui/navigation'
import { HttpError } from '../../http'
import ProjectSectionShell from '../projectHome/ProjectSectionShell'
import { nameKey, previewZones } from './paste'
import './management.css'

type Item = BatchItem | ZoneItem

function errorMessage(error: unknown): string {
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
  const [loaded, setLoaded] = useState(false)
  const [reload, setReload] = useState(0)
  const [error, setError] = useState('')
  const [result, setResult] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const [editing, setEditing] = useState<Item | 'new' | null>('new')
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
      return Promise.all([
        summaryApi.get(projectId),
        batch
          ? batchesApi.list(projectId)
          : zonesApi.list(projectId, { include_inactive: true }),
      ])
    }
    initialize()
      .then(([nextSummary, list]) => {
        if (!active) return
        setSummary(nextSummary)
        setItems(list.items)
        setLoaded(true)
      })
      .catch((caught: unknown) => {
        if (active) {
          setError(errorMessage(caught))
          setLoaded(true)
        }
      })
    return () => {
      active = false
    }
  }, [projectId, batch, reload])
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
  function start(item: Item | 'new') {
    setEditing(item)
    setName(item === 'new' ? '' : item.name)
    setFloor(item !== 'new' && 'floor' in item ? (item.floor ?? '') : '')
    setError('')
    setResult('')
  }
  async function perform(action: () => Promise<unknown>, message: string) {
    if (lock.current || !canManage) return
    lock.current = true
    setBusy(true)
    setError('')
    setResult('')
    try {
      await action()
      const list = batch
        ? await batchesApi.list(projectId)
        : await zonesApi.list(projectId, { include_inactive: true })
      setItems(list.items)
      setEditing('new')
      setPaste(null)
      setPreview(false)
      setDeleting(null)
      setName('')
      setFloor('')
      setResult(message)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      lock.current = false
      setBusy(false)
    }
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
        <span className="t20-built-in">
          內建位置，供跨區或整棟查驗使用，不能改名、停用或刪除。
        </span>
      )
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
            title={
              item.sheet_count > 0 ? '已有查驗單使用，不能刪除' : undefined
            }
            onClick={() => {
              setDeleting(item)
              setError('')
            }}
          >
            刪除
          </Button>
        </RowActions>
        {item.sheet_count > 0 && (
          <p className="field-hint">
            已有 {item.sheet_count} 張查驗單使用，
            {batch ? '不能刪除批次。' : '不能刪除位置，可改用停用。'}
          </p>
        )}
      </div>
    )
  }
  return (
    <ProjectSectionShell
      activeSection="home"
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
      backTo={`/projects/${projectId}`}
      backLabel="返回概況"
    >
      <section className="t20-management">
        <h2>{title}管理</h2>
        <p>
          {batch
            ? '管理開單時使用的批次標籤。'
            : '專案共用位置；停用不影響既有單。'}
        </p>
        <UnsavedLeaveBox guard={guard} />
        {!loaded && (
          <Notice variant="info" autoReveal={false}>
            正在載入{title}…
          </Notice>
        )}
        {loaded && !summary && (
          <Button onClick={() => setReload(reload + 1)}>重新載入</Button>
        )}
        {summary && !canManage && (
          <Notice variant="info">
            目前只能查看，修改需專案工程師以上權限且專案須為進行中。
          </Notice>
        )}
        {loaded && (
          <div className="t20-toolbar">
            <label className="visually-hidden" htmlFor="t20-filter">
              顯示位置
            </label>
            {!batch && (
              <select
                id="t20-filter"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
              >
                <option value="all">全部位置</option>
                <option value="active">使用中</option>
                <option value="inactive">已停用</option>
              </select>
            )}
            <nav aria-label="管理頁面">
              <Link
                to={`/projects/${projectId}/${batch ? 'zones' : 'batches'}`}
              >
                {batch ? '位置管理' : '批次管理'}
              </Link>
            </nav>
            {canManage && (
              <Button
                disabled={rowLocked}
                onClick={() => {
                  start('new')
                  document.getElementById('t20-name')?.focus()
                }}
              >
                新增{title}
              </Button>
            )}
          </div>
        )}
        {editing !== null && canManage && (
          <form
            id="t20-edit"
            onSubmit={(event) => {
              event.preventDefault()
              save()
            }}
          >
            {editing !== 'new' && <h3>修改{title}</h3>}
            <fieldset disabled={busy}>
              <FormField id="t20-name" label={`${title}名稱`} required>
                {(control) => (
                  <Input
                    {...control}
                    value={name}
                    maxLength={128}
                    required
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
        {loaded && summary && (
          <DataTable
            label={`${title}清單`}
            rows={items.filter((item) =>
              batch || filter === 'all' || !('is_active' in item)
                ? true
                : item.is_active === (filter === 'active'),
            )}
            rowKey={(item) => item.id}
            columns={[
              {
                key: 'name',
                label: `${title}名稱`,
                card: 'title',
                render: (item) => (
                  <span
                    className={
                      [...item.name].length > 32 ? 't20-long-name' : undefined
                    }
                  >
                    {item.name}
                  </span>
                ),
              },
              ...(!batch
                ? [
                    {
                      key: 'floor',
                      label: '樓層',
                      className: 't20-floor',
                      card: 'meta' as const,
                      render: (item: Item) =>
                        'floor' in item ? (item.floor ?? '未設定') : '',
                    },
                    {
                      key: 'status',
                      label: '狀態',
                      fit: true,
                      card: 'status' as const,
                      render: (item: Item) =>
                        'is_active' in item
                          ? item.is_active
                            ? '使用中'
                            : '已停用'
                          : '',
                    },
                  ]
                : []),
              {
                key: 'count',
                label: '查驗單',
                fit: true,
                card: 'tags',
                render: (item) => `${item.sheet_count} 張`,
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
            <h3>一次貼上多個位置</h3>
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
                    render: (row) => row.floor ?? '未設定',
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
        {canManage && !deleting && (
          <BottomBar>
            {editing !== null ? (
              <>
                <Button
                  disabled={busy || (editing === 'new' && dirty)}
                  onClick={() => {
                    setEditing(null)
                    if (editing === 'new' && !batch) setPaste('')
                  }}
                >
                  {editing === 'new' && !batch ? '一次貼上' : '取消'}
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
            ) : paste !== null ? (
              <>
                <Button
                  disabled={busy}
                  onClick={() => {
                    setPaste(null)
                    setEditing('new')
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
            ) : (
              <>
                {!batch && (
                  <Button
                    onClick={() => {
                      setPaste('')
                      setResult('')
                    }}
                  >
                    一次貼上
                  </Button>
                )}
                <Button variant="primary" onClick={() => start('new')}>
                  新增{title}
                </Button>
              </>
            )}
          </BottomBar>
        )}
      </section>
    </ProjectSectionShell>
  )
}
