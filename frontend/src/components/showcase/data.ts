import type { MatrixRow } from '../ProgressMatrix'

/**
 * 元件展示頁與版面量測共用的資料集（UDS-R42）。
 *
 * - `normal`：示範資料等級，用來肉眼比對；
 * - `long`：名稱 ≥ 40 字，檢查斷行與截斷；
 * - `zero`：沒有任何一筆，檢查空狀態；
 * - `many`：≥ 200 筆，檢查大量資料下的版面。
 * 全部是 DEMO 資料，不含任何客戶、公司或人名。
 */
export type ShowcaseData = 'normal' | 'long' | 'zero' | 'many'

export const DATA_SETS: readonly ShowcaseData[] = [
  'normal',
  'long',
  'zero',
  'many',
]

export interface SheetRow {
  id: string
  name: string
  sub: string
  type: '進料' | '施工' | '測試'
  system: string
  owner: string
  status: 'DRAFT' | 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'DEFICIENCY_OPEN'
  progress?: string
  overdue?: number
  next: string
  due: string
}

const LONG_SYSTEM =
  '空調設備冷凍水與冷卻水循環管路系統及附屬空調箱控制盤整合測試系統（含地下機房與屋頂冷卻水塔）'
const LONG_NAME =
  '地下二層冷凍機房之冷凍水主管避震軟管與支撐吊架安裝及保溫完成後的管路壓力測試查驗單'

const SYSTEMS = ['空調系統', '給排水系統', '電氣系統']
const TYPES = ['進料', '施工', '測試'] as const

function counts(data: ShowcaseData) {
  if (data === 'zero') return [0, 0, 0, 0, 0]
  if (data === 'many') return [1234, 207, 1999, 58, 12]
  if (data === 'long') return [7, 2, 9, 5, 2]
  return [7, 2, 9, 5, 2]
}

export function countItems(data: ShowcaseData) {
  const [pending, defects, ready, mine, overdue] = counts(data)
  return [
    { key: 'pending', label: '現場待填', count: pending },
    { key: 'defects', label: '缺失待處理', count: defects, tone: 'danger' },
    { key: 'ready', label: '可出報告', count: ready },
    { key: 'mine', label: '我派的未完成', count: mine },
    { key: 'overdue', label: '逾期', count: overdue, tone: 'danger' },
  ] as const
}

export function matrixRows(data: ShowcaseData): MatrixRow[] {
  if (data === 'zero') return []
  if (data === 'many') {
    return Array.from({ length: 30 }, (_, index) => ({
      key: `s${index}`,
      label: `第 ${index + 1} 號系統`,
      cells: {
        intake: { done: index + 3, total: index + 9, defects: index % 4 },
        build: { done: 10 + index, total: 10 + index },
        test: index % 3 === 0 ? undefined : { done: 1, total: 3 },
      },
    }))
  }
  const names = data === 'long' ? [LONG_SYSTEM, ...SYSTEMS.slice(1)] : SYSTEMS
  return [
    {
      key: 'hvac',
      label: names[0]!,
      cells: {
        intake: { done: 5, total: 8, defects: 1 },
        build: { done: 9, total: 14, defects: 1 },
        test: { done: 1, total: 3 },
      },
    },
    {
      key: 'water',
      label: names[1]!,
      cells: {
        intake: { done: 1, total: 2 },
        build: { done: 1, total: 1 },
        test: { done: 3, total: 3 },
      },
    },
    {
      key: 'power',
      label: names[2]!,
      cells: {
        intake: { done: 3, total: 5 },
        build: { done: 1, total: 1 },
      },
    },
  ]
}

export const MATRIX_COLUMNS = [
  { key: 'intake', label: '進料' },
  { key: 'build', label: '施工' },
  { key: 'test', label: '測試' },
] as const

export function sheetRows(data: ShowcaseData): SheetRow[] {
  if (data === 'zero') return []
  const total = data === 'many' ? 240 : 6
  const statuses: SheetRow['status'][] = [
    'IN_PROGRESS',
    'DEFICIENCY_OPEN',
    'PENDING',
    'DRAFT',
    'COMPLETED',
    'PENDING',
  ]
  return Array.from({ length: total }, (_, index) => {
    const type = TYPES[index % 3]!
    const status = statuses[index % statuses.length]!
    const name =
      data === 'long'
        ? `${LONG_NAME}（${index + 1}）`
        : [
            '防振吊架',
            '風管保溫材',
            '消音箱',
            '冷卻水塔試運轉',
            '避震器',
            '電纜線',
          ][index % 6]!
    return {
      id: `sheet-${index}`,
      name,
      sub:
        type === '進料'
          ? `材料進場檢查表｜${data === 'long' ? '地下二層冷凍機房與相鄰的電氣室走道' : '3F 西區'}｜進場 12/19`
          : `空調設備防振安裝檢查表｜4F 屋頂`,
      type,
      system: SYSTEMS[index % 3]!,
      owner: data === 'long' ? '陳小明（專案工程師）' : '阿偉',
      status,
      progress: status === 'IN_PROGRESS' ? '2/4' : undefined,
      overdue: index % 5 === 2 ? 1 + (index % 9) : undefined,
      next:
        status === 'IN_PROGRESS'
          ? '現場還有 2 項沒填齊'
          : status === 'DEFICIENCY_OPEN'
            ? '有不符合，待處理'
            : status === 'DRAFT'
              ? '還沒派出'
              : status === 'COMPLETED'
                ? '可以做成報告'
                : '等現場開始',
      due: '2026/12/24',
    }
  })
}

export function floorItems(data: ShowcaseData) {
  if (data === 'zero') return { floors: [], total: 0 }
  if (data === 'many') {
    const floors = [
      ...Array.from({ length: 4 }, (_, i) => ({
        floor: `B${i + 1}`,
        count: 20 + i,
      })),
      ...Array.from({ length: 30 }, (_, i) => ({
        floor: `${i + 1}F`,
        count: 5 + i,
      })),
      { floor: '屋頂', count: 9 },
      { floor: 'NONE', count: 3 },
    ]
    return {
      floors: floors.toReversed(),
      total: floors.reduce((sum, item) => sum + item.count, 0),
    }
  }
  const floors =
    data === 'long'
      ? [
          { floor: '地下二層（含機房、停車場與相鄰的電氣室）', count: 1 },
          { floor: '屋頂', count: 1 },
          { floor: 'B1', count: 2 },
          { floor: '1F', count: 1 },
          { floor: 'NONE', count: 1 },
        ]
      : [
          { floor: '屋頂', count: 1 },
          { floor: '2F', count: 1 },
          { floor: 'B1', count: 2 },
          { floor: 'B2', count: 1 },
          { floor: '1F', count: 1 },
          { floor: '10F', count: 3 },
          { floor: '3F', count: 2 },
          { floor: 'NONE', count: 1 },
        ]
  return { floors, total: floors.reduce((sum, item) => sum + item.count, 0) }
}
