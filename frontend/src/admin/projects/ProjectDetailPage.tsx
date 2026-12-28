import { BottomBar } from '../../components'
import {
  Link,
  useLocation,
  useMatch,
  useNavigate,
  useParams,
} from 'react-router'

import AccessDeniedPage from '../../components/layout/AccessDeniedPage'

import { BackLink } from '../../layout/BackLink'

import { Notice } from '../../ui/Notice'
import { UnsavedLeaveBox } from '../../ui/navigation'

import { isResourceId } from '../../resourceId'

import './ProjectMembers.css'
import './ProjectDetailPage.css'
import './ProjectCards.css'

import { useProjectDetailPageModel } from './ProjectDetailPageModel'
import { renderMemberList } from './ProjectDetailPageList'
import { renderMemberAdd } from './ProjectDetailPageAdd'
import { renderMemberTransfer } from './ProjectDetailPageTransfer'
import { renderMemberEdit } from './ProjectDetailPageEdit'
/** 依 ADM-R52 按路由呈現成員清單、加入表單或角色編輯表單。 */
export default function ProjectDetailPage() {
  const { projectId = '', userId = '' } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const isAddPage = useMatch('/projects/:projectId/members/new') !== null
  const isEditPage =
    useMatch('/projects/:projectId/members/:userId/edit') !== null
  const mode = isAddPage ? 'add' : isEditPage ? 'edit' : 'list'
  const memberListPath = `/projects/${encodeURIComponent(projectId)}/members`
  const returnTo = memberReturnPath(
    projectId,
    (location.state as { returnTo?: unknown } | null)?.returnTo,
  )
  const routeState = location.state as {
    returnTo?: unknown
    projectListReturnTo?: unknown
  } | null
  const projectListReturnTo =
    routeState?.projectListReturnTo ?? routeState?.returnTo
  // 換專案時整頁重來，不沿用上一個專案的候選與角色。
  return (
    <ProjectMembersSection
      key={projectId}
      mode={mode}
      memberListPath={memberListPath}
      navigate={navigate}
      projectId={projectId}
      projectListReturnTo={projectListReturnTo}
      returnTo={returnTo}
      userId={userId}
    />
  )
}

function memberReturnPath(projectId: string, value: unknown): string {
  // ADM-R52：只允許站內成員清單或有效帳號詳情，避免越權／外站導向。
  const listPath = `/projects/${encodeURIComponent(projectId)}/members`
  if (value === listPath) return listPath
  const accountMatch =
    typeof value === 'string' && /^\/accounts\/([^/?#]+)$/.exec(value)
  if (accountMatch && isResourceId(accountMatch[1])) {
    return `/accounts/${encodeURIComponent(accountMatch[1])}`
  }
  return listPath
}

/**
 * 專案成員區段：加入成員、修改角色、移出與批次指派（ADM-R20～
 * ADM-R22、ADM-R13）。
 *
 * 所有成員可讀名冊；只有管理者取得角色與候選資料並看到管理操作。
 */
function ProjectMembersSection({
  mode,
  memberListPath,
  navigate,
  projectId,
  projectListReturnTo,
  returnTo,
  userId,
}: {
  mode: 'list' | 'add' | 'edit'
  memberListPath: string
  navigate: ReturnType<typeof useNavigate>
  projectId: string
  projectListReturnTo: unknown
  returnTo: string
  userId: string
}) {
  const model = useProjectDetailPageModel({
    mode,
    memberListPath,
    navigate,
    projectId,
    projectListReturnTo,
    returnTo,
    userId,
  })
  const {
    currentUser,
    isAdmin,
    projectState,
    membersState,
    rolesState,
    manualReloadProject,
    manualReloadRequest,
    notice,
    editing,
    leaveGuard,
    setRemoving,
    canManage,
    clearMessages,
    routeMember,
    reload,
    projectInfo,
    managers,
  } = model
  // 專案不存在：整頁只顯示找不到，其餘區塊都沒有意義。
  const missing = [membersState, projectState].find(
    (state) => state.status === 'failed' && state.notFound,
  )
  if (missing?.status === 'failed') {
    return (
      <section
        className="project-members-page"
        aria-labelledby="project-heading"
      >
        <h2 id="project-heading">成員</h2>
        <p role="alert">{missing.message}</p>
      </section>
    )
  }
  // 非管理者可讀名冊；角色 API 的 403 不應遮蔽名冊或顯示管理錯誤。
  if (
    (membersState.status === 'failed' && membersState.forbidden) ||
    (membersState.status === 'ready' && mode !== 'list' && !canManage) ||
    (mode === 'edit' &&
      !!routeMember &&
      !isAdmin &&
      (routeMember.role_id === 'manager' ||
        routeMember.user_id === currentUser.id))
  ) {
    return <AccessDeniedPage headingLevel={2} />
  }

  // 先等名冊確認頁面權限，再顯示候選與角色載入狀態。
  if (
    membersState.status === 'loading' ||
    (membersState.status === 'ready' &&
      mode !== 'list' &&
      rolesState.status === 'loading')
  ) {
    return (
      <section
        className="project-members-page"
        aria-labelledby="project-heading"
      >
        <h2 id="project-heading">成員</h2>
        <p>載入中…</p>
      </section>
    )
  }

  if (mode !== 'list' && membersState.status === 'failed') {
    return (
      <section
        className="project-members-page"
        aria-labelledby="project-heading"
      >
        <BackLink to={memberListPath}>返回成員清單</BackLink>
        <h2 id="project-heading">
          {mode === 'add' ? '加入成員' : '修改成員角色'}
        </h2>
        <Notice
          variant="error"
          autoReveal={manualReloadProject === projectId}
          requestKey={manualReloadRequest}
        >
          無法載入成員：{membersState.message}
        </Notice>
        <button className="btn" onClick={() => reload(true)} type="button">
          重新載入
        </button>
      </section>
    )
  }

  if (mode === 'edit' && !editing) {
    return !routeMember ? (
      <section
        className="project-members-page"
        aria-labelledby="project-heading"
      >
        <BackLink to={memberListPath}>返回成員清單</BackLink>
        <h2 id="project-heading">修改成員角色</h2>
        <p role="alert">找不到這位專案成員。</p>
      </section>
    ) : (
      <p role="status">載入中…</p>
    )
  }

  if (mode === 'edit' && editing) {
    return renderMemberEdit(model)
  }

  return (
    <section
      className="project-members-page"
      aria-labelledby="project-heading"
    >
      {mode === 'add' ? (
        <BackLink to={memberListPath}>返回成員清單</BackLink>
      ) : null}
      <div className="project-page-heading">
        <div className="member-page-title">
          <h2 id="project-heading">{mode === 'add' ? '加入成員' : '成員'}</h2>
          {mode === 'list' && membersState.status === 'ready' && (
            <span className="field-hint">{model.members.length} 位成員</span>
          )}
        </div>
        {mode === 'list' && canManage ? (
          <BottomBar
            className="member-create-action"
            aria-label="成員名冊操作"
          >
            <Link
              className={`btn member-add-link ${
                model.removing ? 'btn-secondary' : 'btn-primary'
              }`}
              onClick={() => {
                clearMessages()
                setRemoving(null)
              }}
              to={`${memberListPath}/new`}
            >
              加入成員
            </Link>
          </BottomBar>
        ) : null}
      </div>

      {notice && <Notice focusResult>{notice}</Notice>}

      <UnsavedLeaveBox guard={leaveGuard} />
      {canManage && mode === 'list' && rolesState.status === 'failed' ? (
        <div className="member-load-error">
          <Notice
            variant="error"
            autoReveal={manualReloadProject === projectId}
            requestKey={manualReloadRequest}
            id="member-roles-load-error"
          >
            無法載入角色：{rolesState.message}
          </Notice>
          <button className="btn" onClick={() => reload(true)} type="button">
            重新載入
          </button>
        </div>
      ) : null}
      {mode === 'add' ? <>{renderMemberAdd(model)}</> : null}

      {mode === 'list' && renderMemberList(model)}
      {mode === 'list' &&
        canManage &&
        managers.length > 0 &&
        renderMemberTransfer(model)}
      {mode === 'list' && projectInfo && (
        <p className="field-hint">
          業主／委託單位 {projectInfo.client_name}；工程地點{' '}
          {projectInfo.site_location}
        </p>
      )}
    </section>
  )
}
