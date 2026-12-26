import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router'

import {
  BottomBar,
  Button,
  ChipFilter,
  DataTable,
  EmptyState,
  Input,
  RowActions,
} from '../../../components'
import type { DataColumn } from '../../../components'
import type { TemplateOption } from '../../../sheets'
import { isForbidden } from '../../../http'
import { BackLink } from '../../../layout/BackLink'
import { Notice } from '../../../ui/Notice'
import * as projectShell from '../../projectHome/ProjectSectionShell'
import { loadTemplates, TYPE_LABELS, TYPE_OPTIONS } from './data'
import './checklists.css'

/** SHT-AC93.11：範本挑選；完整內容可取得之前不允許盲目加入。 */
function ChecklistLibraryContent({
  viewerPermissions = [],
  canApplyTemplates = false,
  standalone = false,
}: {
  viewerPermissions?: string[]
  canApplyTemplates?: boolean
  standalone?: boolean
}) {
  const { projectId = '' } = useParams()
  const navigate = useNavigate()
  const lifecycle = projectShell.useProjectLifecycleState()
  const canApply =
    !standalone &&
    canApplyTemplates &&
    lifecycle === 'ACTIVE' &&
    viewerPermissions.includes('project_inspection_item.edit')
  const [rows, setRows] = useState<TemplateOption[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [type, setType] = useState('all')
  const [query, setQuery] = useState('')
  const [preview, setPreview] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [denied, setDenied] = useState(false)
  const [retry, setRetry] = useState(0)
  const base = `/projects/${encodeURIComponent(projectId)}/checklists`

  useEffect(() => {
    let active = true
    loadTemplates(projectId)
      .then((items) => {
        if (active) setRows(items)
      })
      .catch((caught: unknown) => {
        if (!active) return
        setDenied(isForbidden(caught))
        setError('無法載入檢查表範本，請重新載入。')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [projectId, retry])

  const filtered = rows.filter(
    (row) =>
      (type === 'all' ||
        row.inspection_type === null ||
        row.inspection_type === type) &&
      [row.name, row.category_name, row.system?.name].some((value) =>
        value?.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
      ),
  )
  const columns: DataColumn<TemplateOption>[] = [
    {
      key: 'name',
      label: '檢查表範本',
      card: 'title',
      render: (row) => row.name,
    },
    {
      key: 'type',
      label: '類型',
      card: 'tags',
      fit: true,
      render: (row) =>
        row.inspection_type
          ? TYPE_LABELS[row.inspection_type]
          : '不限類型（通用）',
    },
    {
      key: 'system',
      label: '預設系統',
      card: 'meta',
      render: (row) => row.system?.name ?? '不限系統（通用）',
    },
    {
      key: 'points',
      label: '檢查項目',
      card: 'meta',
      fit: true,
      numeric: true,
      render: (row) => `${row.point_count} 項`,
    },
    {
      key: 'preview',
      label: '操作',
      card: 'action',
      fit: true,
      render: (row) => (
        <RowActions>
          {/* 勾選放操作區，讓手機上的長名稱保有整列寬度。 */}
          {canApply && (
            <label className="checklists-template-select">
              <input
                type="checkbox"
                aria-label={row.name}
                checked={selected.includes(row.id)}
                onChange={() =>
                  setSelected((current) =>
                    current.includes(row.id)
                      ? current.filter((id) => id !== row.id)
                      : [...current, row.id],
                  )
                }
              />
              <span>選取</span>
            </label>
          )}
          <Button
            aria-expanded={preview === row.id}
            aria-controls={`template-preview-${row.id}`}
            onClick={() => setPreview(preview === row.id ? null : row.id)}
          >
            {preview === row.id ? '收合內容' : '查看內容'}
          </Button>
        </RowActions>
      ),
    },
  ]

  return (
    <section className="checklists-page" aria-label="從檢查表範本挑選加入">
      <BackLink to={base}>返回檢查表</BackLink>
      <h2>從檢查表範本挑選加入</h2>
      <p className="checklists-help">
        先看內容，再勾選要加入的檢查表。加入後可在專案調整，不影響範本。
      </p>
      {loading ? (
        <EmptyState kind="loading" subject="檢查表範本" />
      ) : error ? (
        <EmptyState
          kind={denied ? 'forbidden' : 'error'}
          subject="檢查表範本"
          description={error}
          action={
            denied
              ? undefined
              : {
                  label: '重新載入',
                  onClick: () => {
                    setLoading(true)
                    setError('')
                    setRetry((value) => value + 1)
                  },
                }
          }
        />
      ) : (
        <>
          <ChipFilter
            label="類型"
            options={TYPE_OPTIONS}
            value={type}
            onChange={setType}
          />
          <label className="checklists-search">
            搜尋檢查表範本
            <Input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <Notice variant="warning" autoReveal={false}>
            目前無法取得範本的完整檢查內容，暫時無法加入。請稍後再試。
          </Notice>
          {selected.length > 0 && (
            <p role="status">
              已選 {selected.length} 份（包含其他篩選條件下勾選的範本）。
              <Button variant="text" onClick={() => setSelected([])}>
                清除選取
              </Button>
            </p>
          )}
          <DataTable
            label="檢查表範本"
            rows={filtered}
            columns={columns}
            rowKey={(row) => row.id}
            emptyState={
              <EmptyState
                kind={rows.length ? 'filtered' : 'empty'}
                subject="檢查表範本"
              />
            }
            renderDetail={(row) =>
              preview === row.id ? (
                <div id={`template-preview-${row.id}`}>
                  {preview === row.id && (
                    <Notice variant="info" autoReveal={false}>
                      「{row.name}」共有 {row.point_count} 個檢查項目。
                      目前無法取得項目與標準，請稍後再試。
                    </Notice>
                  )}
                </div>
              ) : null
            }
          />
          {canApply && (
            <BottomBar
              aria-label="加入檢查表範本"
              note="完整檢查內容尚未載入，暫時無法加入。"
            >
              <Button onClick={() => navigate(base)}>返回檢查表</Button>
              <Button variant="primary" disabled>
                加入 {selected.length} 份檢查表
              </Button>
            </BottomBar>
          )}
        </>
      )}
    </section>
  )
}

/** 專案切換時清除選取，禁止把其他專案的挑選狀態帶入。 */
export default function ChecklistLibraryPage(
  props: Parameters<typeof ChecklistLibraryContent>[0],
) {
  const { projectId } = useParams()
  return <ChecklistLibraryContent key={projectId} {...props} />
}
