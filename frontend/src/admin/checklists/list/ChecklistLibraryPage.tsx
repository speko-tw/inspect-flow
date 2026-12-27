import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'

import {
  BottomBar,
  Button,
  ChipFilter,
  DataTable,
  EmptyState,
  Input,
  RowActions,
  Tag,
} from '../../../components'
import type { DataColumn } from '../../../components'
import { PageHeader } from '../../../components/PageHeader'
import {
  checklistsApi,
  type AppliedChecklist,
  type ChecklistPointOut,
  type TemplateOption,
} from '../../../sheets'
import { isForbidden } from '../../../http'
import { BackLink } from '../../../layout/BackLink'
import { listAllProjects } from '../../projects/projectTemplatesApi'
import { Notice } from '../../../ui/Notice'
import { formatInspectionStandard } from '../../../ui/inspectionStandard'
import * as projectShell from '../../projectHome/ProjectSectionShell'
import {
  loadChecklists,
  loadTemplates,
  TYPE_LABELS,
  TYPE_OPTIONS,
  writeFailure,
  applyFailure,
} from './data'
import '../../projects/ProjectCards.css'
import './checklists.css'

/** 與後端同名判斷一致：去前後空白、不分大小寫。 */
function nameKey(name: string): string {
  return name.trim().toLocaleLowerCase()
}

function isNumericCondition(
  value: string,
): value is '<=' | '>=' | '<' | '>' | '=' | 'range' {
  return ['<=', '>=', '<', '>', '=', 'range'].includes(value)
}

function isRangeForm(value: string | null): value is 'interval' | 'tolerance' {
  return value === 'interval' || value === 'tolerance'
}

/** 沒有標準就回 null，預覽整段不顯示，不寫「標準未設定」。 */
function formatTemplateStandard(point: ChecklistPointOut): string | null {
  const standard = point.numeric_standard
  if (!standard) return point.text_standard?.text.trim() || null
  if (!isNumericCondition(standard.condition)) return null
  return formatInspectionStandard({
    text_standard: point.text_standard,
    numeric_standard: {
      ...standard,
      condition: standard.condition,
      range_form: isRangeForm(standard.range_form)
        ? standard.range_form
        : null,
    },
    measurement_fields: point.measurement_fields,
  })
}

type EvidenceRequirement = ChecklistPointOut['evidence_requirements'][number]

/** 照片以「張」計、其他佐證以「份」計；選填要說出來。 */
function formatEvidence(requirement: EvidenceRequirement): string {
  const photo = requirement.evidence_type === 'PHOTO'
  const unit = photo ? '張' : '份'
  const name = `${photo ? '照片' : '佐證'}${requirement.required ? '' : '（選填）'}`
  if (requirement.max_count === null)
    return `${name}至少 ${requirement.min_count} ${unit}`
  if (requirement.min_count === requirement.max_count)
    return `${name} ${requirement.min_count} ${unit}`
  return `${name} ${requirement.min_count} 至 ${requirement.max_count} ${unit}`
}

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
  // 本案已有的檢查表名稱（含停用）：同名不能再加，挑選時就標「已加入」。
  const [existing, setExisting] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<string[]>([])
  const [type, setType] = useState('all')
  const [query, setQuery] = useState('')
  const [preview, setPreview] = useState<string | null>(null)
  const [applied, setApplied] = useState<AppliedChecklist[]>([])
  const [failures, setFailures] = useState<
    { name: string; message: string; restore: boolean }[]
  >([])
  // 逾時的寫入不知道有沒有成功：不算成功也不算失敗，要重新載入核對。
  const [uncertainNames, setUncertainNames] = useState<string[]>([])
  // 非成員的範本管理者沒有專案頁框，頁首要自己說這是哪個專案（TPL-R23）。
  const [projectLabel, setProjectLabel] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)
  const [applyAttempt, setApplyAttempt] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [denied, setDenied] = useState(false)
  const [retry, setRetry] = useState(0)
  const base = `/projects/${encodeURIComponent(projectId)}/checklists`
  const fieldTypeLabels = {
    text: '文字',
    number: '數值',
    datetime: '日期與時間',
  } as const

  async function applySelected() {
    if (applying || selected.length === 0) return
    const chosen = rows.filter((row) => selected.includes(row.id))
    setApplying(true)
    setApplyAttempt((attempt) => attempt + 1)
    setApplied([])
    setFailures([])
    setUncertainNames([])
    const created: AppliedChecklist[] = []
    const failed: {
      row: TemplateOption
      message: string
      restore: boolean
    }[] = []
    const uncertain: TemplateOption[] = []
    const added: string[] = []
    for (const row of chosen) {
      try {
        created.push(
          ...(await checklistsApi.applyTemplate(projectId, {
            template_id: row.id,
          })),
        )
        added.push(nameKey(row.name))
      } catch (caught) {
        if (writeFailure(caught).uncertain) uncertain.push(row)
        else failed.push({ row, ...applyFailure(caught) })
      }
    }
    setApplied(created)
    setExisting((current) => new Set([...current, ...added]))
    setFailures(
      failed.map(({ row, message, restore }) => ({
        name: row.name,
        message,
        restore,
      })),
    )
    setUncertainNames(uncertain.map((row) => row.name))
    setSelected(
      [...failed.map((item) => item.row), ...uncertain].map((row) => row.id),
    )
    setApplying(false)
  }

  useEffect(() => {
    if (!standalone) return
    let active = true
    listAllProjects()
      .then((projects) => {
        const found = projects.find((project) => project.id === projectId)
        if (active)
          setProjectLabel(
            found ? `${found.project_code}｜${found.name}` : '專案',
          )
      })
      .catch(() => {
        if (active) setProjectLabel('專案')
      })
    return () => {
      active = false
    }
  }, [standalone, projectId])

  useEffect(() => {
    let active = true
    // 已有的檢查表名稱讀不到（例如非成員的範本管理者）就當作都沒有，
    // 同名時仍由後端擋下並說明。
    const names = loadChecklists(projectId).then(
      (items) => new Set(items.map((item) => nameKey(item.title))),
      () => new Set<string>(),
    )
    Promise.all([loadTemplates(projectId), names])
      .then(([items, taken]) => {
        if (!active) return
        setRows(items)
        setExisting(taken)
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
  // 與檢查表清單一樣依預設系統分組（示範頁「檢查表範本」也是），通用的排最後。
  const grouped = [...filtered].sort((a, b) =>
    (a.system?.name ?? '\uffff').localeCompare(
      b.system?.name ?? '\uffff',
      'zh-TW',
    ),
  )
  // 「全選」只選還能加入的：略過本案已有同名的，以及完整內容載入失敗的。
  const selectable = grouped.filter(
    (row) =>
      !existing.has(nameKey(row.name)) &&
      row.inspection_points !== null &&
      row.inspection_points !== undefined,
  )
  const alreadyAdded = grouped.filter((row) =>
    existing.has(nameKey(row.name)),
  ).length
  const columns: DataColumn<TemplateOption>[] = [
    ...(canApply
      ? [
          {
            key: 'select',
            label: '選取',
            card: 'action' as const,
            fit: true,
            // 整格都是勾選區：點格子任何位置都會切換（CSS 把 label 撐滿儲存格）。
            render: (row: TemplateOption) => (
              <label className="checklists-template-select">
                <input
                  type="checkbox"
                  aria-label={row.name}
                  disabled={
                    applying ||
                    existing.has(nameKey(row.name)) ||
                    row.inspection_points === null ||
                    row.inspection_points === undefined
                  }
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
            ),
          },
        ]
      : []),
    {
      key: 'name',
      label: '檢查表範本',
      card: 'title',
      render: (row) => (
        <>
          {row.name}
          {existing.has(nameKey(row.name)) && (
            <Tag className="checklists-template-added">已加入</Tag>
          )}
        </>
      ),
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
          {(row.inspection_points === null ||
            row.inspection_points === undefined) && (
            <Notice
              variant="warning"
              autoReveal={false}
              className="checklists-template-error"
            >
              完整內容載入失敗，請重新整理後再試。
            </Notice>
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
      <BackLink to={standalone ? '/templates' : base}>
        {standalone ? '返回範本管理' : '返回檢查表'}
      </BackLink>
      {standalone ? (
        <>
          <p className="text-note">{projectLabel ?? '載入專案…'}</p>
          {/* 沒有專案頁框時，這裡就是整頁唯一的 h1（F-O08）。 */}
          <PageHeader
            title="從檢查表範本挑選加入"
            description="先看內容，再勾選要加入的檢查表。加入後可在專案調整，不影響範本。"
          />
        </>
      ) : (
        <>
          <div className="project-page-heading">
            <h2>從檢查表範本挑選加入</h2>
          </div>
          <p className="text-note">
            先看內容，再勾選要加入的檢查表。加入後可在專案調整，不影響範本。
          </p>
        </>
      )}
      {!canApply && (
        <Notice variant="info" autoReveal={false}>
          {!standalone &&
          lifecycle !== 'ACTIVE' &&
          viewerPermissions.includes('project_inspection_item.edit')
            ? '專案目前不是進行中，不能加入檢查表。'
            : '你沒有修改此專案查核項目的權限。'}
        </Notice>
      )}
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
          {applied.length > 0 ||
          failures.length > 0 ||
          uncertainNames.length > 0 ? (
            <Notice
              variant={
                applied.length === 0 && uncertainNames.length === 0
                  ? 'error'
                  : failures.length > 0 || uncertainNames.length > 0
                    ? 'warning'
                    : 'success'
              }
              requestKey={`${applyAttempt}:${applied.length}:${failures.length}:${uncertainNames.length}`}
            >
              成功加入 {applied.length} 份，失敗 {failures.length} 份
              {uncertainNames.length > 0 &&
                `，還不確定 ${uncertainNames.length} 份`}
              。{failures.length > 0 && <> 失敗的保留勾選，原因如下：</>}
              {uncertainNames.length > 0 && (
                <>
                  這幾份等太久、不知道有沒有加入，已保留勾選；請先重新載入核對再決定：
                  {uncertainNames.join('、')}。
                  <Button onClick={() => navigate(base)}>
                    前往檢查表核對
                  </Button>
                </>
              )}
              {applied.length > 0 && ' 可直接編輯加入的檢查表。'}
            </Notice>
          ) : null}
          {failures.length > 0 && (
            <ul aria-label="沒加成的檢查表">
              {failures.map((item) => (
                <li key={item.name}>
                  <strong>{item.name}</strong>：{item.message}
                  {item.restore && (
                    <>
                      {' '}
                      <Link to={base}>去恢復</Link>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
          {applied.length > 0 && (
            <ul aria-label="已加入的檢查表">
              {applied.map((item) => (
                <li key={item.id}>
                  <Link to={`${base}/${encodeURIComponent(item.id)}`}>
                    編輯「{item.source_template_name}」
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {canApply && (
            <div className="checklists-select-all">
              <Button
                disabled={applying || selectable.length === 0}
                onClick={() =>
                  setSelected((current) => [
                    ...new Set([...current, ...selectable.map((r) => r.id)]),
                  ])
                }
              >
                全選目前篩選結果（{selectable.length} 份）
              </Button>
              {alreadyAdded > 0 && (
                <span className="text-note">
                  已加入的 {alreadyAdded} 份不會選取。
                </span>
              )}
            </div>
          )}
          {selected.length > 0 && (
            <div className="checklists-selection">
              <Notice
                variant="info"
                autoReveal={false}
                className="checklists-selection-count"
              >
                已選 {selected.length} 份。
              </Notice>
              <Button variant="text" onClick={() => setSelected([])}>
                清除選取
              </Button>
            </div>
          )}
          <DataTable
            label="檢查表範本"
            rows={grouped}
            columns={columns}
            rowKey={(row) => row.id}
            rowClassName={(row) =>
              selected.includes(row.id) ? 'checklists-row-selected' : ''
            }
            groupHeader={(row, index) =>
              index === 0 ||
              row.system?.name !== grouped[index - 1].system?.name ? (
                <h3>{row.system?.name ?? '不限系統（通用）'}</h3>
              ) : null
            }
            emptyState={
              <EmptyState
                kind={rows.length ? 'filtered' : 'empty'}
                subject="檢查表範本"
              />
            }
            renderDetail={(row) =>
              preview === row.id ? (
                <div
                  id={`template-preview-${row.id}`}
                  className="template-preview"
                >
                  {row.inspection_points == null ? (
                    <p>完整內容載入失敗，請重新整理後再試。</p>
                  ) : (
                    <>
                      <p className="template-preview-intro">
                        {row.instruction?.trim() || '沒有補充說明。'}
                      </p>
                      <ol className="template-preview-list">
                        {row.inspection_points.map((point) => {
                          const standard = formatTemplateStandard(point)
                          return (
                            <li key={point.id}>
                              <span className="template-preview-title">
                                {point.title}
                              </span>
                              <span className="template-preview-meta">
                                {point.instruction && (
                                  <span>{point.instruction}</span>
                                )}
                                {standard && <span>標準：{standard}</span>}
                                {point.measurement_fields.map((field) => (
                                  <span key={field.id}>
                                    實測欄：{field.name}（
                                    {fieldTypeLabels[field.field_type]}
                                    {field.unit ? `，${field.unit}` : ''}，
                                    {field.required ? '必填' : '選填'}
                                    {field.time_role
                                      ? `，${field.time_role === 'START' ? '起始' : '結束'}`
                                      : ''}
                                    ）
                                  </span>
                                ))}
                                {point.evidence_requirements.map(
                                  (requirement) => (
                                    <span key={requirement.id}>
                                      {formatEvidence(requirement)}
                                    </span>
                                  ),
                                )}
                              </span>
                            </li>
                          )
                        })}
                      </ol>
                    </>
                  )}
                </div>
              ) : null
            }
          />
          {canApply && selected.length > 0 && (
            <BottomBar
              aria-label="加入檢查表範本"
              aria-busy={applying || undefined}
              desktopSticky
            >
              <Button onClick={() => navigate(base)}>返回檢查表</Button>
              <Button
                variant="primary"
                disabled={applying}
                onClick={() => void applySelected()}
              >
                {applying ? '正在加入…' : `加入 ${selected.length} 份檢查表`}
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
