import { useEffect, useState } from 'react'

import { deficienciesApi, type SheetPoint } from '../../../sheets'

export type ItemFilter = 'all' | 'fail' | 'na' | 'improve'

/** 項目少於這個數字時不顯示篩選：幾個項目一眼看得完，篩選只會多一層操作。 */
export const MIN_POINTS_FOR_FILTER = 6

export const FILTER_LABELS: Record<ItemFilter, string> = {
  all: '全部',
  fail: '不符合',
  na: '不適用',
  improve: '待改善',
}

/** 「待改善」：不符合，而且有至少一處缺失還沒改善完成。 */
export function matches(
  point: SheetPoint,
  filter: ItemFilter,
  openPoints: ReadonlySet<string>,
): boolean {
  switch (filter) {
    case 'all':
      return true
    case 'fail':
      return point.result?.outcome === 'FAIL'
    case 'na':
      return point.result?.outcome === 'NA'
    case 'improve':
      return openPoints.has(point.point_id)
  }
}

/** 預設檢視：不符合排前面，其餘維持原本的項次順序（穩定排序）。 */
export function failFirst(points: SheetPoint[]): SheetPoint[] {
  return [...points].sort(
    (a, b) =>
      Number(b.result?.outcome === 'FAIL') -
      Number(a.result?.outcome === 'FAIL'),
  )
}

/**
 * 有還沒改善完成的缺失的項目（point_id）。缺失只存在於已完成的單；沒有
 * 未改善缺失、或不需要篩選時不呼叫端點。讀取失敗時當作沒有，篩選仍可用
 * 其他三種。
 */
export function useOpenDeficiencyPoints(
  sheetId: string,
  enabled: boolean,
): ReadonlySet<string> {
  const [loaded, setLoaded] = useState<{
    id: string
    ids: ReadonlySet<string>
  } | null>(null)
  useEffect(() => {
    if (!enabled) return
    let active = true
    deficienciesApi
      .list(sheetId)
      .then((list) => {
        if (!active) return
        setLoaded({
          id: sheetId,
          ids: new Set(
            list.items
              .filter((item) => item.state !== 'IMPROVED')
              .map((item) => item.point_id),
          ),
        })
      })
      .catch(() => {
        if (active) setLoaded({ id: sheetId, ids: new Set() })
      })
    return () => {
      active = false
    }
  }, [sheetId, enabled])
  return enabled && loaded?.id === sheetId ? loaded.ids : EMPTY
}

const EMPTY: ReadonlySet<string> = new Set()
