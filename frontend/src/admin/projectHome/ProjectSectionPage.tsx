import type { ProjectLifecycleState } from '../../projects/lifecycle'
import { Notice } from '../../ui/Notice'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, Navigate, useParams } from 'react-router'

import { landingPath } from '../../auth/landing'
import { useCurrentUser } from '../../auth/useCurrentUser'
import { isForbidden, isNotFound } from '../../http'
import { managementErrorMessage } from '../api'
import { ProjectNotFound } from '../../RouteNotFound'
import ProjectItemLinks from '../projectItems/ProjectItemLinks'
import ProjectZonesPage from '../planning/ProjectZonesPage'
import ProjectDetailPage from '../projects/ProjectDetailPage'
import ProjectSectionShell, {
  type ProjectSection,
} from './ProjectSectionShell'
import { useWorkflowSummary } from './WorkflowSummaryProvider'
import { canOpenSheet, canViewIndoorSections } from './permissions'
import ProjectDeniedPage from './ProjectDeniedPage'
import ProgressPage from '../progress/ProgressPage'
import ReportPreviewPage from '../reports/ReportPreviewPage'
import { ROUTES, routePath } from '../../routes'
import { PAGE_TITLES, TERMS } from '../../terms'

const SECTION_TITLES: Record<Exclude<ProjectSection, 'home'>, string> = {
  members: PAGE_TITLES.projectMembers,
  checklists: PAGE_TITLES.projectItems,
  zones: PAGE_TITLES.projectZones,
  planning: PAGE_TITLES.projectPlanning,
  sheets: PAGE_TITLES.projectProgress,
  reports: PAGE_TITLES.projectReports,
}

/**
 * 依 ADM-R17、ADM-R18 載入正式區段與有效權限。
 * 純現場使用者導回權限落點；403 顯示無權限頁，專案 id 格式不對
 * 或不存在（404／422）顯示找不到頁（ADM-R25）。
 */
export default function ProjectSectionPage({
  section,
  children,
}: {
  section: Exclude<ProjectSection, 'home'>
  children?:
    | ReactNode
    | ((viewerPermissions: string[], canApplyTemplates: boolean) => ReactNode)
}) {
  const { projectId = '' } = useParams()
  const { user } = useCurrentUser()
  const { loadSectionSummary } = useWorkflowSummary()
  const [retry, setRetry] = useState(0)
  const [retryScope, setRetryScope] = useState('')
  const manualPending = useRef('')
  const [result, setResult] = useState<{
    projectId: string
    project: {
      project_code: string
      name: string
      lifecycle_state?: ProjectLifecycleState
    }
    viewerPermissions: string[]
    canApplyTemplates: boolean
    printReadyCount?: number
    canViewIndoor: boolean
    error?: string
    denied?: boolean
    notFound?: boolean
  } | null>(null)

  useEffect(() => {
    setRetryScope(
      manualPending.current === `${projectId}:${section}`
        ? `${projectId}:${section}`
        : '',
    )
    manualPending.current = ''
    let active = true
    loadSectionSummary(projectId)
      .then((summary) => {
        if (active) {
          setResult({
            projectId,
            printReadyCount: summary.reports?.print_ready,
            canViewIndoor: canViewIndoorSections(summary),
            viewerPermissions: summary.viewer_permission_codes,
            canApplyTemplates: summary.can_apply_templates,
            project: {
              project_code: summary.project.project_code,
              name: summary.project.name,
              lifecycle_state: summary.project.lifecycle_state,
            },
          })
        }
      })
      .catch((caught: unknown) => {
        if (active) {
          setResult({
            projectId,
            canViewIndoor: false,
            project: { project_code: '', name: '' },
            viewerPermissions: [],
            canApplyTemplates: false,
            denied: isForbidden(caught),
            notFound: isNotFound(caught),
            error: managementErrorMessage(caught),
          })
        }
      })
    return () => {
      active = false
    }
  }, [loadSectionSummary, projectId, retry, section])

  const currentResult = result?.projectId === projectId ? result : null
  if (currentResult && !currentResult.canViewIndoor && !currentResult.error) {
    return <Navigate replace to={landingPath(user)} />
  }
  if (currentResult?.error) {
    if (currentResult.denied) return <ProjectDeniedPage />
    if (currentResult.notFound) return <ProjectNotFound />
    return (
      <Notice
        variant="error"
        autoReveal={retryScope === `${projectId}:${section}`}
        requestKey={retry}
      >
        {currentResult.error}{' '}
        <button
          type="button"
          onClick={() => {
            setResult(null)
            manualPending.current = `${projectId}:${section}`
            setRetry((value) => value + 1)
          }}
        >
          重新載入
        </button>
      </Notice>
    )
  }
  if (!currentResult) {
    return <p role="status">正在確認專案權限…</p>
  }
  if (
    section === 'sheets' &&
    !currentResult.viewerPermissions.includes('inspection_task.read')
  ) {
    return <ProjectDeniedPage headingLevel={2} />
  }
  if (
    section === 'reports' &&
    !currentResult.viewerPermissions.includes('inspection_result.read')
  ) {
    return <ProjectDeniedPage headingLevel={2} />
  }

  const childContent =
    typeof children === 'function'
      ? children(
          currentResult.viewerPermissions,
          currentResult.canApplyTemplates,
        )
      : children
  let content = childContent ?? <p>正在確認專案權限…</p>
  if (!children && currentResult.canViewIndoor) {
    if (section === 'members') {
      content = <ProjectDetailPage />
    } else if (section === 'checklists') {
      content = (
        <ProjectItemLinks
          projectId={projectId}
          viewerPermissions={currentResult.viewerPermissions}
        />
      )
    } else if (section === 'zones') {
      // 分區是正式專案區段；由專屬頁管理，避免和計畫頁重複提供 CRUD。
      content = (
        <ProjectZonesPage
          viewerPermissions={currentResult.viewerPermissions}
        />
      )
    } else if (section === 'sheets') {
      content = (
        <>
          {/* 【暫存程式】T24 的「開查驗單」頁取代前，開單仍走現有的計畫與任務頁；
              由 T6（改占位頁）與 T24 移除這個連結。 */}
          {currentResult.viewerPermissions.includes(
            'inspection_task.read',
          ) && (
            <p className="project-section-actions">
              {/* 主按鈕只給能開單、專案又進行中的人；其他人仍要能走到計畫頁
                  看結果與照片，所以改成次要連結，文字照實寫。 */}
              {canOpenSheet(
                currentResult.viewerPermissions,
                currentResult.project.lifecycle_state,
              ) ? (
                <Link
                  className="btn btn-primary"
                  to={routePath(ROUTES.projectPlanning, { projectId })}
                >
                  ＋ {TERMS.open}
                </Link>
              ) : (
                <Link
                  className="btn"
                  to={routePath(ROUTES.projectPlanning, { projectId })}
                >
                  查看查核計畫
                </Link>
              )}
            </p>
          )}
          <ProgressPage viewerPermissions={currentResult.viewerPermissions} />
        </>
      )
    } else if (section === 'reports') {
      content = (
        <ReportPreviewPage
          canGenerate={currentResult.viewerPermissions.includes(
            'report.generate',
          )}
          key={projectId}
        />
      )
    } else {
      content = (
        <section aria-labelledby="project-section-heading">
          <h2 id="project-section-heading">{SECTION_TITLES[section]}</h2>
          <p>此區段內容會在後續任務提供。</p>
        </section>
      )
    }
  }

  return (
    <ProjectSectionShell
      activeSection={section}
      printReadyCount={currentResult.printReadyCount}
      project={currentResult.project}
      projectId={projectId}
      viewerPermissions={currentResult.viewerPermissions}
    >
      {content}
    </ProjectSectionShell>
  )
}
