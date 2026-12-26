import type {
  DeficiencyOut,
  InspectionType,
  Method,
  Severity,
} from '../../sheets'

/** SHT-R77：類型只改處置方式，不改說明與照片的必填規則。 */
export const METHODS: Record<InspectionType, readonly Method[]> = {
  INTAKE: ['RETURN', 'EXCHANGE', 'RECHECK', 'OTHER'],
  BUILD: ['REPAIR', 'REWORK', 'OTHER'],
  TEST: ['RETEST', 'OTHER'],
}

export const METHOD_LABELS: Record<Method, string> = {
  RETURN: '退貨',
  EXCHANGE: '換貨',
  RECHECK: '複驗',
  REPAIR: '修復',
  REWORK: '拆除重做',
  RETEST: '修復後重測',
  OTHER: '其他',
}

export const STATE_LABELS = {
  OPEN: '待處理',
  IMPROVING: '改善中',
  IMPROVED: '已改善',
} as const

export const SEVERITY_LABELS: Record<Severity, string> = {
  MINOR: '輕微',
  MODERATE: '一般',
  SEVERE: '嚴重',
}

/** 先分未改善／已改善，再依快照項目順序與同項處次排序（SHT-R74）。 */
export function sortDeficiencies(
  items: readonly DeficiencyOut[],
  pointIds: readonly string[],
): DeficiencyOut[] {
  const order = new Map(pointIds.map((id, index) => [id, index]))
  return [...items].sort(
    (a, b) =>
      Number(a.state === 'IMPROVED') - Number(b.state === 'IMPROVED') ||
      (order.get(a.point_id) ?? Infinity) -
        (order.get(b.point_id) ?? Infinity) ||
      a.seq - b.seq,
  )
}
