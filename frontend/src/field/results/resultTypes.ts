import type {
  FieldCompletionCheck,
  FieldInspectionResult,
  FieldResultTable,
  FieldTaskDetail,
  FieldTaskPoint,
} from '../api'
import type {
  Coverage,
  CaptureSource,
  FieldPhoto,
  PhotoManagementScope,
} from '../evidence/types'
import type { CaptureTarget } from '../evidence/CoverageList'

/** 逐項作答頁用的展平檢查項目：把查核標準、實測欄位與已存結果併在一起。 */
export type Point = {
  itemId: string
  itemTitle: string
  sequence: number
  title: string
  instruction: string | null
  pointId: string
  standard: FieldTaskPoint | null
  fields: FieldTaskPoint['measurement_fields']
  result: FieldInspectionResult | null
}

/** 完成前檢查回傳的單筆缺項。 */
export type CheckProblem = FieldCompletionCheck['problems'][number]

/** 逐項作答的草稿；尚未儲存，與已存結果比對即可得知有無修改。 */
export type Draft = {
  outcome: FieldInspectionResult['outcome'] | ''
  severity: 'MINOR' | 'MODERATE' | 'SEVERE' | ''
  comment: string
  naReason: string
  naKind: 'NONE' | 'CANNOT_MEASURE' | ''
  measurements: Record<string, string>
}

/** 結果區的畫面；`list` 以外都算「正在處理單一檢查項目或檢查」。 */
export type ResultScreen = 'list' | 'answer' | 'check' | 'detail' | 'overview'

/** 已有作答結果的檢查項目；唯讀詳情與更正只會對這種檢查項目開啟。 */
export type DetailPoint = Point & { result: FieldInspectionResult }

/** 型別守衛：檢查項目是否已有作答結果。 */
export function hasResult(point: Point): point is DetailPoint {
  return Boolean(point.result)
}

/** 照片流程回報給結果區的提示（訊息文字與照片歸屬）。 */
export type PhotoNotice = {
  target: CaptureTarget
  originTarget?: CaptureTarget
  text: string
}

/** `FieldResults` 的 props；任務頁以它整合照片流程與離頁防護。 */
export type FieldResultsProps = {
  task: FieldTaskDetail
  /** 新單資料層可提供相同更正畫面的結果 view model。 */
  tableSource?: (id: string) => Promise<FieldResultTable>
  onCompleted: () => void
  /** 任務頁統一結果與照片草稿，避免重複註冊 blocker。 */
  onUnsavedChange?: (dirty: boolean) => void
  coverage?: Coverage | null
  photos?: FieldPhoto[]
  taskId?: string
  photoFlowActive?: boolean
  onCapture?: (target: CaptureTarget, source: CaptureSource) => void
  onScreenChange?: (screen: 'list' | 'work') => void
  onPhotoScopeChange?: (scope: PhotoManagementScope | null) => void
  onPhotoHostChange?: (host: HTMLElement | null) => void
  onPhotoCorrected?: (photo: FieldPhoto) => void
  photoNotice?: PhotoNotice | null
}
