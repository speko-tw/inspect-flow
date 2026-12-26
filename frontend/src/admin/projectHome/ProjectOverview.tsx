import { Link } from 'react-router'

import {
  BottomBar,
  Card,
  CountCards,
  DataTable,
  EmptyState,
  NoBreak,
  StatusLine,
} from '../../components'
import type { DataColumn } from '../../components/DataTable'
import type { WorkflowSummary as SheetsSummary } from '../../sheets'
import { canOpenSheet } from './permissions'
import type { WorkflowSummary } from './api'

type ProgressRow = SheetsSummary['matrix']['rows'][number]
type ProgressCell =
  (SheetsSummary['matrix']['totals']['all'] & { draft?: number | null }) | null

const TYPES = [
  { key: 'INTAKE', label: '進料' },
  { key: 'BUILD', label: '施工' },
  { key: 'TEST', label: '測試' },
] as const

/** SHT-R83：概況只傳遞篩選，數字與完成判定一律取摘要。 */
export function sheetListPath(
  projectId: string,
  filters: Record<string, string>,
): string {
  return `/projects/${projectId}/sheets?${new URLSearchParams(filters)}`
}

/** R84：草稿另列，只有草稿的格子不能顯示成 0/0。 */
function ProgressValue({
  cell,
  showPending = false,
}: {
  cell: ProgressCell
  showPending?: boolean
}) {
  if (!cell || (cell.total === 0 && !(cell.draft ?? 0))) return <>—</>
  return (
    <span className="overview-progress-value">
      {cell.total > 0 && (
        <span className="overview-progress-main">
          <NoBreak>
            {cell.done}/{cell.total}
          </NoBreak>
        </span>
      )}
      <span className="overview-progress-meta">
        {cell.deficiency_open > 0 && (
          <span className="overview-defects">
            <NoBreak>
              {showPending ? '缺失待處理' : '缺失'} {cell.deficiency_open}
            </NoBreak>
          </span>
        )}
        {(cell.draft ?? 0) > 0 && (
          <small>
            <NoBreak>草稿 {cell.draft}</NoBreak>
          </small>
        )}
      </span>
    </span>
  )
}

/** 讓輔助閱讀器在格子入口也能讀到張數與草稿，不只聽到系統名稱。 */
function progressLabel(cell: ProgressCell): string {
  if (!cell) return '沒有查驗單'
  const parts =
    cell.total > 0 ? [`${cell.total} 張裡完成 ${cell.done} 張`] : []
  if (cell.deficiency_open > 0) parts.push(`缺失 ${cell.deficiency_open} 張`)
  if ((cell.draft ?? 0) > 0) parts.push(`草稿 ${cell.draft} 張`)
  return parts.join('，')
}

/** 使用既有 DataTable 組合草稿格與手機三格，不更動共用元件。 */
function OverviewMatrix({
  matrix,
  projectId,
}: {
  matrix: SheetsSummary['matrix']
  projectId: string
}) {
  const columns: DataColumn<ProgressRow>[] = [
    { key: 'system', label: '系統', render: (row) => row.system },
    ...TYPES.map(({ key, label }) => ({
      key,
      label,
      render: (row: ProgressRow) =>
        row.cells[key] ? (
          <Link
            to={sheetListPath(projectId, {
              inspection_type: key,
              system_name: row.system,
            })}
            aria-label={`${row.system} ${label}：${progressLabel(row.cells[key])}`}
          >
            <ProgressValue cell={row.cells[key]} showPending />
          </Link>
        ) : (
          <>—</>
        ),
    })),
    {
      key: 'total',
      label: '合計',
      render: (row) => {
        const cells = Object.values(row.cells).filter((cell) => cell !== null)
        if (!cells.length) return <>—</>
        return (
          <ProgressValue
            cell={cells.reduce(
              (sum, cell) => ({
                done: sum.done + cell.done,
                total: sum.total + cell.total,
                deficiency_open: sum.deficiency_open + cell.deficiency_open,
                draft: (sum.draft ?? 0) + (cell.draft ?? 0),
              }),
              { done: 0, total: 0, deficiency_open: 0, draft: 0 },
            )}
          />
        )
      },
    },
  ]
  return (
    <section aria-labelledby="overview-matrix-heading">
      <h3 id="overview-matrix-heading">系統與類型進度</h3>
      <p id="overview-matrix-hint" className="muted-text">
        格子寫法：「6/8」＝8 張裡完成 6 張（完成張數／全部張數）；
        紅字是有缺失的張數；點格子看那一類。
      </p>
      <DataTable
        className="overview-matrix"
        label="系統與類型進度"
        describedBy="overview-matrix-hint"
        rows={matrix.rows}
        columns={columns}
        rowKey={(row) => row.system}
        emptyState={<EmptyState kind="empty" subject="查驗單" />}
      />
      <dl className="overview-totals" aria-label="各類型合計">
        {TYPES.map(({ key, label }) => (
          <div key={key}>
            <dt>{label}合計</dt>
            <dd>
              <ProgressValue cell={matrix.totals[key]} />
            </dd>
          </div>
        ))}
        <div>
          <dt>全部合計</dt>
          <dd>
            <ProgressValue cell={matrix.totals.all} />
          </dd>
        </div>
      </dl>
    </section>
  )
}

/** SHT-R84～R85：五卡、矩陣、報告及空專案三步沿用摘要的可見範圍。 */
export default function ProjectOverview({
  summary,
  projectId,
}: {
  summary: WorkflowSummary
  projectId: string
}) {
  const base = `/projects/${projectId}`
  const codes = summary.viewer_permission_codes
  const active = (summary.project.lifecycle_state ?? 'ACTIVE') === 'ACTIVE'
  const canCreate = canOpenSheet(codes, summary.project.lifecycle_state)
  const { cards, matrix, onboarding, reports } = summary
  const empty =
    onboarding && !onboarding.has_checklists && !onboarding.has_sheets
  const firstIncomplete = !onboarding
    ? null
    : !onboarding.has_members
      ? 0
      : !onboarding.has_checklists
        ? 1
        : 2
  const newSheet = (
    <Link className="btn btn-primary" to={`${base}/sheets/new`}>
      ＋ 開查驗單
    </Link>
  )
  return (
    <>
      <div className="project-page-heading">
        <h2 id="project-home-heading">概況</h2>
        {canCreate && !empty && (
          <div className="overview-desktop-action">{newSheet}</div>
        )}
      </div>
      {summary.task_counts_visible && matrix && cards && !empty && (
        <StatusLine
          now={
            `共 ${matrix.totals.all.total} 張查驗單，` +
            `${matrix.totals.all.done} 張完成；` +
            `${cards.deficiency_open} 張有缺失，等處置。`
          }
          next={
            cards.deficiency_open > 0
              ? '按「缺失待處理」處理不符合'
              : cards.reportable > 0
                ? '按「可出報告」做成報告'
                : '等現場填寫'
          }
        />
      )}
      <nav className="overview-management" aria-label="專案管理">
        {summary.project.lifecycle_state !== 'ARCHIVED' &&
          (summary.can_update_companies ??
            codes.includes('project.update')) && (
            <Link
              className="btn"
              state={{ returnTo: base }}
              to={`${base}/edit`}
            >
              {active ? '修改專案' : '修改相關公司'}
            </Link>
          )}
        {active && codes.includes('project_zone.manage') && (
          <Link className="btn" to={`${base}/zones`}>
            位置管理
          </Link>
        )}
        {active && codes.includes('inspection_task.create') && (
          <Link className="btn" to={`${base}/batches`}>
            批次管理
          </Link>
        )}
        {summary.can_view_intake_quantities && (
          <Link className="btn" to={`${base}/intake-quantities`}>
            進貨數量統計
          </Link>
        )}
      </nav>
      {empty ? (
        <section aria-labelledby="overview-start-heading">
          <h3 id="overview-start-heading">開始使用</h3>
          <p>
            這個專案還沒有檢查表，也還沒有查驗單。
            先加入成員，再準備檢查表，最後開第一張查驗單。
          </p>
          <ol className="overview-onboarding">
            <li
              data-complete={onboarding.has_members || undefined}
              aria-current={firstIncomplete === 0 ? 'step' : undefined}
            >
              <span>{onboarding.has_members ? '已加入成員' : '加入成員'}</span>
              {firstIncomplete === 0 && (
                <small className="overview-current-label">目前這一步</small>
              )}
              <p className="overview-step-hint">
                先把現場與內業的人加進專案。
              </p>
              <Link className="btn" to={`${base}/members`}>
                到成員頁
              </Link>
            </li>
            <li aria-current={firstIncomplete === 1 ? 'step' : undefined}>
              <span>準備檢查表</span>
              {firstIncomplete === 1 && (
                <small className="overview-current-label">目前這一步</small>
              )}
              <p className="overview-step-hint">從範本庫挑，或自己建。</p>
              <Link className="btn" to={`${base}/checklists`}>
                準備檢查表
              </Link>
            </li>
            <li aria-current={firstIncomplete === 2 ? 'step' : undefined}>
              <span>開第一張查驗單</span>
              {firstIncomplete === 2 && (
                <small className="overview-current-label">目前這一步</small>
              )}
              <p className="overview-step-hint">
                選檢查表、填分項名稱與位置，派給現場。
              </p>
              {canCreate ? (
                <Link
                  className="btn btn-primary overview-first-sheet"
                  to={`${base}/sheets/new`}
                >
                  ＋ 開第一張查驗單
                </Link>
              ) : (
                <p>請專案工程師或專案經理開單。</p>
              )}
            </li>
          </ol>
        </section>
      ) : summary.task_counts_visible && cards && matrix ? (
        <>
          <CountCards
            label="專案進度摘要"
            items={[
              {
                key: 'waiting',
                label: '現場待填',
                count: cards.waiting,
                to: sheetListPath(projectId, { view: 'PENDING' }),
              },
              {
                key: 'deficiency',
                label: '缺失待處理',
                count: cards.deficiency_open,
                tone: 'danger',
                to: sheetListPath(projectId, { view: 'DEFICIENCY_OPEN' }),
              },
              {
                key: 'reportable',
                label: '可出報告',
                count: cards.reportable,
                to: sheetListPath(projectId, {
                  view: 'COMPLETED',
                  in_report: 'NONE',
                }),
              },
              {
                key: 'mine',
                label: '我派的未完成',
                count: cards.dispatched_by_me_open,
                to: sheetListPath(projectId, { dispatched_by_me: 'true' }),
              },
              {
                key: 'overdue',
                label: '逾期',
                count: cards.overdue,
                tone: 'danger',
                to: sheetListPath(projectId, { view: 'OVERDUE' }),
              },
            ]}
          />
          <OverviewMatrix matrix={matrix} projectId={projectId} />
        </>
      ) : (
        <p>目前無法查看查驗單進度，請向專案經理確認權限。</p>
      )}
      {!empty && reports && codes.includes('inspection_result.read') && (
        <section aria-labelledby="overview-reports">
          <Card className="overview-reports">
            <div className="overview-report-heading">
              <h3 id="overview-reports">報告</h3>
              <Link className="btn" to={`${base}/reports`}>
                前往報告
              </Link>
            </div>
            <div>
              {reports.pending_issue !== null && (
                <p>
                  待核發 <NoBreak>{reports.pending_issue} 份</NoBreak>
                </p>
              )}
              <p>
                已核發 <NoBreak>{reports.issued} 份</NoBreak>，可查看
              </p>
              <p>
                最近核發：
                {reports.latest ? (
                  <>
                    <NoBreak>{reports.latest.number}</NoBreak>（
                    <NoBreak>
                      {new Date(reports.latest.issued_at).toLocaleDateString(
                        'sv-SE',
                        { timeZone: 'Asia/Taipei' },
                      )}
                    </NoBreak>
                    ）
                  </>
                ) : (
                  '尚未核發報告'
                )}
              </p>
            </div>
          </Card>
        </section>
      )}
      {canCreate && (
        <BottomBar className="overview-mobile-action" aria-label="開查驗單">
          <Link className="btn btn-primary" to={`${base}/sheets/new`}>
            {empty ? '＋ 開第一張查驗單' : '＋ 開查驗單'}
          </Link>
        </BottomBar>
      )}
    </>
  )
}
