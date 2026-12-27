import { originFromState, storedProjectOrigin } from './projectOrigin'
import {
  ProjectLifecycleBadge,
  ProjectReadonlyNotice,
  type ProjectLifecycleState,
} from '../../projects/lifecycle'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Link, useLocation } from 'react-router'

import { ROUTES } from '../../routes'
import { PAGE_TITLES, PROJECT_TAB_LABELS } from '../../terms'

import './ProjectSectionShell.css'

// SHT-R89：頁籤依序為概況、查驗單、檢查表、報告、成員。
const SECTIONS = [
  { id: 'home', label: PROJECT_TAB_LABELS.home, route: ROUTES.projectHome },
  {
    id: 'sheets',
    label: PROJECT_TAB_LABELS.sheets,
    route: ROUTES.projectProgress,
  },
  {
    id: 'checklists',
    label: PROJECT_TAB_LABELS.checklists,
    route: ROUTES.projectItems,
  },
  {
    id: 'reports',
    label: PROJECT_TAB_LABELS.reports,
    route: ROUTES.projectReports,
  },
  {
    id: 'members',
    label: PROJECT_TAB_LABELS.members,
    route: ROUTES.projectMembers,
  },
] as const

type TabId = (typeof SECTIONS)[number]['id']

const SECTION_PERMISSIONS: Record<TabId, string[]> = {
  home: [],
  // ADM-R17：所有專案成員都能讀取名冊，管理操作由頁面另行控管。
  members: [],
  // 列表允許專案成員讀取；修改與套用範本仍由各自權限把關。
  checklists: [],
  sheets: ['inspection_task.read'],
  reports: ['inspection_result.read'],
}

/**
 * 不是頁籤的區段歸到哪個頁籤底下，並可多一層麵包屑：
 * 位置與批次管理放在概況內「管理」。
 */
const SECTION_PARENT: Record<
  Exclude<ProjectSection, TabId>,
  { tab: TabId; crumb: string }
> = {
  zones: { tab: 'home', crumb: PAGE_TITLES.projectZones + '管理' },
  batches: { tab: 'home', crumb: '批次管理' },
}

/** 區段所屬的頁籤 id。 */
export function tabOfSection(section: ProjectSection): TabId {
  return section in SECTION_PARENT
    ? SECTION_PARENT[section as keyof typeof SECTION_PARENT].tab
    : (section as TabId)
}

/** 依 ADM-R17 限定專案首頁與正式區段的路由識別字。 */
export type ProjectSection = TabId | 'zones' | 'batches'

const LifecycleChangeContext = createContext<
  (state: ProjectLifecycleState) => void
>(() => {})

/** DOM-R94：後端明確回報生命週期變動時，同步外殼與目前子頁的唯讀狀態。 */
export function useProjectLifecycleChange() {
  return useContext(LifecycleChangeContext)
}

const ProjectCodeContext = createContext<string | null>(null)
const ReportPrintCountContext = createContext<
  (count: number | undefined) => void
>(() => {})

/** 寫入後只發布重讀的摘要份數，不從當頁報告推算專案總數。 */
export function useReportPrintCountChange() {
  return useContext(ReportPrintCountContext)
}
/** 區段殼載入的專案狀態；測試可直接提供，不必掛完整外殼。 */
export const ProjectLifecycleContext =
  createContext<ProjectLifecycleState>('ACTIVE')

/** 子頁共用外殼狀態，不因 Admin 的角色例外重新打開寫入入口。 */
export function useProjectLifecycleState(): ProjectLifecycleState {
  return useContext(ProjectLifecycleContext)
}

/**
 * 子頁（例如檢查表編輯頁）在麵包屑最後多一層自己的名稱：頁籤名稱變成連結，
 * 最後一層是這個名稱（「專案 / 檢查表 / 吊架施工檢查表」）。離開頁面就清掉。
 */
const ProjectLeafCrumbContext = createContext<(label: string | null) => void>(
  () => undefined,
)

/** 設定麵包屑最後一層；傳 null 或離開頁面時移除。 */
export function useProjectLeafCrumb(label: string | null) {
  const setLeaf = useContext(ProjectLeafCrumbContext)
  useEffect(() => {
    setLeaf(label)
    return () => setLeaf(null)
  }, [label, setLeaf])
}

/** 讓專案區段沿用外殼已載入的代號，不追加權限或 API 讀取。 */
export function useProjectCode(): string | null {
  return useContext(ProjectCodeContext)
}

const ProjectBreadcrumbContext = createContext<
  ((label: string | null) => void) | null
>(null)

/** 由區段頁提供已讀取的名稱；換頁與卸載時只清理自己的麵包屑。 */
export function useProjectBreadcrumbLabel(label: string | null): void {
  const publish = useContext(ProjectBreadcrumbContext)
  useEffect(() => {
    publish?.(label)
    return () => publish?.(null)
  }, [label, publish])
}

/**
 * 依 ADM-R17 篩選專案區段入口並提供共用頁面外殼。
 * 無對應讀取權限的入口不顯示；實際存取仍由區段 API 驗證。
 */
export default function ProjectSectionShell({
  project,
  projectId,
  activeSection,
  viewerPermissions,
  backTo,
  backLabel,
  backState,
  readonlyAction,
  pageCrumb,
  printReadyCount,
  children,
}: {
  project: {
    project_code: string
    name: string
    lifecycle_state?: ProjectLifecycleState
  } | null
  projectId: string
  activeSection: ProjectSection
  viewerPermissions: string[]
  backTo?: string
  backLabel?: string
  backState?: unknown
  /** 結案／封存說明條內的恢復捷徑，只有首頁且有管理權者提供。 */
  readonlyAction?: ReactNode
  /** 概況內子頁的當前頁名，保留所屬頁籤的返回入口。 */
  pageCrumb?: string
  /** RPT-R46：份數只取後端摘要。 */
  printReadyCount?: number
  children: ReactNode
}) {
  const location = useLocation()
  const [observedPrintCount, setObservedPrintCount] = useState<{
    projectId: string
    count: number | undefined
    key: string
  } | null>(null)
  const publishPrintCount = useCallback(
    (count: number | undefined) => {
      setObservedPrintCount({ projectId, count, key: location.key })
    },
    [projectId, location.key],
  )
  const effectivePrintCount =
    observedPrintCount?.projectId === projectId &&
    observedPrintCount.key === location.key
      ? observedPrintCount.count
      : printReadyCount
  const [observedLifecycle, setObservedLifecycle] = useState<{
    projectId: string
    state: ProjectLifecycleState
  } | null>(null)
  const lifecycle =
    observedLifecycle?.projectId === projectId
      ? observedLifecycle.state
      : (project?.lifecycle_state ?? 'ACTIVE')
  const [leafCrumb, setLeafCrumb] = useState<string | null>(null)
  const [breadcrumb, setBreadcrumb] = useState<{
    key: string
    label: string
  } | null>(null)
  const publishBreadcrumb = useCallback(
    (label: string | null) => {
      setBreadcrumb((current) => {
        if (!label) return current?.key === location.key ? null : current
        if (current?.key === location.key && current.label === label) {
          return current
        }
        return { key: location.key, label }
      })
    },
    [location.key],
  )
  const navigationRef = useRef<HTMLElement>(null)
  const routeState = location.state as {
    highlightedItemIds?: unknown
    highlightSource?: unknown
  } | null
  // 進入來源按專案記住：專案內任何頁面換頁、深層返回都不必各自帶 state。
  const origin =
    originFromState(location.state) ?? storedProjectOrigin(projectId)
  const fromConsole = origin?.returnTo === ROUTES.dashboardIndex.path
  const sectionBackTo = fromConsole
    ? ROUTES.dashboardIndex.path + (origin?.consoleSearch ?? '')
    : origin?.returnTo === ROUTES.projectListManage.path
      ? ROUTES.projectListManage.path
      : ROUTES.adminProjects.path
  const sectionBackLabel = fromConsole
    ? '全部專案'
    : sectionBackTo === ROUTES.projectListManage.path
      ? '專案管理'
      : '我的專案'
  const sectionBackState =
    sectionBackTo === ROUTES.projectListManage.path && origin?.returnQuery
      ? { projectQuery: origin.returnQuery }
      : undefined
  const highlightedItemIds = Array.isArray(routeState?.highlightedItemIds)
    ? routeState.highlightedItemIds.filter(
        (id): id is string => typeof id === 'string',
      )
    : []
  const activeTab = tabOfSection(activeSection)
  const currentSection =
    SECTIONS.find((section) => section.id === activeTab) ?? SECTIONS[0]
  const subCrumb =
    pageCrumb ??
    (breadcrumb?.key === location.key ? breadcrumb.label : null) ??
    (activeSection in SECTION_PARENT
      ? SECTION_PARENT[activeSection as keyof typeof SECTION_PARENT].crumb
      : leafCrumb)

  // 窄螢幕頁籤可橫向滑動：換頁後把目前頁籤捲進可見範圍，只動頁籤列
  // 自己的 scrollLeft，不讓整個頁面跟著捲。
  useEffect(() => {
    const nav = navigationRef.current
    const tab = nav?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!nav || !tab) return
    const margin = 8
    const left = tab.offsetLeft
    const right = left + tab.offsetWidth
    if (left < nav.scrollLeft + margin) {
      nav.scrollLeft = Math.max(0, left - margin)
    } else if (right > nav.scrollLeft + nav.clientWidth - margin) {
      nav.scrollLeft = right - nav.clientWidth + margin
    }
  }, [activeTab, location.key])

  const navigation = (
    <nav
      aria-label="專案區段"
      className="project-section-nav"
      ref={navigationRef}
    >
      {SECTIONS.filter(
        (section) =>
          SECTION_PERMISSIONS[section.id].length === 0 ||
          SECTION_PERMISSIONS[section.id].some((permission) =>
            viewerPermissions.includes(permission),
          ),
      ).map((section) => (
        <Link
          aria-current={activeTab === section.id ? 'page' : undefined}
          key={section.id}
          state={
            section.id === 'checklists' && highlightedItemIds.length > 0
              ? {
                  highlightedItemIds,
                  // 標亮文字依來源（剛新增／剛套用），切分頁後不能掉。
                  ...(routeState?.highlightSource === 'created'
                    ? { highlightSource: 'created' }
                    : {}),
                }
              : undefined
          }
          to={section.route.path.replace(':projectId', projectId)}
        >
          {section.label}
          {section.id === 'reports' && (effectivePrintCount ?? 0) > 0 && (
            <span>（{effectivePrintCount} 份可列印）</span>
          )}
        </Link>
      ))}
    </nav>
  )

  return (
    <ProjectLeafCrumbContext.Provider value={setLeafCrumb}>
      <ProjectLifecycleContext.Provider value={lifecycle}>
        <ProjectCodeContext.Provider value={project?.project_code ?? null}>
          <div className="project-home-layout">
            <header className="project-home-header">
              <nav aria-label="麵包屑" className="project-breadcrumbs">
                <ol>
                  <li>
                    <Link
                      state={backState ?? sectionBackState}
                      to={backTo ?? sectionBackTo}
                    >
                      {backLabel?.replace(/^返回/, '') ?? sectionBackLabel}
                    </Link>
                  </li>
                  <li>
                    <Link
                      to={ROUTES.projectHome.path.replace(
                        ':projectId',
                        projectId,
                      )}
                    >
                      {project?.project_code ?? '專案'}
                    </Link>
                  </li>
                  {subCrumb ? (
                    <>
                      <li>
                        <Link
                          to={currentSection.route.path.replace(
                            ':projectId',
                            projectId,
                          )}
                        >
                          {currentSection.label}
                        </Link>
                      </li>
                      <li>
                        <span aria-current="page">{subCrumb}</span>
                      </li>
                    </>
                  ) : (
                    <li>
                      <span aria-current="page">{currentSection.label}</span>
                    </li>
                  )}
                </ol>
              </nav>
              {/* 標題與狀態徽章同列，放不下才整個徽章換行並靠左。 */}
              <div className="project-home-title-row">
                <h1>
                  {project ? (
                    <>
                      <span className="project-title-code">
                        {`${project.project_code}｜`}
                      </span>
                      <span className="project-title-name">
                        {project.name}
                      </span>
                    </>
                  ) : (
                    '專案'
                  )}
                </h1>
                {project && <ProjectLifecycleBadge state={lifecycle} />}
              </div>
              <ProjectReadonlyNotice
                action={readonlyAction}
                autoReveal={false}
                state={lifecycle}
              />
            </header>
            <div className="project-section-tabs">{navigation}</div>
            <div className="project-home-body">
              <div className="project-section-content">
                <LifecycleChangeContext.Provider
                  value={(state) => setObservedLifecycle({ projectId, state })}
                >
                  <ProjectBreadcrumbContext.Provider value={publishBreadcrumb}>
                    <ReportPrintCountContext.Provider
                      value={publishPrintCount}
                    >
                      {children}
                    </ReportPrintCountContext.Provider>
                  </ProjectBreadcrumbContext.Provider>
                </LifecycleChangeContext.Provider>
              </div>
            </div>
          </div>
        </ProjectCodeContext.Provider>
      </ProjectLifecycleContext.Provider>
    </ProjectLeafCrumbContext.Provider>
  )
}
