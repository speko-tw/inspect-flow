import { Link } from 'react-router'

import { useCurrentUser } from '../auth/useCurrentUser'
import { canAccessRoute, ROUTES, type ProductRoute } from '../routes'

import './PeopleCompanyTabs.css'

/** 「人員與公司」區段的三個子頁；名稱沿用 UDS 導覽詞庫。 */
export type PeopleCompanySection = 'people' | 'companies' | 'roles'

const TABS: {
  id: PeopleCompanySection
  label: string
  route: ProductRoute
  to: string
}[] = [
  {
    id: 'people',
    label: '人員',
    route: ROUTES.adminPeople,
    to: ROUTES.adminPeople.path.replace('/:personId?', ''),
  },
  {
    id: 'companies',
    label: '公司',
    route: ROUTES.adminCompanies,
    to: ROUTES.adminCompanies.path,
  },
  {
    id: 'roles',
    label: '專案角色',
    route: ROUTES.adminRoles,
    to: ROUTES.adminRoles.path,
  },
]

/**
 * 人員、公司、專案角色三頁共用的區段頁籤。
 *
 * 顯示規則與各頁的路由權限相同（`canAccessRoute`），不另寫一份
 * 角色判斷：專案角色與公司只給 Admin，被委派管理人員者只會看到
 * 「人員」。只剩一個頁籤時切換沒有意義，整條不渲染。
 * 詳情與新增頁也算在所屬區段，所以人員詳情時「人員」仍是目前頁籤。
 *
 * @param active 目前所在的區段。
 * @param peopleTo 「人員」頁籤的目標；人員頁要保留搜尋條件時傳入。
 */
export function PeopleCompanyTabs({
  active,
  peopleTo,
}: {
  active: PeopleCompanySection
  peopleTo?: string
}) {
  const { user } = useCurrentUser()
  const visible = TABS.filter((tab) => canAccessRoute(user, tab.route))
  if (visible.length < 2) return null
  return (
    <nav aria-label="人員與公司管理" className="people-company-tabs">
      {visible.map((tab) => (
        <Link
          aria-current={tab.id === active ? 'page' : undefined}
          key={tab.id}
          to={tab.id === 'people' && peopleTo ? peopleTo : tab.to}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  )
}
