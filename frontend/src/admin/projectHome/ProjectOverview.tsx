import { Link } from 'react-router'

import { ROUTES, routePath } from '../../routes'

import {
  BottomBar,
  Card,
  CountCards,
  Badge,
  ProgressMatrix,
  NoBreak,
  StatusLine,
} from '../../components'
import type { WorkflowSummary as SheetsSummary } from '../../sheets'
import { canOpenSheet } from './permissions'
import type { WorkflowSummary } from './api'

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
  return (
    `${routePath(ROUTES.projectProgress, { projectId })}?` +
    new URLSearchParams(filters)
  )
}

/**
 * 行政一眼看得出今天要處理什麼：依輕重緩急列出最多兩項，數字就是下面卡片上的
 * 數字（同一份摘要），點卡片進同一份清單（原則 9）。
 */
export function todayNext(cards: NonNullable<SheetsSummary['cards']>): string {
  const todo: [number, string][] = [
    [cards.deficiency_open, '缺失待處理'],
    [cards.overdue, '逾期'],
    [cards.reportable, '可出報告'],
    [cards.waiting, '現場待填'],
  ]
  const top = todo.filter(([count]) => count > 0).slice(0, 2)
  return top.length === 0
    ? '等現場填寫'
    : `今天先處理 ${top.map(([count, label]) => `${count} 張${label}`).join('、')}`
}

/** SHT-R84：共用矩陣保留草稿並沿用摘要提供的完成數。 */
function OverviewMatrix({
  matrix,
  projectId,
}: {
  matrix: SheetsSummary['matrix']
  projectId: string
}) {
  return (
    <section aria-labelledby="overview-matrix-heading">
      <h3 id="overview-matrix-heading">進度</h3>
      <p className="muted-text">
        「6/8」＝8 張裡完成 6 張；紅字是缺失張數；點格子看那一類。
      </p>
      <ProgressMatrix
        label="系統與類型進度"
        columns={TYPES}
        rows={matrix.rows.map((row) => ({
          key: row.system,
          label: row.system,
          cells: Object.fromEntries(
            TYPES.map(({ key }) => {
              const cell = row.cells[key]
              return [
                key,
                cell &&
                (cell.total > 0 ||
                  (cell.draft ?? 0) > 0 ||
                  cell.deficiency_open > 0)
                  ? {
                      done: cell.done,
                      total: cell.total,
                      defects: cell.deficiency_open,
                      draft: cell.draft,
                    }
                  : undefined,
              ]
            }),
          ),
        }))}
        cellTo={(row, column) =>
          sheetListPath(projectId, {
            inspection_type: column.key,
            system_name: row.key,
          })
        }
      />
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
  const params = { projectId }
  const base = routePath(ROUTES.projectHome, params)
  const newSheetPath = routePath(ROUTES.projectSheetNew, params)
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
    <Link className="btn btn-primary" to={newSheetPath}>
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
            (summary.draft_count &&
            summary.viewer_permission_codes?.includes('inspection_task.create')
              ? `另有 ${summary.draft_count} 張草稿；`
              : '') +
            `${matrix.totals.all.done} 張完成；` +
            `${cards.deficiency_open} 張有缺失，等處置。`
          }
          next={todayNext(cards)}
        />
      )}
      <nav className="overview-management" aria-label="專案管理">
        {summary.project.lifecycle_state !== 'ARCHIVED' &&
          (summary.can_update_companies ??
            codes.includes('project.update')) && (
            <Link
              className="btn"
              state={{ returnTo: base }}
              to={routePath(ROUTES.projectEdit, params)}
            >
              {active ? '修改專案' : '修改相關公司'}
            </Link>
          )}
        {active && codes.includes('project_zone.manage') && (
          <Link className="btn" to={routePath(ROUTES.projectZones, params)}>
            位置管理
          </Link>
        )}
        {active && codes.includes('inspection_task.create') && (
          <Link className="btn" to={routePath(ROUTES.projectBatches, params)}>
            批次管理
          </Link>
        )}
        {summary.can_view_intake_quantities && (
          <Link
            className="btn"
            to={routePath(ROUTES.projectIntakeQuantities, params)}
          >
            進貨數量統計
          </Link>
        )}
      </nav>
      {!active && onboarding && !onboarding.has_sheets ? (
        <p>
          這個專案已
          {summary.project.lifecycle_state === 'CLOSED' ? '結案' : '封存'}
          ，沒有查驗單。
        </p>
      ) : empty ? (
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
              <Link
                className="btn"
                to={routePath(ROUTES.projectMembers, params)}
              >
                到成員頁
              </Link>
            </li>
            <li aria-current={firstIncomplete === 1 ? 'step' : undefined}>
              <span>準備檢查表</span>
              {firstIncomplete === 1 && (
                <small className="overview-current-label">目前這一步</small>
              )}
              <p className="overview-step-hint">從範本庫挑，或自己建。</p>
              <Link
                className="btn"
                to={routePath(ROUTES.projectItems, params)}
              >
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
                  to={newSheetPath}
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
                label: '可出報告（含有缺失的單）',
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
              <Link
                className="btn"
                to={routePath(ROUTES.projectReports, params)}
              >
                前往報告
              </Link>
            </div>
            <div className="overview-report-status">
              {reports.pending_issue !== null && (
                <Badge variant="warning">
                  待核發 <NoBreak>{reports.pending_issue} 份</NoBreak>
                </Badge>
              )}
              <Badge variant="success">
                已核發 <NoBreak>{reports.issued} 份</NoBreak>，可查看
              </Badge>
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
          <Link className="btn btn-primary" to={newSheetPath}>
            {empty ? '＋ 開第一張查驗單' : '＋ 開查驗單'}
          </Link>
        </BottomBar>
      )}
    </>
  )
}
