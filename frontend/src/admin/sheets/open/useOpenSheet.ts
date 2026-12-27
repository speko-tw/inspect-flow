import { useEffect, useRef, useState } from 'react'
import { listAllPages } from '../../../http'
import {
  installSheetsMockFromEnv,
  batchesApi,
  checklistsApi,
  sheetsApi,
  systemsApi,
  zonesApi,
  type BatchItem,
  type ChecklistOut,
  type SystemOption,
  type ZoneItem,
} from '../../../sheets'
import { emptyForm, fromSheet, selectType } from './openForm'

// 同一模組生命週期只啟用一次，重開另一張時保留同一份開發資料。
const sheetsReady = installSheetsMockFromEnv()

/** 沿用既有的專案可指派成員端點，不依角色自行拼候選名單。 */
export type Assignee = {
  id: string
  username: string
  name_zh: string | null
  is_active?: boolean
}

/** 讀完分頁，避免最近使用排序以外的檢查表或範本永遠選不到。 */
export async function allChecklists(projectId: string) {
  const first = await checklistsApi.list(projectId, {
    sort: 'RECENT',
    is_active: true,
  })
  const items = [...first.items]
  let cursor = first.next_cursor
  while (cursor) {
    const next = await checklistsApi.list(projectId, {
      sort: 'RECENT',
      is_active: true,
      cursor,
    })
    items.push(...next.items)
    cursor = next.next_cursor
  }
  return {
    ...first,
    items: items.filter((item) => item.is_active && item.point_count > 0),
  }
}

/** 專案切換時由路由重掛；卸載後忽略過期回應。 */
export function useOpenSheet(projectId: string, from: string | null) {
  const [form, setForm] = useState(emptyForm)
  const [checklists, setChecklists] = useState<ChecklistOut[]>([])
  const [zones, setZones] = useState<ZoneItem[]>([])
  const [systems, setSystems] = useState<SystemOption[]>([])
  const [batches, setBatches] = useState<BatchItem[]>([])
  const [assignees, setAssignees] = useState<Assignee[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [retry, setRetry] = useState(0)
  const [initialForm, setInitialForm] = useState('')
  const initialized = useRef(false)
  useEffect(() => {
    let active = true
    sheetsReady
      .then(() =>
        Promise.all([
          allChecklists(projectId),
          zonesApi.list(projectId),
          systemsApi.list(projectId),
          batchesApi.list(projectId),
          listAllPages<Assignee>(
            `/projects/${projectId}/inspection-task-assignees`,
          ),
          from ? sheetsApi.get(from) : Promise.resolve(null),
        ]),
      )
      .then(([tables, locations, systemList, batchList, people, source]) => {
        if (!active) return
        if (source && source.project_id !== projectId) {
          throw new Error('來源查驗單不屬於這個專案。')
        }
        setChecklists(tables.items)
        setZones(locations.items.filter((zone) => zone.is_active))
        setSystems(systemList.items)
        setBatches(batchList.items)
        setAssignees(people.filter((person) => person.is_active !== false))
        if (!initialized.current) {
          const initial = source
            ? fromSheet(source)
            : selectType(
                emptyForm(),
                tables.recent?.inspection_type ?? 'INTAKE',
                tables.items,
              )
          setForm(initial)
          setInitialForm(JSON.stringify(initial))
          initialized.current = true
        }
      })
      .catch(() => {
        if (active) setLoadError('無法載入開單資料，請重新載入。')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [projectId, from, retry])
  return {
    projectId,
    dirty: Boolean(initialForm && JSON.stringify(form) !== initialForm),
    resetBaseline: (next: string) => setInitialForm(next),
    form,
    setForm,
    checklists,
    setChecklists,
    zones,
    setZones,
    systems,
    batches,
    setBatches,
    assignees,
    loading,
    loadError,
    reload: () => {
      setLoading(true)
      setLoadError('')
      setRetry((value) => value + 1)
    },
  }
}
