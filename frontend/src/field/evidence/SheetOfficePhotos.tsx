import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { OfficeEvidencePage } from '../../admin/evidence/OfficeEvidencePage'
import type { FieldSheetDetail } from '../../sheets'
import { Notice } from '../../ui/Notice'
import { fetchCoverage } from './evidenceApi'
import type { Coverage } from './types'

/** 從真實照片覆蓋資料取得項目群組，不從新單的檢查項目猜舊群組。 */
export function SheetOfficePhotos({
  sheet,
  codes,
}: {
  sheet: FieldSheetDetail
  codes: string[]
}) {
  const [coverage, setCoverage] = useState<Coverage | null>(null)
  const [error, setError] = useState(false)
  const allowed = codes.includes('evidence.manage')
  const path = `/sheets/${encodeURIComponent(sheet.id)}/photos`
  useEffect(() => {
    if (!allowed) return
    let active = true
    fetchCoverage(sheet.id)
      .then((value) => {
        if (active) setCoverage(value)
      })
      .catch(() => {
        if (active) setError(true)
      })
    return () => {
      active = false
    }
  }, [allowed, sheet.id])
  if (!allowed)
    return (
      <>
        <Notice variant="error">你沒有內業照片編修權限。</Notice>
        <Link to={path}>返回現場照片</Link>
      </>
    )
  if (!coverage)
    return (
      <>
        <Notice variant={error ? 'error' : 'info'}>
          {error ? '無法讀取照片項目，請重新載入。' : '正在讀取照片項目…'}
        </Notice>
        <Link to={path}>返回現場照片</Link>
      </>
    )
  const canEdit =
    sheet.project_lifecycle_state === 'ACTIVE' &&
    (sheet.status === 'IN_PROGRESS' || sheet.status === 'COMPLETED')
  return (
    <OfficeEvidencePage
      projectId={sheet.project_id}
      taskId={sheet.id}
      taskName={sheet.name}
      backPath={path}
      items={coverage.items.map((item) => ({
        id: item.item_id,
        current_snapshot: { title: item.title },
      }))}
      canEdit={canEdit}
      canDelete={canEdit && sheet.status === 'IN_PROGRESS'}
      canReadHistory={codes.includes('evidence.read_history')}
      taskStatus={sheet.status === 'DRAFT' ? 'PENDING' : sheet.status}
      planArchived={false}
    />
  )
}
