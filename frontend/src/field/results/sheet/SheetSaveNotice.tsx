import { useEffect, useState } from 'react'
import { useLocation } from 'react-router'
import { fieldApi } from '../../../sheets'
import { Notice } from '../../../ui/Notice'
import { useUploadCounts } from '../../uploadQueue/UploadQueueProvider'
import { remaining } from './answer'

/** SHT-R72、R98：回清單後仍追蹤佇列；傳完才顯示已暫存。 */
export function SheetSaveNotice() {
  const location = useLocation()
  const saved = (
    location.state as {
      sheetSaved?: {
        id: string
        name: string
        remaining: number
      }
    } | null
  )?.sheetSaved
  const counts = useUploadCounts(saved?.id)
  const pending = counts.pending + counts.uploading + counts.failed
  const [latestRemaining, setLatestRemaining] = useState<{
    id: string
    count: number
  } | null>(null)
  const savedId = saved?.id
  useEffect(() => {
    if (!savedId) return
    let active = true
    void fieldApi
      .get(savedId)
      .then((sheet) => {
        if (active)
          setLatestRemaining({ id: savedId, count: remaining(sheet) })
      })
      .catch(() => {
        /* 暫存回應已確認，清單可暫時使用該次完整數。 */
      })
    return () => {
      active = false
    }
  }, [savedId, pending])
  if (!saved || !/^\/sheets\/?$/.test(location.pathname)) return null
  const left =
    latestRemaining?.id === saved.id ? latestRemaining.count : saved.remaining
  return (
    <Notice autoReveal={false} variant={pending ? 'warning' : 'info'}>
      {pending > 0
        ? `還有 ${pending} 張照片未上傳，還要補 ${left} 項。`
        : `${saved.name} 已暫存，還要補 ${left} 項。`}
      {counts.failed > 0 && ' 有照片傳不上去，請開啟查驗單重送。'}
    </Notice>
  )
}
