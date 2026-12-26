import { vi } from 'vitest'
import * as authApi from '../../auth/api'
import { currentUserFixture } from '../../testing/contractFixtures'
import {
  deficienciesApi,
  enableSheetsMock,
  fieldApi,
  type DeficiencyOut,
  type SheetRole,
} from '../../sheets'
import type { DeficiencyPhoto, DeficiencyPhotoQueue } from './types'

/** 測試只取 T1 已提供的示範資料，不在產品元件內另造資料。 */
export async function setupDeficiencies(role: SheetRole = 'engineer') {
  vi.spyOn(authApi, 'fetchCurrentUser').mockResolvedValue(
    currentUserFixture({ id: 'demo' }),
  )
  const controls = (await enableSheetsMock({ role: 'engineer' }))!
  const world = controls.world()
  const stored = world.sheets.find(
    (sheet) =>
      sheet.status === 'COMPLETED' &&
      (world.deficiencies.get(sheet.id)?.length ?? 0) > 0,
  )!
  const sheet = await fieldApi.get(stored.id)
  controls.setRole(role)
  const items = (await deficienciesApi.list(sheet.id)).items
  return { controls, sheet, items }
}

/** 只測接點的可觀察行為；此投影不代表現場佇列已實際支援改善照片。 */
export function queueProjection(initial: readonly DeficiencyPhoto[] = []) {
  let photos = initial
  const listeners = new Set<() => void>()
  const enqueued: Parameters<DeficiencyPhotoQueue['enqueue']>[0][] = []
  const acknowledged: string[] = []
  const retried: string[] = []
  const discarded: string[] = []
  const queue: DeficiencyPhotoQueue = {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot: () => photos,
    enqueue: (input) => enqueued.push(input),
    retry: (key) => retried.push(key),
    discard: (key) => discarded.push(key),
    acknowledge: (keys) => acknowledged.push(...keys),
  }
  return {
    queue,
    enqueued,
    acknowledged,
    retried,
    discarded,
    update(next: readonly DeficiencyPhoto[]) {
      photos = next
      for (const listener of listeners) listener()
    },
  }
}

/** 完全以示範值建立排序用缺失。 */
export function deficiency(
  id: string,
  pointId: string,
  seq: number,
  state: DeficiencyOut['state'] = 'OPEN',
): DeficiencyOut {
  return {
    id,
    result_id: 'demo-result',
    point_id: pointId,
    seq,
    state,
    description: '示範缺失說明',
    place_note: null,
    severity: 'MODERATE',
    origin: 'AUTO',
    follow_ups: [],
    allowed_actions: [],
  }
}
