import { Button } from '../../../components'
import { Notice } from '../../../ui/Notice'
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
          <Notice autoReveal={false} variant="error">
            {usersCatalogState.error}
          </Notice>
          <Button onClick={onReloadUsers} type="button">
            重新載入帳號目錄
          </Button>
        </>
      )}
      {permissionsCatalogState.status === 'error' && (
        <>
          <Notice autoReveal={false} variant="error">
            {permissionsCatalogState.error}
          </Notice>
          <Button onClick={onReloadPermissions} type="button">
            重新載入權限目錄
          </Button>
        </>
      )}
    </>
  )
}
