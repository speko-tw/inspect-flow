import { useEffect, useState } from 'react'
import { useParams } from 'react-router'
import { Button } from '../../components/Button'
import { BackLink } from '../../layout/BackLink'
import { fieldApi, type FieldSheetDetail } from '../../sheets'
import { Notice } from '../../ui/Notice'
import { fetchFieldWorkflowPermissions } from '../api'
import { SheetOfficePhotos } from './SheetOfficePhotos'

/** 內業編修只從應用程式路由載入，避免現場清單下載內業模組。 */
export default function FieldSheetOfficePage() {
  const { id = '' } = useParams()
  return <OfficeContent key={id} id={id} />
}

function OfficeContent({ id }: { id: string }) {
  const [loaded, setLoaded] = useState<{
    sheet: FieldSheetDetail
    codes: string[]
  } | null>(null)
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    void fieldApi
      .get(id)
      .then(async (sheet) => {
        const permissions = await fetchFieldWorkflowPermissions(
          sheet.project_id,
        )
        if (active)
          setLoaded({
            sheet,
            codes: permissions.viewer_permission_codes ?? [],
          })
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [id, retry])
  return (
    <section>
      <BackLink to={`/sheets/${encodeURIComponent(id)}/photos`}>
        返回現場照片
      </BackLink>
      <h1>內業照片編修與原圖對照</h1>
      {failed ? (
        <Notice variant="error">
          無法讀取內業照片，請重新載入。
          <Button
            onClick={() => {
              setFailed(false)
              setRetry((n) => n + 1)
            }}
          >
            重新載入
          </Button>
        </Notice>
      ) : loaded ? (
        <SheetOfficePhotos sheet={loaded.sheet} codes={loaded.codes} />
      ) : (
        <Notice>正在讀取內業照片…</Notice>
      )}
    </section>
  )
}
