import { Button } from '../../../components'
import type { CatalogState } from './useAccountCatalogs'

/** 帳號與權限目錄載入失敗時，就近顯示原因與重新載入按鈕。 */
export function CatalogLoadErrors({
  usersCatalogState,
  permissionsCatalogState,
  onReloadUsers,
  onReloadPermissions,
}: {
  usersCatalogState: CatalogState
  permissionsCatalogState: CatalogState
  onReloadUsers: () => void
  onReloadPermissions: () => void
}) {
  return (
    <>
      {usersCatalogState.status === 'error' && (
        <>
          <p role="alert">{usersCatalogState.error}</p>
          <Button onClick={onReloadUsers}>重新載入帳號目錄</Button>
        </>
      )}
      {permissionsCatalogState.status === 'error' && (
        <>
          <p role="alert">{permissionsCatalogState.error}</p>
          <Button onClick={onReloadPermissions}>重新載入權限目錄</Button>
        </>
      )}
    </>
  )
}
