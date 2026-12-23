import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'

import { PAGE_TITLES } from '../../terms'
import {
  UnsavedLeaveBox,
  useUnsavedNavigationGuard,
} from '../../ui/navigation'
import UsersPage from '../UsersPage'
import { invitationSummary } from '../InvitationPanel'
import type { InvitationInfo } from '../api'
import { PeopleCompanyTabs } from '../PeopleCompanyTabs'
import { useCurrentUser } from '../../auth/useCurrentUser'
import { isResourceId } from '../../resourceId'
import RouteNotFound from '../../RouteNotFound'
import { canManagePeople, routePath, ROUTES } from '../../routes'
import { BackLink } from '../../layout/BackLink'
import { Notice } from '../../ui/Notice'
import { deletionNotice } from '../deletionNotice'
import TemporaryPassword from '../TemporaryPassword'
import AccessDeniedPage from '../../components/layout/AccessDeniedPage'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { PeopleCreateForm } from './PeopleCreateForm'
import { PeopleCreatedCompletion } from './PeopleCreatedCompletion'
import type { UserDeleteResponse } from '../lifecycleApi'
import './PeoplePage.css'

/**
 * 網址中的帳號編號解碼；壞掉的百分比編碼（如 `%E0%A4%A`）會讓
 * decodeURIComponent 丟例外，改回傳原字串，後續 isResourceId 會
 * 擋下並顯示「找不到這個帳號」，不讓整頁崩潰（ADM-R25，#713）。
 */
function decodePersonId(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

type CreationResult = {
  id: string
  username: string
  /** 郵件啟用時走邀請，沒有臨時密碼（AUT-R46）。 */
  temporary_password: string | null
  invitation?: InvitationInfo | null
  name_zh: string | null
}

const CreationContext = createContext<{
  created: CreationResult | null
  setCreated: (result: CreationResult | null) => void
} | null>(null)

/** ADM-R56、ADM-R15、AUT-R36：一次性密碼只存記憶體，離頁清除。 */
export function AccountCreationProvider({
  children,
}: {
  children: ReactNode
}) {
  const location = useLocation()
  const [created, setCreated] = useState<CreationResult | null>(null)
  const [previousPath, setPreviousPath] = useState(location.pathname)
  if (previousPath !== location.pathname) {
    setPreviousPath(location.pathname)
    if (
      created &&
      location.pathname !==
        routePath(ROUTES.adminPeople, {
          personId: created.id,
        })
    )
      setCreated(null)
  }
  return (
    <CreationContext value={{ created, setCreated }}>
      {children}
    </CreationContext>
  )
}

/** ADM-R56：帳號路由重置草稿；一次性密碼不進入歷史或儲存。 */
export function PeoplePage(props: {
  onTemporaryPassword: (
    username: string,
    password: string,
    source?: 'created' | 'reset' | 'invitation',
    displayName?: string,
  ) => void
}) {
  const location = useLocation()
  const result = useContext(CreationContext)
  if (!result) throw new Error('PeoplePage requires AccountCreationProvider')
  return (
    <PeopleRoute
      key={location.pathname}
      {...props}
      created={
        result.created &&
        location.pathname.replace(/\/$/, '') ===
          routePath(ROUTES.adminPeople, { personId: result.created.id })
          ? result.created
          : null
      }
      onCreated={(created) => result.setCreated(created)}
    />
  )
}

/** ADM-R56：清單、詳情與新增各用自己的網址及頁內草稿。 */
function PeopleRoute({
  onTemporaryPassword,
  created,
  onCreated,
}: {
  created: CreationResult | null
  onCreated: (result: CreationResult | null) => void
  onTemporaryPassword: (
    username: string,
    password: string,
    source?: 'created' | 'reset' | 'invitation',
    displayName?: string,
  ) => void
}) {
  const location = useLocation()
  const navigate = useNavigate()
  const { user } = useCurrentUser()
  const [searchParams, setSearchParams] = useSearchParams()
  const [createFormDirty, setCreateFormDirty] = useState(false)
  const [userFormsDirty, setUserFormsDirty] = useState(false)
  const [joinedProjectsRevision, setJoinedProjectsRevision] = useState(0)
  const [accountMissing, setAccountMissing] = useState(false)
  const [companyOptionsForbidden, setCompanyOptionsForbidden] = useState(false)
  const denyCreate = useCallback(() => setCompanyOptionsForbidden(true), [])
  const pageGuard = useUnsavedNavigationGuard(
    // 邀請模式沒有要抄的密碼，不需要離頁提醒（ADM-R15）。
    createFormDirty || userFormsDirty || Boolean(created?.temporary_password),
    created?.temporary_password
      ? '臨時密碼抄下了嗎？離開後就無法再查看。'
      : '有尚未儲存的變更。確定要離開嗎？',
  )
  const pathname = location.pathname.replace(/\/$/, '')
  const detailMatch = pathname.match(
    new RegExp(
      `^${ROUTES.adminPeople.path.replace('/:personId?', '')}/([^/]+)$`,
    ),
  )
  const isCreateRoute = pathname.toLowerCase() === ROUTES.adminAccountNew.path
  const personId =
    !isCreateRoute && detailMatch ? decodePersonId(detailMatch[1]) : null
  const createFormOpen = canManagePeople(user) && isCreateRoute
  const query = searchParams.get('q') ?? ''
  const companyId = searchParams.get('company_id') ?? ''
  const requestedActiveFilter = searchParams.get('is_active')
  const activeFilter = requestedActiveFilter === 'false' ? 'false' : 'true'
  const withoutProjects = searchParams.get('without_projects') === 'true'
  const listSearch = searchParams.toString()
  const listPath = `/accounts${listSearch ? `?${listSearch}` : ''}`
  const [managementNotice, setManagementNotice] = useState(() => {
    const value = (location.state as { managementNotice?: unknown } | null)
      ?.managementNotice
    return typeof value === 'string' ? value : ''
  })
  const consumedNoticeKey = useRef<string | null>(null)

  useEffect(() => {
    const state = location.state as Record<string, unknown> | null
    if (!state || !Object.hasOwn(state, 'managementNotice')) return
    if (consumedNoticeKey.current === location.key) return
    consumedNoticeKey.current = location.key
    const rest = { ...state }
    delete rest.managementNotice
    navigate(location.pathname + location.search + location.hash, {
      replace: true,
      state: Object.keys(rest).length ? rest : null,
    })
  }, [
    location.hash,
    location.key,
    location.pathname,
    location.search,
    location.state,
    navigate,
  ])

  function updateQuery(nextQuery: string) {
    const next = new URLSearchParams(searchParams)
    if (nextQuery.trim()) next.set('q', nextQuery.trim())
    else next.delete('q')
    setSearchParams(next, { replace: true })
  }

  function updateFilter(key: string, value: string) {
    const next = new URLSearchParams(searchParams)
    if (value) next.set(key, value)
    else next.delete(key)
    if (key === 'is_active' && !value) next.set('is_active', 'true')
    next.delete('cursor')
    setSearchParams(next)
  }

  useEffect(() => {
    if (personId || createFormOpen) return
    if (
      requestedActiveFilter === 'true' ||
      requestedActiveFilter === 'false'
    ) {
      return
    }
    const next = new URLSearchParams(searchParams)
    next.set('is_active', 'true')
    next.delete('cursor')
    // 補預設篩選只是正規化網址；必須帶回原 state，否則從變更密碼等頁
    // 導來的 `notice` 會在清單載入前後隨機消失。
    setSearchParams(next, { replace: true, state: location.state })
  }, [
    createFormOpen,
    location.state,
    personId,
    requestedActiveFilter,
    searchParams,
    setSearchParams,
  ])

  // ADM-R56：系統管理員或人員管理者才可新增，直接網址同樣檢查。
  if (isCreateRoute && !canManagePeople(user)) {
    return <AccessDeniedPage message="你沒有新增人員的權限。" />
  }
  // ADM-R25：解碼後的特製編號不得直接拼入 API 路徑。
  if (accountMissing || (personId && !isResourceId(personId))) {
    return (
      <section className="admin-page">
        <RouteNotFound
          message="網址可能輸入錯誤，或這個帳號已不存在。"
          title="找不到這個帳號"
        />
      </section>
    )
  }
  if (companyOptionsForbidden) {
    return <AccessDeniedPage message="你沒有新增人員的權限。" />
  }

  return (
    <section
      aria-labelledby={personId ? 'person-basic-heading' : 'people-heading'}
      className="admin-page"
    >
      {created?.temporary_password && pageGuard.pending ? (
        <ConfirmBox
          cancelLabel="留在此頁"
          confirmLabel="離開此頁"
          onCancel={pageGuard.stay}
          onConfirm={pageGuard.leave}
          title="臨時密碼抄下了嗎？"
        >
          <p>離開後就無法再次查看臨時密碼。</p>
          <p>忘了抄也沒關係，可以在人員頁按「重設臨時密碼」重新產生。</p>
        </ConfirmBox>
      ) : (
        <UnsavedLeaveBox guard={pageGuard} />
      )}
      <PeopleCompanyTabs active="people" peopleTo={listPath} />
      {!personId && managementNotice && (
        <Notice focusResult>{managementNotice}</Notice>
      )}
      {!personId && (
        <div className="people-page-heading">
          <div>
            <h1 id="people-heading">
              {createFormOpen ? PAGE_TITLES.personNew : '人員與公司'}
            </h1>
            <p>
              {createFormOpen
                ? '建立人員帳號並設定基本聯絡資料。'
                : '管理人員帳號與公司資料。'}
            </p>
          </div>
          {!createFormOpen && canManagePeople(user) && (
            <Link
              className="btn btn-primary"
              to={{
                pathname: ROUTES.adminAccountNew.path,
                search: location.search,
              }}
            >
              {PAGE_TITLES.personNew}
            </Link>
          )}
        </div>
      )}
      {personId || createFormOpen ? (
        <BackLink to={listPath}>返回人員清單</BackLink>
      ) : null}
      {created && (
        <section aria-label="新增完成" className="account-created-result">
          <Notice focusResult variant="info">
            <h2>已新增人員：{created.name_zh || created.username}</h2>
          </Notice>
          <p>帳號：{created.username}</p>
          {created.temporary_password ? (
            <>
              <div className="notice notice-warning" role="status">
                請複製這組密碼交給{created.name_zh || created.username}。
                {/* 吃掉 JSX 換行空白，避免全形句號後多出半形空白。 */}
                {''}
                對方第一次登入時必須改成自己的密碼。這組密碼只顯示這一次，離開這頁後就無法再查看。
              </div>
              <TemporaryPassword password={created.temporary_password} />
            </>
          ) : created.invitation?.failure_category === 'rate_limited' ? (
            <Notice variant="info" autoReveal={false}>
              {invitationSummary(created.invitation)}
            </Notice>
          ) : (
            <Notice variant="info" autoReveal={false}>
              已排入寄送邀請信給{created.name_zh || created.username}
              。本人點信中連結自己設定密碼後即可登入；你看不到密碼或連結。收不到信時，可到人員頁重寄邀請，或改用臨時密碼。
            </Notice>
          )}
          <PeopleCreatedCompletion
            created={created}
            onJoined={() =>
              setJoinedProjectsRevision((revision) => revision + 1)
            }
          />
          <p>
            <Link to={ROUTES.adminAccountNew.path}>再新增一個帳號</Link>
          </p>
        </section>
      )}
      {!createFormOpen ? (
        <UsersPage
          // 篩選改變時重設清單；搜尋由子元件套用，避免重掛失焦。
          key={JSON.stringify([
            personId ?? 'list',
            companyId,
            activeFilter,
            withoutProjects,
          ])}
          detailUserId={personId}
          projectsRevision={joinedProjectsRevision}
          initialQuery={query}
          externalNavigationGuard
          onDirtyChange={setUserFormsDirty}
          onNotFound={setAccountMissing}
          onQueryApplied={updateQuery}
          onFilterChange={updateFilter}
          listFilters={{
            company_id: companyId || undefined,
            is_active: activeFilter === 'true',
            without_projects: withoutProjects || undefined,
          }}
          onTemporaryPassword={onTemporaryPassword}
          onDeleted={(result: UserDeleteResponse) => {
            onCreated(null)
            setCreateFormDirty(false)
            setUserFormsDirty(false)
            const params = new URLSearchParams(location.search)
            params.delete('cursor')
            const destination = `/accounts${params.toString() ? `?${params.toString()}` : ''}`
            const notice = deletionNotice('user', result)
            setManagementNotice(notice)
            pageGuard.allowNavigation(() =>
              navigate(destination, {
                replace: true,
                state: { managementNotice: notice },
              }),
            )
          }}
        />
      ) : null}
      {createFormOpen && (
        <>
          <Notice className="account-create-guidance" variant="info">
            新人尚未取得專案內容權限，需加入專案才能查看專案內容。郵件啟用時，完成新增後系統會寄邀請信給本人；郵件未啟用時，會顯示一次性臨時密碼。
          </Notice>
          <PeopleCreateForm
            onCancel={() => navigate(listPath, { replace: true })}
            onDirtyChange={setCreateFormDirty}
            onForbidden={denyCreate}
            onCreated={(createdUser) => {
              onCreated(createdUser)
              pageGuard.allowNavigation(() =>
                navigate(
                  {
                    pathname: routePath(ROUTES.adminPeople, {
                      personId: createdUser.id,
                    }),
                    search: location.search,
                  },
                  { replace: true },
                ),
              )
            }}
          />
        </>
      )}
    </section>
  )
}

export default PeoplePage
