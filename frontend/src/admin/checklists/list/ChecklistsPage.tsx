import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'

import {
  Button,
  ChipFilter,
  DataTable,
  EmptyState,
  Input,
  NoBreak,
  RowActions,
} from '../../../components'
import type { DataColumn } from '../../../components'
import { checklistsApi, type ChecklistOut } from '../../../sheets'
import { isForbidden } from '../../../http'
import { ConfirmBox } from '../../../ui/ConfirmBox'
import { Notice } from '../../../ui/Notice'
import * as projectShell from '../../projectHome/ProjectSectionShell'
import { ProjectSuggestionLink } from '../../templates/suggestions'
import {
  loadChecklists,
  TYPE_LABELS,
  TYPE_OPTIONS,
  writeFailure,
} from './data'
import '../../projects/ProjectCards.css'
import './checklists.css'

/** SHT-AC07：依預設系統整理檢查表，停用保留既有查驗紀錄。 */
function ChecklistsContent({
  viewerPermissions = [],
  canApplyTemplates = false,
}: {
  viewerPermissions?: string[]
  canApplyTemplates?: boolean
}) {
  const { projectId = '' } = useParams()
  const navigate = useNavigate()
  // 從編輯器存完回來：說一聲已存，並給「再新增一張」的入口（連續建立的人用）。
  const location = useLocation()
  const savedState = location.state as {
    checklistSaved?: boolean
    savedChecklistId?: string
  } | null
  const [saved] = useState(() => savedState?.checklistSaved === true)
  const [savedId] = useState(() =>
    typeof savedState?.savedChecklistId === 'string'
      ? savedState.savedChecklistId
      : '',
  )
  const [savedPinId, setSavedPinId] = useState(() =>
    savedState?.checklistSaved === true
      ? (savedState.savedChecklistId ?? '')
      : '',
  )
  const [savedNotice, setSavedNotice] = useState(
    () => savedState?.checklistSaved === true,
  )
  const located = useRef(false)
  const savedStateConsumed = useRef(false)
  const lifecycle = projectShell.useProjectLifecycleState()
  const canEdit =
    lifecycle === 'ACTIVE' &&
    viewerPermissions.includes('project_inspection_item.edit')
  const [rows, setRows] = useState<ChecklistOut[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [denied, setDenied] = useState(false)
  const [retry, setRetry] = useState(0)
  const [type, setType] = useState('all')
  const [query, setQuery] = useState('')
  const [target, setTarget] = useState<ChecklistOut | null>(null)
  const [busy, setBusy] = useState(false)
  const guard = useRef(false)
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')
  const base = `/projects/${encodeURIComponent(projectId)}/checklists`

  useEffect(() => {
    let active = true
    loadChecklists(projectId)
      .then((items) => {
        if (active) setRows(items)
      })
      .catch((caught: unknown) => {
        if (!active) return
        setDenied(isForbidden(caught))
        setError('無法載入檢查表，請重新載入。')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [projectId, retry])

  async function changeActive(row: ChecklistOut) {
    if (!canEdit || guard.current) return
    guard.current = true
    setBusy(true)
    setActionError('')
    setNotice('')
    try {
      const updated = row.is_active
        ? await checklistsApi.deactivate(projectId, row.id)
        : await checklistsApi.activate(projectId, row.id)
      setRows((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      )
      setSavedPinId('')
      setSavedNotice(false)
      setTarget(null)
      setNotice(`已${updated.is_active ? '恢復' : '停用'}「${row.title}」。`)
    } catch (caught) {
      const failure = writeFailure(caught)
      setActionError(failure.message)
      // 逾時：不知道有沒有成功，先重讀清單核對，不讓畫面停在舊資料。
      if (failure.uncertain) setRetry((value) => value + 1)
    } finally {
      guard.current = false
      setBusy(false)
    }
  }

  const matches = (row: ChecklistOut) =>
    (type === 'all' || row.inspection_type === type) &&
    row.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  const systemName = (row: ChecklistOut) =>
    row.default_system?.name ?? '\uffff'
  const savedRow =
    saved && canEdit && savedPinId
      ? rows.find((row) => row.id === savedPinId)
      : undefined
  const activeRows = rows
    .filter((row) => row.is_active && matches(row))
    .sort((a, b) => {
      // 連同該系統一起移到前面，避免同一系統被新表拆成兩組。
      const aSystem = systemName(a)
      const bSystem = systemName(b)
      const preferred = savedRow ? systemName(savedRow) : undefined
      return (
        Number(bSystem === preferred) - Number(aSystem === preferred) ||
        aSystem.localeCompare(bSystem, 'zh-TW') ||
        (savedRow
          ? Number(b.id === savedPinId) - Number(a.id === savedPinId)
          : 0)
      )
    })
  const inactiveRows = rows.filter((row) => !row.is_active && matches(row))
  useEffect(() => {
    if (
      !saved ||
      !canEdit ||
      !savedPinId ||
      savedStateConsumed.current ||
      !rows.some((row) => row.id === savedPinId)
    )
      return
    savedStateConsumed.current = true
    navigate(
      {
        pathname: location.pathname,
        search: location.search,
        hash: location.hash,
      },
      { replace: true, state: null },
    )
  }, [
    canEdit,
    location.hash,
    location.pathname,
    location.search,
    navigate,
    rows,
    saved,
    savedPinId,
  ])
  const columns: DataColumn<ChecklistOut>[] = [
    {
      key: 'title',
      label: '檢查表',
      card: 'title',
      render: (row) => (
        <Link to={`${base}/${encodeURIComponent(row.id)}`}>{row.title}</Link>
      ),
    },
    {
      key: 'type',
      label: '預設類型',
      card: 'tags',
      fit: true,
      render: (row) =>
        row.inspection_type ? (
          TYPE_LABELS[row.inspection_type]
        ) : (
          <Link to={`${base}/${encodeURIComponent(row.id)}`}>請補類型</Link>
        ),
    },
    {
      key: 'system',
      label: '預設系統',
      card: 'hidden',
      render: (row) =>
        row.default_system?.name ?? <NoBreak>不限系統（通用）</NoBreak>,
    },
    {
      key: 'points',
      label: '檢查項目',
      card: 'note',
      numeric: true,
      fit: true,
      render: (row) => (
        <>
          <span className="checklists-desktop-text">{row.point_count} 項</span>
          <span className="checklists-mobile-text">
            {row.source ? '來自範本庫' : '本專案自建'}｜{row.point_count}{' '}
            個檢查項目｜
            {row.used_sheet_count === null
              ? '使用張數未提供'
              : `使用 ${row.used_sheet_count} 張`}
          </span>
        </>
      ),
    },
    {
      key: 'used',
      label: '使用張數',
      card: 'hidden',
      numeric: true,
      fit: true,
      render: (row) =>
        row.used_sheet_count === null
          ? '未提供'
          : `${row.used_sheet_count} 張`,
    },
    {
      key: 'action',
      label: '操作',
      card: 'action',
      fit: true,
      render: (row) => (
        <RowActions>
          <Button
            onClick={() => navigate(`${base}/${encodeURIComponent(row.id)}`)}
          >
            {canEdit ? '修改' : '查看'}
          </Button>
          {canEdit && (
            <Button
              disabled={busy}
              variant="secondary"
              aria-label={`${row.is_active ? '停用' : '恢復'}：${row.title}`}
              onClick={() => {
                setActionError('')
                if (row.is_active) setTarget(row)
                else void changeActive(row)
              }}
            >
              {row.is_active ? '停用' : '恢復'}
            </Button>
          )}
        </RowActions>
      ),
    },
  ]

  if (loading) return <EmptyState kind="loading" subject="檢查表" />
  if (error)
    return (
      <EmptyState
        kind={denied ? 'forbidden' : 'error'}
        subject="檢查表"
        description={error}
        action={
          denied
            ? undefined
            : {
                label: '重新載入',
                onClick: () => {
                  setSavedPinId('')
                  setLoading(true)
                  setError('')
                  setRetry((value) => value + 1)
                },
              }
        }
      />
    )

  return (
    <section className="checklists-page" aria-label="檢查表清單">
      {/* 與其他專案分頁相同的標題列（標題左、動作右，沒有黃色色條）。 */}
      <div className="project-page-heading">
        <h2>檢查表</h2>
        {canEdit && (
          <div className="card-actions">
            <Button onClick={() => navigate(`${base}/new`)}>自己建立</Button>
            {canApplyTemplates && (
              <Button
                variant="primary"
                onClick={() => navigate(`${base}/library`)}
              >
                從範本挑
              </Button>
            )}
          </div>
        )}
      </div>
      <p className="text-note">
        檢查表可以重複使用。預設類型與系統只在開單時帶入，仍可修改。
      </p>
      {/* TPL-R34：本人在本案提過的範本建議，任何看得到檢查表的人都能進。 */}
      <div className="checklists-suggestions">
        <ProjectSuggestionLink projectId={projectId} refreshKey={0} />
      </div>
      {savedNotice && canEdit && (
        <Notice autoReveal={false}>
          已儲存檢查表。
          {rows.find((row) => row.id === savedId) && (
            <Link to={`${base}/${encodeURIComponent(savedId)}`}>
              查看剛儲存的「{rows.find((row) => row.id === savedId)!.title}」
            </Link>
          )}{' '}
          <Link to={`${base}/new`}>再新增一張檢查表</Link>
        </Notice>
      )}
      {notice && <Notice>{notice}</Notice>}
      {!target && actionError && (
        <Notice variant="error">{actionError}</Notice>
      )}
      {target && (
        <ConfirmBox
          title={`停用「${target.title}」？`}
          confirmLabel="停用檢查表"
          busy={busy}
          variant="neutral"
          onCancel={() => {
            setTarget(null)
            setActionError('')
          }}
          onConfirm={() => changeActive(target)}
        >
          <p>
            目前使用張數：{target.used_sheet_count ?? '未提供'}。
            停用後新的查驗單選不到它，既有紀錄不受影響，之後可以恢復。
          </p>
          {actionError && <Notice variant="error">{actionError}</Notice>}
        </ConfirmBox>
      )}
      {rows.length === 0 ? (
        <EmptyState
          kind="empty"
          subject="檢查表"
          description="先從檢查表範本挑一份，或自己建立。"
        />
      ) : (
        <>
          <ChipFilter
            label="類型"
            options={TYPE_OPTIONS}
            value={type}
            onChange={(value) => {
              setSavedPinId('')
              setType(value)
            }}
          />
          <label className="checklists-search">
            搜尋檢查表
            <Input
              type="search"
              value={query}
              onChange={(event) => {
                setSavedPinId('')
                setQuery(event.target.value)
              }}
            />
          </label>
          <DataTable
            label="使用中的檢查表"
            rowRef={(row, element) => {
              if (
                !saved ||
                !canEdit ||
                row.id !== savedPinId ||
                !element ||
                located.current
              )
                return
              located.current = true
              element.tabIndex = -1
              element.focus({ preventScroll: true })
              element.scrollIntoView?.({ block: 'center' })
            }}
            rows={activeRows}
            columns={columns}
            rowKey={(row) => row.id}
            groupHeader={(row, index) =>
              index === 0 ||
              row.default_system?.name !==
                activeRows[index - 1].default_system?.name ? (
                <h3>{row.default_system?.name ?? '不限系統（通用）'}</h3>
              ) : null
            }
            emptyState={
              <EmptyState kind="filtered" subject="使用中的檢查表" />
            }
          />
          {inactiveRows.length > 0 && (
            <details>
              <summary>已停用（{inactiveRows.length} 份）</summary>
              <DataTable
                label="已停用的檢查表"
                rows={inactiveRows}
                columns={columns}
                rowKey={(row) => row.id}
              />
            </details>
          )}
        </>
      )}
    </section>
  )
}

/** 專案切換時重建頁面狀態，避免上個專案的資料與確認框殘留。 */
export default function ChecklistsPage(
  props: Parameters<typeof ChecklistsContent>[0],
) {
  const { projectId } = useParams()
  return <ChecklistsContent key={projectId} {...props} />
}
