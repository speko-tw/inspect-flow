import { useEffect, useState } from 'react'
import { useParams } from 'react-router'
import { Button } from '../../../components/Button'
import { Notice } from '../../../ui/Notice'
import { installSheetsMockFromEnv, sheetsMockControls } from '../../../sheets'
import AccessDeniedPage from '../../../components/layout/AccessDeniedPage'
import { canAccessRoute, ROUTES } from '../../../routes'
import { useCurrentUser } from '../../../auth/useCurrentUser'
import AppHeader, { memberNavItems } from '../../../layout/AppHeader'
import SheetResultsRoute from './SheetResultsRoute'
import '../../field-redesign.css'

// 只在未初始化時啟用 T1 mock，首次從清單進入也不能重設已開始的單。
const ready = sheetsMockControls()
  ? Promise.resolve()
  : installSheetsMockFromEnv()

/** 路由接點只提供現場外殼，清單與單頁仍由 T31 負責。 */
export default function SheetResultsPage({
  embedded = false,
}: {
  embedded?: boolean
}) {
  const { id } = useParams()
  const { user } = useCurrentUser()
  const [initialized, setInitialized] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    ready.then(
      () => {
        if (active) setInitialized(true)
      },
      () => {
        if (active) setFailed(true)
      },
    )
    return () => {
      active = false
    }
  }, [])
  const content = !canAccessRoute(user, ROUTES.fieldTasks) ? (
    <AccessDeniedPage headingLevel={2} />
  ) : failed ? (
    <Notice variant="error">
      查驗資料初始化失敗。
      <Button onClick={() => window.location.reload()}>重新載入</Button>
    </Notice>
  ) : !initialized ? (
    <p role="status">正在載入查驗資料…</p>
  ) : (
    id && <SheetResultsRoute key={id} taskId={id} />
  )
  if (embedded) return <>{content}</>
  return (
    <>
      <AppHeader
        navItems={memberNavItems(user)}
        user={user}
        navLabel={user.is_admin ? '管理功能' : '我的功能'}
      />
      <div className="field-shell field-redesign">
        <main>{content}</main>
      </div>
    </>
  )
}
