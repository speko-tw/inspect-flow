import { useEffect, useState } from 'react'
import {
  DeficienciesTab,
  type DeficienciesTabProps,
} from '../../../deficiencies'
import type { InitialPhoto } from '../../../deficiencies/types'
import { listOfficePhotos, officeImageUrl } from '../../evidence/api'

/** 一頁 100 張；單張查驗單的照片不會多到需要超過這個頁數上限。 */
const MAX_PAGES = 20

/**
 * 內業「缺失與處置」分頁：載入這張單的有效照片，交給共用的缺失卡直接顯示
 * 初查縮圖（和現場一樣），不要叫人去照片分頁找。
 * 讀取失敗只影響初查照片，不擋處理缺失。
 */
export function OfficeDeficiencies(
  props: Omit<DeficienciesTabProps, 'initialPhotos' | 'initialPhotosStatus'>,
) {
  const sheetId = props.sheet.id
  const [loaded, setLoaded] = useState<{
    id: string
    photos: InitialPhoto[] | null
  } | null>(null)
  useEffect(() => {
    let active = true
    void (async () => {
      const photos: InitialPhoto[] = []
      let cursor: string | undefined
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const result = await listOfficePhotos(
          sheetId,
          { voided: false, deleted: false },
          cursor,
        )
        for (const photo of result.items) {
          if (photo.is_overview || photo.voided_at || photo.deleted_at)
            continue
          photos.push({
            id: photo.id,
            pointIds: photo.point_ids,
            src: officeImageUrl(
              sheetId,
              photo.id,
              'field',
              photo.variants.field.sha256,
            ),
            alt: photo.caption || '初查照片',
          })
        }
        if (!result.next_cursor) return photos
        cursor = result.next_cursor
      }
      return photos
    })().then(
      (photos) => {
        if (active) setLoaded({ id: sheetId, photos })
      },
      () => {
        if (active) setLoaded({ id: sheetId, photos: null })
      },
    )
    return () => {
      active = false
    }
  }, [sheetId])
  const ready = loaded?.id === sheetId ? loaded : null
  return (
    <DeficienciesTab
      {...props}
      initialPhotos={ready?.photos ?? undefined}
      initialPhotosStatus={
        ready ? (ready.photos ? undefined : 'error') : 'loading'
      }
    />
  )
}
