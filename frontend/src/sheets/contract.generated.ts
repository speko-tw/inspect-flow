// 由 backend/tests/contract/test_sheet_contract.py 從
// backend/app/schemas/inspection_sheet.py 產生，請勿手改。
// 更新：在 backend 目錄執行
// `PYTHONPATH=. uv run python tests/contract/test_sheet_contract.py --write`。

import type { InputConstraint, ModelShape } from './contract'

// ---- 代碼列舉 ----
export const AssigneeNone = ['NONE'] as const
export type AssigneeNone = (typeof AssigneeNone)[number]

export const CaptureSource = ['camera', 'library'] as const
export type CaptureSource = (typeof CaptureSource)[number]

export const ChangeKind = [
  'TEXT_ONLY',
  'STANDARD',
  'STRUCTURAL',
  'REMOVED',
  'ADDED',
] as const
export type ChangeKind = (typeof ChangeKind)[number]

export const ChecklistInclude = ['points'] as const
export type ChecklistInclude = (typeof ChecklistInclude)[number]

export const ChecklistSort = ['DEFAULT', 'RECENT'] as const
export type ChecklistSort = (typeof ChecklistSort)[number]

export const DeficiencyAction = [
  'register_improving',
  'register_improved',
  'add_place',
] as const
export type DeficiencyAction = (typeof DeficiencyAction)[number]

export const DeficiencyOrigin = ['AUTO', 'MANUAL'] as const
export type DeficiencyOrigin = (typeof DeficiencyOrigin)[number]

export const DeficiencyState = ['OPEN', 'IMPROVING', 'IMPROVED'] as const
export type DeficiencyState = (typeof DeficiencyState)[number]

export const FieldType = ['text', 'number', 'datetime'] as const
export type FieldType = (typeof FieldType)[number]

export const FieldView = ['WAITING', 'INCOMPLETE', 'DONE'] as const
export type FieldView = (typeof FieldView)[number]

export const FollowUpState = ['IMPROVING', 'IMPROVED'] as const
export type FollowUpState = (typeof FollowUpState)[number]

export const InReport = ['NONE', 'ANY'] as const
export type InReport = (typeof InReport)[number]

export const InspectionType = ['INTAKE', 'BUILD', 'TEST'] as const
export type InspectionType = (typeof InspectionType)[number]

export const IntakeNote = ['NOT_INVENTORY'] as const
export type IntakeNote = (typeof IntakeNote)[number]

export const LayerCorner = [
  'bottom_left',
  'bottom_right',
  'top_left',
  'top_right',
] as const
export type LayerCorner = (typeof LayerCorner)[number]

export const LayerSize = ['small', 'medium', 'large'] as const
export type LayerSize = (typeof LayerSize)[number]

export const LayerStyle = ['dark', 'outline', 'paper'] as const
export type LayerStyle = (typeof LayerStyle)[number]

export const LegacyTaskStatus = [
  'DRAFT',
  'PENDING',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
] as const
export type LegacyTaskStatus = (typeof LegacyTaskStatus)[number]

export const ListSort = ['DEFAULT', 'BY_SYSTEM'] as const
export type ListSort = (typeof ListSort)[number]

export const ListView = [
  'ALL',
  'DRAFT',
  'PENDING',
  'IN_PROGRESS',
  'DEFICIENCY_OPEN',
  'OVERDUE',
  'COMPLETED',
  'COMPLETED_CLEAN',
  'VOIDED',
] as const
export type ListView = (typeof ListView)[number]

export const Method = [
  'RETURN',
  'EXCHANGE',
  'RECHECK',
  'REPAIR',
  'REWORK',
  'RETEST',
  'OTHER',
] as const
export type Method = (typeof Method)[number]

export const NaKind = ['NONE', 'CANNOT_MEASURE'] as const
export type NaKind = (typeof NaKind)[number]

export const NextStepCode = [
  'add_members',
  'add_inspection_items',
  'create_tasks',
  'dispatch_draft_tasks',
  'complete_reinspection',
  'create_report',
] as const
export type NextStepCode = (typeof NextStepCode)[number]

export const OpenMode = ['DRAFT', 'DISPATCH'] as const
export type OpenMode = (typeof OpenMode)[number]

export const Outcome = ['PASS', 'FAIL', 'NA'] as const
export type Outcome = (typeof Outcome)[number]

export const Phase = ['BEFORE', 'DURING', 'AFTER'] as const
export type Phase = (typeof Phase)[number]

export const ProblemKind = [
  'result_missing',
  'result_invalid',
  'result_incomplete',
  'photos_insufficient',
  'draft_pending',
  'needs_refill',
  'end_before_start',
] as const
export type ProblemKind = (typeof ProblemKind)[number]

export const ProjectRoleKey = [
  'viewer',
  'inspector',
  'engineer',
  'manager',
] as const
export type ProjectRoleKey = (typeof ProjectRoleKey)[number]

export const RenderState = [
  'applied',
  'fallback_small',
  'omitted_too_small',
  'disabled',
] as const
export type RenderState = (typeof RenderState)[number]

export const ReportState = [
  'DRAFT',
  'GENERATING',
  'PENDING_ISSUE',
  'ISSUED',
] as const
export type ReportState = (typeof ReportState)[number]

export const Severity = ['MINOR', 'MODERATE', 'SEVERE'] as const
export type Severity = (typeof Severity)[number]

export const SheetAction = [
  'edit',
  'dispatch',
  'assign',
  'start',
  'fill',
  'complete',
  'cancel',
  'restore',
  'delete',
  'correct_basics',
  'make_report',
] as const
export type SheetAction = (typeof SheetAction)[number]

export const SheetStatus = [
  'DRAFT',
  'PENDING',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
] as const
export type SheetStatus = (typeof SheetStatus)[number]

export const SystemSource = ['LIBRARY', 'PROJECT', 'BOTH'] as const
export type SystemSource = (typeof SystemSource)[number]

export const TimeRole = ['START', 'END'] as const
export type TimeRole = (typeof TimeRole)[number]

export const UndoBlockReason = [
  'STARTED',
  'HAS_RECORD',
  'COMPLETED',
  'CANCELLED',
  'MISSING',
] as const
export type UndoBlockReason = (typeof UndoBlockReason)[number]

export const ZoneKind = ['ZONE', 'WHOLE'] as const
export type ZoneKind = (typeof ZoneKind)[number]

export const enums: Record<string, readonly string[]> = {
  AssigneeNone,
  CaptureSource,
  ChangeKind,
  ChecklistInclude,
  ChecklistSort,
  DeficiencyAction,
  DeficiencyOrigin,
  DeficiencyState,
  FieldType,
  FieldView,
  FollowUpState,
  InReport,
  InspectionType,
  IntakeNote,
  LayerCorner,
  LayerSize,
  LayerStyle,
  LegacyTaskStatus,
  ListSort,
  ListView,
  Method,
  NaKind,
  NextStepCode,
  OpenMode,
  Outcome,
  Phase,
  ProblemKind,
  ProjectRoleKey,
  RenderState,
  ReportState,
  Severity,
  SheetAction,
  SheetStatus,
  SystemSource,
  TimeRole,
  UndoBlockReason,
  ZoneKind,
}

// ---- 錯誤碼 ----
export const SHEET_ERROR_CODES = [
  'inspection_task.system_code_conflict',
  'inspection_task.batch_too_large',
  'inspection_task.idempotency_conflict',
  'inspection_task.open_request_undone',
  'inspection_task.invalid_zone',
  'inspection_task.zone_required',
  'inspection_task.invalid_assignee',
  'inspection_task.invalid_project_item',
  'project_inspection_item.inactive',
  'inspection_task.invalid_batch',
  'inspection_task.qty_invalid',
  'inspection_task.field_not_allowed',
  'inspection_task.invalid_transition',
  'inspection_task.undo_blocked',
  'inspection_task.version_conflict',
  'inspection_task.in_issued_report',
  'inspection_task.has_record',
  'inspection_task.correction_unchanged',
  'inspection_task.items_incomplete',
  'inspection_batch.name_conflict',
  'inspection_batch.in_use',
  'project_zone.name_conflict',
  'project_zone.protected',
  'project_zone.in_use',
  'inspection_result.task_locked',
  'inspection_result.revision_conflict',
  'inspection_result.bulk_conflict',
  'inspection_result.end_before_start',
  'result_draft.version_conflict',
  'result_draft.empty',
  'deficiency.photo_required',
  'deficiency.method_not_allowed',
  'deficiency.idempotency_conflict',
  'project_inspection_item.time_role_duplicate',
  'project_inspection_item.apply_choice_required',
  'project_inspection_item.reinspection_choice_required',
  'project_inspection_item.preview_stale',
  'project_inspection_item.changed',
  'project_inspection_item.in_use',
  'template_system.code_conflict',
  'request.validation_failed',
  'field.required',
  'field.invalid',
  'field.too_long',
  'resource.not_found',
  'server.busy',
] as const
export type SheetErrorCode = (typeof SHEET_ERROR_CODES)[number]

// ---- 型別 ----
export interface AppliedChecklist {
  id: string
  project_id: string
  source_template_name: string
  source_category_name: string | null
  source_system_name: string | null
  applied_at: string
}

export type AppliedChecklistList = AppliedChecklist[]

export interface ApplyChoiceDetails {
  open_sheet_count: number
}

export interface ApplyTemplateBody {
  template_id?: string | null
  system_id?: string | null
}

export interface AssignBody {
  assignee_id: string | null
}

export interface AssigneeCount {
  id: string | null
  name_zh: string | null
  count: number
}

export interface BatchItem {
  id: string
  name: string
  sheet_count: number
}

export interface BatchList {
  items: BatchItem[]
}

export interface BatchRef {
  id: string
  name: string
}

export interface BatchTooLargeDetails {
  limit: number
  requested: number
}

export interface BatchWrite {
  name: string
}

export interface BulkConflictDetails {
  point_ids: string[]
}

export interface BulkNaBody {
  point_ids: string[]
  na_reason?: string | null
}

export interface BulkNaResult {
  items: ResultOut[]
  discarded_draft_count: number
}

export interface CancelBody {
  reason: string
}

export interface CancelledInfo {
  reason: string
  from_status: SheetStatus
  at: string
  by: PersonRef
}

export interface ChecklistChangedDetails {
  content_version: string
  updated_by: PersonRef | null
  updated_at: string
}

export interface ChecklistCreate {
  title: string
  instruction: string
  inspection_type?: InspectionType | null
  default_system?: SystemInput | null
  inspection_points: PointIn[]
}

export interface ChecklistInUseDetails {
  sheet_count: number
  draft_count: number
  with_record_count: number
}

export interface ChecklistListQuery {
  limit?: number
  cursor?: string | null
  is_active?: boolean | null
  inspection_type?: InspectionType | null
  q?: string | null
  include?: ChecklistInclude | null
  sort?: ChecklistSort
}

export interface ChecklistOut {
  id: string
  title: string
  instruction: string
  last_used_at: string | null
  last_system: SystemRef | null
  inspection_type: InspectionType | null
  default_system: SystemRef | null
  is_active: boolean
  standard_revision: number
  content_version: string
  point_count: number
  used_sheet_count: number | null
  open_sheet_count: number | null
  source: ChecklistSource | null
  inspection_points: ChecklistPointOut[] | null
}

export interface ChecklistPage {
  items: ChecklistOut[]
  next_cursor: string | null
  recent: RecentInfo | null
}

export interface ChecklistPatch {
  title?: string | null
  instruction?: string | null
  inspection_type?: InspectionType | null
  default_system?: SystemInput | null
  inspection_points?: PointIn[] | null
  content_version: string
  preview_token?: string | null
  apply_to_open_sheets?: boolean | null
  reinspect?: boolean | null
}

export interface ChecklistPointOut {
  id: string
  sequence: number
  title: string
  instruction: string
  text_standard: TextStandard | null
  numeric_standard: NumericStandard | null
  measurement_fields: PointFieldOut[]
  evidence_requirements: EvidenceRequirementOut[]
}

export interface ChecklistPreview {
  preview_token: string
  completed_sheet_count: number
  open_sheets: OpenSheetImpact[]
  draft_count?: number
}

export interface ChecklistPreviewBody {
  title?: string | null
  instruction?: string | null
  inspection_type?: InspectionType | null
  default_system?: SystemInput | null
  inspection_points?: PointIn[] | null
  content_version: string
}

export interface ChecklistPreviewStaleDetails {
  preview_token: string
  completed_sheet_count: number
  open_sheets: OpenSheetImpact[]
  draft_count?: number
}

export interface ChecklistRef {
  id: string
  title: string
}

export interface ChecklistSheet {
  id: string
  name: string
  status: SheetStatus
  has_record: boolean
  zone_name: string | null
}

export interface ChecklistSheetPage {
  items: ChecklistSheet[]
  next_cursor: string | null
}

export interface ChecklistSource {
  template_name: string
  category_name: string | null
  system_name: string | null
}

export interface CompleteBody {
  proxy_entry?: boolean
  actual_inspector?: string | null
  actual_inspector_identity_type?: string | null
  actual_inspector_project_member_id?: string | null
  inspection_date?: string | null
}

export interface CompletionCheck {
  ready: boolean
  problems: CompletionProblem[]
  summary: CompletionSummary
}

export interface CompletionProblem {
  kind: ProblemKind
  item_id: string | null
  point_id: string | null
  field?: string | null
  reason?: string | null
  measurement_field_id?: string | null
  required?: number | null
  covered?: number | null
}

export interface CompletionSummary {
  point_count: number
  answered_count: number
  pass_count: number
  fail_count: number
  na_count: number
}

export interface CorrectBasicsBody {
  expected_row_version: number
  reason: string
  changes: CorrectionChanges
}

export interface CorrectionChanges {
  name?: string | null
  zone_id?: string | null
  location_text?: string | null
  arrival_date?: string | null
  delivery_no?: string | null
  received_qty?: string | null
  received_qty_unit?: string | null
  inspection_date?: string | null
}

export interface DeficiencyCreate {
  place_note?: string | null
  description: string
  severity: Severity
}

export interface DeficiencyList {
  items: DeficiencyOut[]
}

export interface DeficiencyOut {
  id: string
  result_id: string
  point_id: string
  seq: number
  place_note: string | null
  description: string
  severity: Severity
  origin: DeficiencyOrigin
  state: DeficiencyState
  follow_ups: FollowUpOut[]
  allowed_actions: DeficiencyAction[]
}

export interface DeficiencySummary {
  total: number
  open: number
}

export interface DispatchBatchRequest {
  task_ids: string[]
  assignee_id: string
}

export interface DispatchBody {
  assignee_id?: string | null
}

export interface DraftConflict {
  error: ErrorBody
  current: DraftOut | null
}

export interface DraftDelete {
  expected_version: number | null
}

export interface DraftList {
  items: DraftOut[]
}

export interface DraftMeasurement {
  field_id: string
  value: string
}

export interface DraftOut {
  point_id: string
  version: number
  comment: string | null
  outcome: Outcome | null
  severity: Severity | null
  na_kind: NaKind | null
  na_reason: string | null
  measurements: DraftMeasurement[]
  saved_by: PersonRef
  updated_at: string
}

export interface DraftPut {
  expected_version: number | null
  comment?: string | null
  outcome?: Outcome | null
  severity?: Severity | null
  na_kind?: NaKind | null
  na_reason?: string | null
  measurements?: DraftMeasurement[]
}

export interface DuplicateCheckRequest {
  items: DuplicateProbe[]
}

export interface DuplicateCheckResponse {
  items: DuplicateResult[]
}

export interface DuplicateMatch {
  id: string
  status: SheetStatus
  assignee_name: string | null
  created_at: string
}

export interface DuplicateProbe {
  name: string
  zone_id?: string | null
}

export interface DuplicateResult {
  index: number
  matches: DuplicateMatch[]
}

export interface ErrorBody {
  code: string
  fields?: FieldError[] | null
  details?: Record<string, unknown> | string[] | null
}

export interface ErrorEnvelope {
  error: ErrorBody
}

export interface EventActor {
  id: string
  name_zh: string
}

export interface EvidenceRequirementIn {
  min_count?: number
}

export interface EvidenceRequirementOut {
  id: string
  evidence_type: string
  required: boolean
  min_count: number
  max_count: number | null
}

export interface FieldAssigneeRef {
  name_zh: string
  is_me: boolean
  is_active: boolean
}

export interface FieldCounts {
  WAITING: number
  INCOMPLETE: number
  DONE: number
}

export interface FieldError {
  path: string
  code: string
}

export interface FieldHeader {
  counts: FieldCounts
  floors: FloorCount[]
  needs_after_photos: number
}

export interface FieldPersonRef {
  name_zh: string
  is_me: boolean
}

export interface FieldSheet {
  id: string
  project_id: string
  project_name: string
  project_lifecycle_state: string
  name: string
  status: SheetStatus
  inspection_type: InspectionType
  system: SystemRef
  zone: ZoneRef | null
  location_text: string | null
  assignee: PersonRef | null
  suggested_assignee?: FieldAssigneeRef | null
  started_by?: FieldPersonRef | null
  dispatched_at: string | null
  completed_at: string | null
  due_date: string | null
  overdue: OverdueInfo
  progress: Progress
  deficiency: DeficiencySummary
  photo_count: number
  location?: LegacyLocation | null
  item_summary?: LegacyFieldItemSummary | null
  has_defects?: boolean | null
}

export interface FieldSheetDetail {
  id: string
  project_id: string
  project_name: string
  project_lifecycle_state: string
  name: string
  status: SheetStatus
  inspection_type: InspectionType
  system: SystemRef
  zone: ZoneRef | null
  location_text: string | null
  assignee: PersonRef | null
  suggested_assignee?: FieldAssigneeRef | null
  started_by?: FieldPersonRef | null
  dispatched_at: string | null
  completed_at: string | null
  due_date: string | null
  overdue: OverdueInfo
  progress: Progress
  deficiency: DeficiencySummary
  photo_count: number
  location?: LegacyLocation | null
  item_summary?: LegacyFieldItemSummary | null
  has_defects?: boolean | null
  checklist: ChecklistRef
  points: SheetPoint[]
  started_at: string | null
  inspection_date: string | null
  cancelled: CancelledInfo | null
  actual_inspector: string | null
  proxy_entry: boolean
  allowed_actions: SheetAction[]
  row_version: number
  last_photo: PhotoRef | null
  items?: Record<string, unknown>[] | null
  cancellation_reason?: string | null
  completed_by?: LegacyFieldPerson | null
}

export interface FieldSheetPage {
  items: FieldSheet[]
  next_cursor: string | null
  header: FieldHeader
  total_count?: number | null
}

export interface FieldSheetQuery {
  limit?: number
  cursor?: string | null
  project_id?: string | null
  assigned_to_me?: boolean
  q?: string | null
  floor?: string | null
  view?: FieldView | null
  status?: string | null
  completed_within_days?: number | null
}

export interface FloorCount {
  floor: string | null
  count: number
}

export interface FollowUpCreate {
  state: FollowUpState
  method?: Method | null
  note: string
  photo_ids?: string[]
}

export interface FollowUpOut {
  id: string
  state: FollowUpState
  method: Method | null
  note: string
  photos: string[]
  created_by: Identity
  created_at: string
}

export interface FollowUpPhotoForm {
  sha256: string
  capture_source: CaptureSource
  captured_at?: string | null
  caption?: string | null
}

export interface FollowUpPhotoReceipt {
  id: string
  task_id: string
  item_id: string
  is_overview: boolean
  point_ids: string[]
  caption: string | null
  captured_at: string | null
  uploaded_at: string
  image_version: string | null
  capture_source: CaptureSource | null
  label_timezone: string
  layer: StoredLayer
  labels: LayerLabels
  layer_render: LayerRender
  variants: PhotoVariants
}

export interface HasRecordDetails {
  results: number
  drafts: number
  photos: number
  deficiencies: number
  corrections: number
}

export interface Identity {
  name_zh: string | null
  company_name: string | null
  department: string | null
  is_external_collaborator: boolean
}

export interface InIssuedReportDetails {
  report_id: string
  report_number: string
}

export interface IntakeInfo {
  arrival_date: string | null
  delivery_no: string | null
  storage_location: string | null
  received_qty: string | null
  received_qty_unit: string | null
}

export interface IntakeQuantities {
  rows: IntakeQuantityRow[]
  missing_qty_sheets: MissingQtySheet[]
  note: IntakeNote
}

export interface IntakeQuantityQuery {
  q?: string | null
  arrival_from?: string | null
  arrival_to?: string | null
}

export interface IntakeQuantityRow {
  name: string
  unit: string
  total_qty: string
  sheet_count: number
  unfinished_qty: string
  return_or_exchange_count: number
}

export interface InvalidTransitionDetails {
  task_ids: string[]
}

export interface ItemsIncompleteDetails {
  problems: CompletionProblem[]
}

export interface LatestReport {
  id: string
  number: string
  issued_at: string
}

export interface LayerLabels {
  project_name: string | null
  item_title: string | null
  location: string | null
  uploader_name: string | null
  uploaded_at: string | null
  captured_at: string | null
}

export interface LayerRender {
  render_state: RenderState | null
  effective_size: LayerSize | null
}

export interface LegacyFieldItemSummary {
  first_title: string | null
  item_count: number
}

export interface LegacyFieldPerson {
  name_zh: string | null
  is_me: boolean
  name_source?: string | null
}

export interface LegacyFollowUpLatest {
  id: string
  outcome: FollowUpState
  note: string
  created_at: string
}

export interface LegacyFollowUpSummary {
  status: DeficiencyState
  count: number
  latest: LegacyFollowUpLatest | null
}

export interface LegacyItemSummary {
  first_title: string | null
  count: number
}

export interface LegacyLocation {
  zone_name: string | null
  location_text: string | null
}

export interface LegacyRecordedBy {
  name_zh: string | null
  is_me: boolean
}

export interface LegacyTaskItem {
  id: string
  status: string
  needs_reinspection: boolean
  snapshots: Record<string, unknown>[]
  current_snapshot: Record<string, unknown> | null
}

export interface LifecycleImpact {
  state: string
  revision: number
  archived_at: string | null
  unfinished_task_count: number
  member_count: number
  completed_unreported_task_count: number
  pending_issue_report_count: number
}

export interface LocationInput {
  zone_id: string | null
  received_qty?: string | null
}

export interface MatrixCell {
  done: number
  total: number
  draft: number | null
  deficiency_open: number
}

export interface MatrixCells {
  INTAKE: MatrixCell | null
  BUILD: MatrixCell | null
  TEST: MatrixCell | null
}

export interface MatrixRow {
  system: string
  cells: MatrixCells
}

export interface MatrixTotal {
  done: number
  total: number
  deficiency_open: number
}

export interface MatrixTotals {
  INTAKE: MatrixTotal | null
  BUILD: MatrixTotal | null
  TEST: MatrixTotal | null
  all: MatrixTotal
}

export interface MeasurementFieldIn {
  id?: string | null
  client_id: string
  name: string
  field_type: FieldType
  unit?: string | null
  required?: boolean
  time_role?: TimeRole | null
}

export interface MeasurementInput {
  field_id: string
  value: string
}

export interface MeasurementValue {
  field_id: string
  value: string
  unit: string | null
}

export interface MissingQtySheet {
  id: string
  name: string
}

export interface NextStep {
  code: NextStepCode
  count: number
  pending: boolean
}

export interface NumericStandard {
  value: string | null
  condition: string
  unit: string
  tolerance: string | null
  range_form: string | null
  lower_bound: string | null
  upper_bound: string | null
  measurement_field_id: string | null
}

export interface NumericStandardIn {
  value?: string | null
  condition: string
  unit: string
  tolerance?: string | null
  range_form?: string | null
  lower_bound?: string | null
  upper_bound?: string | null
  measurement_field_client_id: string
}

export interface Onboarding {
  has_members: boolean
  has_checklists: boolean
  has_sheets: boolean
}

export interface OpenBatchRequest {
  mode: OpenMode
  rows: OpenRow[]
}

export interface OpenBatchResponse {
  creation_group_id: string
  mode: OpenMode
  count: number
  items: OpenedSheet[]
}

export interface OpenRow {
  name: string
  inspection_type: InspectionType
  system: SystemInput
  checklist_id: string
  phase?: Phase | null
  due_date?: string | null
  batch_id?: string | null
  location_text?: string | null
  assignee_id?: string | null
  arrival_date?: string | null
  delivery_no?: string | null
  storage_location?: string | null
  received_qty_unit?: string | null
  medium?: string | null
  test_pressure?: string | null
  locations: LocationInput[]
  from_task_id?: string | null
}

export interface OpenSheetImpact {
  id: string
  name: string
  status: SheetStatus
  points: PointChange[]
}

export interface OpenedSheet {
  row_index: number
  location_index: number
  sheet: Sheet
}

export interface OverdueInfo {
  is_overdue: boolean
  days: number
}

export interface OverdueSheetItem {
  project_id: string
  project_name: string
  sheet_id: string
  name: string
  due_date: string
  overdue_days: number
  status: SheetStatus
  assignee_name: string | null
}

export interface OverdueSheetPage {
  items: OverdueSheetItem[]
  next_cursor: string | null
}

export interface PageQuery {
  limit?: number
  cursor?: string | null
}

export interface PersonRef {
  id: string
  name_zh: string
}

export interface PhotoRef {
  id: string
  point_ids: string[]
  captured_at: string | null
}

export interface PhotoVariant {
  width: number
  height: number
  byte_size: number
  sha256: string
}

export interface PhotoVariants {
  field: PhotoVariant
  office: PhotoVariant
}

export interface PointChange {
  point_id: string
  change: ChangeKind
  has_result: boolean
  draft_count?: number
}

export interface PointFieldOut {
  id: string
  name: string
  field_type: FieldType
  unit: string | null
  required: boolean
  time_role: TimeRole | null
}

export interface PointIn {
  id?: string | null
  sequence: number
  title: string
  instruction: string
  text_standard?: TextStandardIn | null
  numeric_standard?: NumericStandardIn | null
  measurement_fields?: MeasurementFieldIn[]
  evidence_requirements: EvidenceRequirementIn[]
}

export interface PointMeasurementField {
  field_id: string
  name: string
  field_type: FieldType
  unit: string | null
  required: boolean
  time_role: TimeRole | null
}

export interface Progress {
  point_count: number
  judged_count: number
  complete_count: number
  draft_count: number | null
  fail_count: number
  na_count: number
}

export interface RecentInfo {
  inspection_type: InspectionType | null
}

export interface ReportRef {
  id: string
  number: string
  state: ReportState
}

export interface ResultConflict {
  error: ErrorBody
  current: ResultOut
}

export interface ResultGroup {
  item_id: string
  title: string
  points: ResultPoint[]
}

export interface ResultOut {
  point_id: string
  outcome: Outcome
  severity: Severity | null
  comment: string | null
  na_kind: NaKind | null
  na_reason: string | null
  recorded_by: LegacyRecordedBy
  follow_up?: LegacyFollowUpSummary | null
  measurements: MeasurementValue[]
  revision: number
  filled_by: Identity
  judged_by: Identity
  filled_by_me: boolean
  updated_at: string
  voided_at: string | null
  void_reason: string | null
}

export interface ResultPoint {
  point_id: string
  sequence: number
  title: string
  measurement_fields: PointMeasurementField[]
  result: ResultOut | null
}

export interface ResultPut {
  outcome: Outcome
  severity?: Severity | null
  comment?: string | null
  na_kind?: NaKind | null
  na_reason?: string | null
  measurements?: MeasurementInput[]
  expected_revision?: number | null
}

export interface ResultSheetOut {
  items: ResultGroup[]
  has_defects: boolean
}

export interface Sheet {
  id: string
  project_id: string
  name: string
  inspection_type: InspectionType
  system: SystemRef
  phase: Phase | null
  due_date: string | null
  batch: BatchRef | null
  checklist: ChecklistRef
  zone: ZoneRef | null
  location_text: string | null
  intake: IntakeInfo | null
  test: TestingInfo | null
  status: SheetStatus
  assignee: PersonRef | null
  started_by_user?: PersonRef | null
  dispatched_at: string | null
  started_at: string | null
  completed_at: string | null
  inspection_date: string | null
  cancelled: CancelledInfo | null
  progress: Progress
  deficiency: DeficiencySummary
  photo_count: number
  has_record: boolean
  overdue: OverdueInfo
  report_refs: ReportRef[]
  allowed_actions: SheetAction[]
  creation_group_id: string
  row_version: number
  created_at: string
  item_summary?: LegacyItemSummary | null
  items?: LegacyTaskItem[] | null
  inspection_level?: string | null
  assignee_id?: string | null
  zone_id?: string | null
  cancellation_reason?: string | null
  cancelled_from?: string | null
  started_by?: string | null
  completed_by?: string | null
  completed_by_user?: PersonRef | null
  has_defects?: boolean | null
  defect_count?: number | null
  improved_count?: number | null
  updated_at?: string | null
}

export interface SheetConflict {
  error: ErrorBody
  current: Sheet
}

export interface SheetDetail {
  id: string
  project_id: string
  name: string
  inspection_type: InspectionType
  system: SystemRef
  phase: Phase | null
  due_date: string | null
  batch: BatchRef | null
  checklist: ChecklistRef
  zone: ZoneRef | null
  location_text: string | null
  intake: IntakeInfo | null
  test: TestingInfo | null
  status: SheetStatus
  assignee: PersonRef | null
  started_by_user: PersonRef | null
  dispatched_at: string | null
  started_at: string | null
  completed_at: string | null
  inspection_date: string | null
  cancelled: CancelledInfo | null
  progress: Progress
  deficiency: DeficiencySummary
  photo_count: number
  has_record: boolean
  overdue: OverdueInfo
  report_refs: ReportRef[]
  allowed_actions: SheetAction[]
  creation_group_id: string
  row_version: number
  created_at: string
  item_summary?: LegacyItemSummary | null
  items?: LegacyTaskItem[] | null
  inspection_level?: string | null
  assignee_id?: string | null
  zone_id?: string | null
  cancellation_reason?: string | null
  cancelled_from?: string | null
  started_by?: string | null
  completed_by?: string | null
  completed_by_user: PersonRef | null
  has_defects?: boolean | null
  defect_count?: number | null
  improved_count?: number | null
  updated_at?: string | null
  points: SheetPoint[]
  actual_inspector: string | null
  proxy_entry: boolean
  last_photo: PhotoRef | null
}

export interface SheetEvent {
  id: string
  event_type: string
  occurred_at: string
  actor: EventActor
  summary: Record<string, unknown>
}

export interface SheetEventPage {
  items: SheetEvent[]
  next_cursor: string | null
}

export interface SheetList {
  items: Sheet[]
}

export interface SheetListQuery {
  limit?: number
  cursor?: string | null
  inspection_type?: InspectionType | null
  system_name?: string | null
  assignee_id?: string | AssigneeNone | null
  dispatched_by_me?: boolean | null
  in_report?: InReport | null
  batch_id?: string | null
  zone_id?: string | null
  q?: string | null
  name_exact?: string | null
  sort?: ListSort
  view?: ListView
  status?: LegacyTaskStatus | null
  needs_reinspection?: boolean | null
}

export interface SheetPage {
  items: Sheet[]
  next_cursor: string | null
}

export interface SheetPatch {
  expected_row_version: number
  name?: string | null
  system?: SystemInput | null
  phase?: Phase | null
  due_date?: string | null
  batch_id?: string | null
  location_text?: string | null
  zone_id?: string | null
  arrival_date?: string | null
  delivery_no?: string | null
  storage_location?: string | null
  received_qty?: string | null
  received_qty_unit?: string | null
  medium?: string | null
  test_pressure?: string | null
}

export interface SheetPoint {
  point_id: string
  sequence: number
  title: string
  instruction: string | null
  text_standard: TextStandard | null
  numeric_standard: NumericStandard | null
  measurement_fields: PointMeasurementField[]
  min_photos: number
  result: ResultOut | null
  draft: DraftOut | null
  needs_refill: boolean
  photo_count: number
}

export interface SheetStats {
  total: number
  by_type: TypeCounts
  by_system: SystemCount[]
  by_assignee: AssigneeCount[]
  by_view: ViewCounts
  voided_count: number
}

export interface SheetStatsQuery {
  inspection_type?: InspectionType | null
  system_name?: string | null
  assignee_id?: string | AssigneeNone | null
  dispatched_by_me?: boolean | null
  in_report?: InReport | null
  batch_id?: string | null
  zone_id?: string | null
  q?: string | null
  name_exact?: string | null
  view?: ListView
}

export interface StoredLayer {
  enabled: boolean
  corner: LayerCorner
  offset_x: number
  offset_y: number
  size: LayerSize
  style: LayerStyle
  border: boolean
  overrides: Record<string, unknown>
}

export interface SummaryCards {
  waiting: number
  deficiency_open: number
  reportable: number
  dispatched_by_me_open: number
  overdue: number
}

export interface SummaryMatrix {
  types: InspectionType[]
  rows: MatrixRow[]
  totals: MatrixTotals
}

export interface SummaryProject {
  id: string
  lifecycle_state: string
  project_code: string
  name: string
  company_role: string
}

export interface SummaryReports {
  pending_issue: number | null
  issued: number
  latest: LatestReport | null
}

export interface SystemCount {
  name: string
  count: number
  done: number
  total: number
  draft: number | null
}

export interface SystemInput {
  name: string
  code?: string | null
}

export interface SystemList {
  items: SystemOption[]
}

export interface SystemOption {
  code: string | null
  name: string
  source: SystemSource
}

export interface SystemRef {
  code: string | null
  name: string
}

export interface TaskCounts {
  DRAFT: number
  PENDING: number
  IN_PROGRESS: number
  COMPLETED: number
  CANCELLED: number
}

export interface TemplateListQuery {
  limit?: number
  cursor?: string | null
  inspection_type?: InspectionType | null
  include?: ChecklistInclude | null
}

export interface TemplateOption {
  id: string
  name: string
  category_name: string | null
  system: SystemRef | null
  inspection_type: InspectionType | null
  point_count: number
  instruction?: string | null
  inspection_points?: ChecklistPointOut[] | null
}

export interface TemplateOptionPage {
  items: TemplateOption[]
  next_cursor: string | null
}

export interface TestingInfo {
  medium: string | null
  test_pressure: string | null
}

export interface TextStandard {
  text: string
}

export interface TextStandardIn {
  text: string
}

export interface TypeCounts {
  INTAKE: number
  BUILD: number
  TEST: number
}

export interface UndoBatchRequest {
  creation_group_id: string
}

export interface UndoBlockedDetails {
  blocked: UndoBlockedItem[]
}

export interface UndoBlockedItem {
  task_id: string
  reason: UndoBlockReason
}

export interface ViewCounts {
  DRAFT: number | null
  PENDING: number
  IN_PROGRESS: number
  DEFICIENCY_OPEN: number
  OVERDUE: number
  COMPLETED_CLEAN: number
}

export interface WorkflowSummary {
  project: SummaryProject
  can_update_companies: boolean
  can_manage_lifecycle: boolean
  can_apply_templates: boolean
  can_view_intake_quantities: boolean
  viewer_project_role: ProjectRoleKey | null
  viewer_permission_codes: string[]
  member_count: number
  inspection_item_count: number
  zone_count: number
  task_counts: TaskCounts
  task_counts_visible: boolean
  pending_reinspection_task_count: number
  draft_tasks_missing_assignee: number
  cards: SummaryCards
  matrix: SummaryMatrix
  draft_count: number | null
  reports: SummaryReports
  onboarding: Onboarding
  next_steps: NextStep[]
  primary_step: NextStepCode | null
}

export interface ZoneBatchCreate {
  rows: ZoneCreate[]
}

export interface ZoneCreate {
  name: string
  floor?: string | null
}

export interface ZoneInUseDetails {
  sheet_count: number
}

export interface ZoneItem {
  id: string
  name: string
  floor: string | null
  kind: ZoneKind
  is_active: boolean
  sheet_count: number
}

export interface ZoneList {
  items: ZoneItem[]
}

export interface ZoneListQuery {
  include_inactive?: boolean
}

export interface ZonePatch {
  name?: string | null
  floor?: string | null
  is_active?: boolean | null
}

export interface ZoneRef {
  id: string
  name: string
  kind: ZoneKind
  floor: string | null
  is_active: boolean
}

export interface Models {
  AppliedChecklist: AppliedChecklist
  AppliedChecklistList: AppliedChecklistList
  ApplyChoiceDetails: ApplyChoiceDetails
  ApplyTemplateBody: ApplyTemplateBody
  AssignBody: AssignBody
  AssigneeCount: AssigneeCount
  BatchItem: BatchItem
  BatchList: BatchList
  BatchRef: BatchRef
  BatchTooLargeDetails: BatchTooLargeDetails
  BatchWrite: BatchWrite
  BulkConflictDetails: BulkConflictDetails
  BulkNaBody: BulkNaBody
  BulkNaResult: BulkNaResult
  CancelBody: CancelBody
  CancelledInfo: CancelledInfo
  ChecklistChangedDetails: ChecklistChangedDetails
  ChecklistCreate: ChecklistCreate
  ChecklistInUseDetails: ChecklistInUseDetails
  ChecklistListQuery: ChecklistListQuery
  ChecklistOut: ChecklistOut
  ChecklistPage: ChecklistPage
  ChecklistPatch: ChecklistPatch
  ChecklistPointOut: ChecklistPointOut
  ChecklistPreview: ChecklistPreview
  ChecklistPreviewBody: ChecklistPreviewBody
  ChecklistPreviewStaleDetails: ChecklistPreviewStaleDetails
  ChecklistRef: ChecklistRef
  ChecklistSheet: ChecklistSheet
  ChecklistSheetPage: ChecklistSheetPage
  ChecklistSource: ChecklistSource
  CompleteBody: CompleteBody
  CompletionCheck: CompletionCheck
  CompletionProblem: CompletionProblem
  CompletionSummary: CompletionSummary
  CorrectBasicsBody: CorrectBasicsBody
  CorrectionChanges: CorrectionChanges
  DeficiencyCreate: DeficiencyCreate
  DeficiencyList: DeficiencyList
  DeficiencyOut: DeficiencyOut
  DeficiencySummary: DeficiencySummary
  DispatchBatchRequest: DispatchBatchRequest
  DispatchBody: DispatchBody
  DraftConflict: DraftConflict
  DraftDelete: DraftDelete
  DraftList: DraftList
  DraftMeasurement: DraftMeasurement
  DraftOut: DraftOut
  DraftPut: DraftPut
  DuplicateCheckRequest: DuplicateCheckRequest
  DuplicateCheckResponse: DuplicateCheckResponse
  DuplicateMatch: DuplicateMatch
  DuplicateProbe: DuplicateProbe
  DuplicateResult: DuplicateResult
  ErrorBody: ErrorBody
  ErrorEnvelope: ErrorEnvelope
  EventActor: EventActor
  EvidenceRequirementIn: EvidenceRequirementIn
  EvidenceRequirementOut: EvidenceRequirementOut
  FieldAssigneeRef: FieldAssigneeRef
  FieldCounts: FieldCounts
  FieldError: FieldError
  FieldHeader: FieldHeader
  FieldPersonRef: FieldPersonRef
  FieldSheet: FieldSheet
  FieldSheetDetail: FieldSheetDetail
  FieldSheetPage: FieldSheetPage
  FieldSheetQuery: FieldSheetQuery
  FloorCount: FloorCount
  FollowUpCreate: FollowUpCreate
  FollowUpOut: FollowUpOut
  FollowUpPhotoForm: FollowUpPhotoForm
  FollowUpPhotoReceipt: FollowUpPhotoReceipt
  HasRecordDetails: HasRecordDetails
  Identity: Identity
  InIssuedReportDetails: InIssuedReportDetails
  IntakeInfo: IntakeInfo
  IntakeQuantities: IntakeQuantities
  IntakeQuantityQuery: IntakeQuantityQuery
  IntakeQuantityRow: IntakeQuantityRow
  InvalidTransitionDetails: InvalidTransitionDetails
  ItemsIncompleteDetails: ItemsIncompleteDetails
  LatestReport: LatestReport
  LayerLabels: LayerLabels
  LayerRender: LayerRender
  LegacyFieldItemSummary: LegacyFieldItemSummary
  LegacyFieldPerson: LegacyFieldPerson
  LegacyFollowUpLatest: LegacyFollowUpLatest
  LegacyFollowUpSummary: LegacyFollowUpSummary
  LegacyItemSummary: LegacyItemSummary
  LegacyLocation: LegacyLocation
  LegacyRecordedBy: LegacyRecordedBy
  LegacyTaskItem: LegacyTaskItem
  LifecycleImpact: LifecycleImpact
  LocationInput: LocationInput
  MatrixCell: MatrixCell
  MatrixCells: MatrixCells
  MatrixRow: MatrixRow
  MatrixTotal: MatrixTotal
  MatrixTotals: MatrixTotals
  MeasurementFieldIn: MeasurementFieldIn
  MeasurementInput: MeasurementInput
  MeasurementValue: MeasurementValue
  MissingQtySheet: MissingQtySheet
  NextStep: NextStep
  NumericStandard: NumericStandard
  NumericStandardIn: NumericStandardIn
  Onboarding: Onboarding
  OpenBatchRequest: OpenBatchRequest
  OpenBatchResponse: OpenBatchResponse
  OpenRow: OpenRow
  OpenSheetImpact: OpenSheetImpact
  OpenedSheet: OpenedSheet
  OverdueInfo: OverdueInfo
  OverdueSheetItem: OverdueSheetItem
  OverdueSheetPage: OverdueSheetPage
  PageQuery: PageQuery
  PersonRef: PersonRef
  PhotoRef: PhotoRef
  PhotoVariant: PhotoVariant
  PhotoVariants: PhotoVariants
  PointChange: PointChange
  PointFieldOut: PointFieldOut
  PointIn: PointIn
  PointMeasurementField: PointMeasurementField
  Progress: Progress
  RecentInfo: RecentInfo
  ReportRef: ReportRef
  ResultConflict: ResultConflict
  ResultGroup: ResultGroup
  ResultOut: ResultOut
  ResultPoint: ResultPoint
  ResultPut: ResultPut
  ResultSheetOut: ResultSheetOut
  Sheet: Sheet
  SheetConflict: SheetConflict
  SheetDetail: SheetDetail
  SheetEvent: SheetEvent
  SheetEventPage: SheetEventPage
  SheetList: SheetList
  SheetListQuery: SheetListQuery
  SheetPage: SheetPage
  SheetPatch: SheetPatch
  SheetPoint: SheetPoint
  SheetStats: SheetStats
  SheetStatsQuery: SheetStatsQuery
  StoredLayer: StoredLayer
  SummaryCards: SummaryCards
  SummaryMatrix: SummaryMatrix
  SummaryProject: SummaryProject
  SummaryReports: SummaryReports
  SystemCount: SystemCount
  SystemInput: SystemInput
  SystemList: SystemList
  SystemOption: SystemOption
  SystemRef: SystemRef
  TaskCounts: TaskCounts
  TemplateListQuery: TemplateListQuery
  TemplateOption: TemplateOption
  TemplateOptionPage: TemplateOptionPage
  TestingInfo: TestingInfo
  TextStandard: TextStandard
  TextStandardIn: TextStandardIn
  TypeCounts: TypeCounts
  UndoBatchRequest: UndoBatchRequest
  UndoBlockedDetails: UndoBlockedDetails
  UndoBlockedItem: UndoBlockedItem
  ViewCounts: ViewCounts
  WorkflowSummary: WorkflowSummary
  ZoneBatchCreate: ZoneBatchCreate
  ZoneCreate: ZoneCreate
  ZoneInUseDetails: ZoneInUseDetails
  ZoneItem: ZoneItem
  ZoneList: ZoneList
  ZoneListQuery: ZoneListQuery
  ZonePatch: ZonePatch
  ZoneRef: ZoneRef
}

// ---- 驗證用形狀（見 contract.ts）----
export const shapes: Record<string, ModelShape> = {
  AppliedChecklist: {
    id: 'uuid',
    project_id: 'uuid',
    source_template_name: 'string',
    source_category_name: 'string|null',
    source_system_name: 'string|null',
    applied_at: 'utc',
  },
  AppliedChecklistList: 'AppliedChecklist[]',
  ApplyChoiceDetails: {
    open_sheet_count: 'int',
  },
  ApplyTemplateBody: {
    template_id: 'uuid|null?',
    system_id: 'uuid|null?',
  },
  AssignBody: {
    assignee_id: 'uuid|null',
  },
  AssigneeCount: {
    id: 'uuid|null',
    name_zh: 'string|null',
    count: 'int',
  },
  BatchItem: {
    id: 'uuid',
    name: 'string',
    sheet_count: 'int',
  },
  BatchList: {
    items: 'BatchItem[]',
  },
  BatchRef: {
    id: 'uuid',
    name: 'string',
  },
  BatchTooLargeDetails: {
    limit: 'int',
    requested: 'int',
  },
  BatchWrite: {
    name: 'string',
  },
  BulkConflictDetails: {
    point_ids: 'uuid[]',
  },
  BulkNaBody: {
    point_ids: 'uuid[]',
    na_reason: 'string|null?',
  },
  BulkNaResult: {
    items: 'ResultOut[]',
    discarded_draft_count: 'int',
  },
  CancelBody: {
    reason: 'string',
  },
  CancelledInfo: {
    reason: 'string',
    from_status: 'SheetStatus',
    at: 'utc',
    by: 'PersonRef',
  },
  ChecklistChangedDetails: {
    content_version: 'string',
    updated_by: 'PersonRef|null',
    updated_at: 'utc',
  },
  ChecklistCreate: {
    title: 'string',
    instruction: 'string',
    inspection_type: 'InspectionType|null?',
    default_system: 'SystemInput|null?',
    inspection_points: 'PointIn[]',
  },
  ChecklistInUseDetails: {
    sheet_count: 'int',
    draft_count: 'int',
    with_record_count: 'int',
  },
  ChecklistListQuery: {
    limit: 'int?',
    cursor: 'string|null?',
    is_active: 'bool|null?',
    inspection_type: 'InspectionType|null?',
    q: 'string|null?',
    include: 'ChecklistInclude|null?',
    sort: 'ChecklistSort?',
  },
  ChecklistOut: {
    id: 'uuid',
    title: 'string',
    instruction: 'string',
    last_used_at: 'utc|null',
    last_system: 'SystemRef|null',
    inspection_type: 'InspectionType|null',
    default_system: 'SystemRef|null',
    is_active: 'bool',
    standard_revision: 'int',
    content_version: 'string',
    point_count: 'int',
    used_sheet_count: 'int|null',
    open_sheet_count: 'int|null',
    source: 'ChecklistSource|null',
    inspection_points: 'ChecklistPointOut[]|null',
  },
  ChecklistPage: {
    items: 'ChecklistOut[]',
    next_cursor: 'string|null',
    recent: 'RecentInfo|null',
  },
  ChecklistPatch: {
    title: 'string|null?',
    instruction: 'string|null?',
    inspection_type: 'InspectionType|null?',
    default_system: 'SystemInput|null?',
    inspection_points: 'PointIn[]|null?',
    content_version: 'string',
    preview_token: 'string|null?',
    apply_to_open_sheets: 'bool|null?',
    reinspect: 'bool|null?',
  },
  ChecklistPointOut: {
    id: 'uuid',
    sequence: 'int',
    title: 'string',
    instruction: 'string',
    text_standard: 'TextStandard|null',
    numeric_standard: 'NumericStandard|null',
    measurement_fields: 'PointFieldOut[]',
    evidence_requirements: 'EvidenceRequirementOut[]',
  },
  ChecklistPreview: {
    preview_token: 'string',
    completed_sheet_count: 'int',
    open_sheets: 'OpenSheetImpact[]',
    draft_count: 'int?',
  },
  ChecklistPreviewBody: {
    title: 'string|null?',
    instruction: 'string|null?',
    inspection_type: 'InspectionType|null?',
    default_system: 'SystemInput|null?',
    inspection_points: 'PointIn[]|null?',
    content_version: 'string',
  },
  ChecklistPreviewStaleDetails: {
    preview_token: 'string',
    completed_sheet_count: 'int',
    open_sheets: 'OpenSheetImpact[]',
    draft_count: 'int?',
  },
  ChecklistRef: {
    id: 'uuid',
    title: 'string',
  },
  ChecklistSheet: {
    id: 'uuid',
    name: 'string',
    status: 'SheetStatus',
    has_record: 'bool',
    zone_name: 'string|null',
  },
  ChecklistSheetPage: {
    items: 'ChecklistSheet[]',
    next_cursor: 'string|null',
  },
  ChecklistSource: {
    template_name: 'string',
    category_name: 'string|null',
    system_name: 'string|null',
  },
  CompleteBody: {
    proxy_entry: 'bool?',
    actual_inspector: 'string|null?',
    actual_inspector_identity_type: 'string|null?',
    actual_inspector_project_member_id: 'string|null?',
    inspection_date: 'date|null?',
  },
  CompletionCheck: {
    ready: 'bool',
    problems: 'CompletionProblem[]',
    summary: 'CompletionSummary',
  },
  CompletionProblem: {
    kind: 'ProblemKind',
    item_id: 'uuid|null',
    point_id: 'uuid|null',
    field: 'string|null?',
    reason: 'string|null?',
    measurement_field_id: 'uuid|null?',
    required: 'int|null?',
    covered: 'int|null?',
  },
  CompletionSummary: {
    point_count: 'int',
    answered_count: 'int',
    pass_count: 'int',
    fail_count: 'int',
    na_count: 'int',
  },
  CorrectBasicsBody: {
    expected_row_version: 'int',
    reason: 'string',
    changes: 'CorrectionChanges',
  },
  CorrectionChanges: {
    name: 'string|null?',
    zone_id: 'uuid|null?',
    location_text: 'string|null?',
    arrival_date: 'date|null?',
    delivery_no: 'string|null?',
    received_qty: 'decimal|null?',
    received_qty_unit: 'string|null?',
    inspection_date: 'date|null?',
  },
  DeficiencyCreate: {
    place_note: 'string|null?',
    description: 'string',
    severity: 'Severity',
  },
  DeficiencyList: {
    items: 'DeficiencyOut[]',
  },
  DeficiencyOut: {
    id: 'uuid',
    result_id: 'uuid',
    point_id: 'uuid',
    seq: 'int',
    place_note: 'string|null',
    description: 'string',
    severity: 'Severity',
    origin: 'DeficiencyOrigin',
    state: 'DeficiencyState',
    follow_ups: 'FollowUpOut[]',
    allowed_actions: 'DeficiencyAction[]',
  },
  DeficiencySummary: {
    total: 'int',
    open: 'int',
  },
  DispatchBatchRequest: {
    task_ids: 'uuid[]',
    assignee_id: 'uuid',
  },
  DispatchBody: {
    assignee_id: 'uuid|null?',
  },
  DraftConflict: {
    error: 'ErrorBody',
    current: 'DraftOut|null',
  },
  DraftDelete: {
    expected_version: 'int|null',
  },
  DraftList: {
    items: 'DraftOut[]',
  },
  DraftMeasurement: {
    field_id: 'uuid',
    value: 'string',
  },
  DraftOut: {
    point_id: 'uuid',
    version: 'int',
    comment: 'string|null',
    outcome: 'Outcome|null',
    severity: 'Severity|null',
    na_kind: 'NaKind|null',
    na_reason: 'string|null',
    measurements: 'DraftMeasurement[]',
    saved_by: 'PersonRef',
    updated_at: 'utc',
  },
  DraftPut: {
    expected_version: 'int|null',
    comment: 'string|null?',
    outcome: 'Outcome|null?',
    severity: 'Severity|null?',
    na_kind: 'NaKind|null?',
    na_reason: 'string|null?',
    measurements: 'DraftMeasurement[]?',
  },
  DuplicateCheckRequest: {
    items: 'DuplicateProbe[]',
  },
  DuplicateCheckResponse: {
    items: 'DuplicateResult[]',
  },
  DuplicateMatch: {
    id: 'uuid',
    status: 'SheetStatus',
    assignee_name: 'string|null',
    created_at: 'utc',
  },
  DuplicateProbe: {
    name: 'string',
    zone_id: 'uuid|null?',
  },
  DuplicateResult: {
    index: 'int',
    matches: 'DuplicateMatch[]',
  },
  ErrorBody: {
    code: 'string',
    fields: 'FieldError[]|null?',
    details: 'record|string[]|null?',
  },
  ErrorEnvelope: {
    error: 'ErrorBody',
  },
  EventActor: {
    id: 'uuid',
    name_zh: 'string',
  },
  EvidenceRequirementIn: {
    min_count: 'int?',
  },
  EvidenceRequirementOut: {
    id: 'uuid',
    evidence_type: 'string',
    required: 'bool',
    min_count: 'int',
    max_count: 'int|null',
  },
  FieldAssigneeRef: {
    name_zh: 'string',
    is_me: 'bool',
    is_active: 'bool',
  },
  FieldCounts: {
    WAITING: 'int',
    INCOMPLETE: 'int',
    DONE: 'int',
  },
  FieldError: {
    path: 'string',
    code: 'string',
  },
  FieldHeader: {
    counts: 'FieldCounts',
    floors: 'FloorCount[]',
    needs_after_photos: 'int',
  },
  FieldPersonRef: {
    name_zh: 'string',
    is_me: 'bool',
  },
  FieldSheet: {
    id: 'uuid',
    project_id: 'uuid',
    project_name: 'string',
    project_lifecycle_state: 'string',
    name: 'string',
    status: 'SheetStatus',
    inspection_type: 'InspectionType',
    system: 'SystemRef',
    zone: 'ZoneRef|null',
    location_text: 'string|null',
    assignee: 'PersonRef|null',
    suggested_assignee: 'FieldAssigneeRef|null?',
    started_by: 'FieldPersonRef|null?',
    dispatched_at: 'utc|null',
    completed_at: 'utc|null',
    due_date: 'date|null',
    overdue: 'OverdueInfo',
    progress: 'Progress',
    deficiency: 'DeficiencySummary',
    photo_count: 'int',
    location: 'LegacyLocation|null?',
    item_summary: 'LegacyFieldItemSummary|null?',
    has_defects: 'bool|null?',
  },
  FieldSheetDetail: {
    id: 'uuid',
    project_id: 'uuid',
    project_name: 'string',
    project_lifecycle_state: 'string',
    name: 'string',
    status: 'SheetStatus',
    inspection_type: 'InspectionType',
    system: 'SystemRef',
    zone: 'ZoneRef|null',
    location_text: 'string|null',
    assignee: 'PersonRef|null',
    suggested_assignee: 'FieldAssigneeRef|null?',
    started_by: 'FieldPersonRef|null?',
    dispatched_at: 'utc|null',
    completed_at: 'utc|null',
    due_date: 'date|null',
    overdue: 'OverdueInfo',
    progress: 'Progress',
    deficiency: 'DeficiencySummary',
    photo_count: 'int',
    location: 'LegacyLocation|null?',
    item_summary: 'LegacyFieldItemSummary|null?',
    has_defects: 'bool|null?',
    checklist: 'ChecklistRef',
    points: 'SheetPoint[]',
    started_at: 'utc|null',
    inspection_date: 'date|null',
    cancelled: 'CancelledInfo|null',
    actual_inspector: 'string|null',
    proxy_entry: 'bool',
    allowed_actions: 'SheetAction[]',
    row_version: 'int',
    last_photo: 'PhotoRef|null',
    items: 'record[]|null?',
    cancellation_reason: 'string|null?',
    completed_by: 'LegacyFieldPerson|null?',
  },
  FieldSheetPage: {
    items: 'FieldSheet[]',
    next_cursor: 'string|null',
    header: 'FieldHeader',
    total_count: 'int|null?',
  },
  FieldSheetQuery: {
    limit: 'int?',
    cursor: 'string|null?',
    project_id: 'uuid|null?',
    assigned_to_me: 'bool?',
    q: 'string|null?',
    floor: 'string|null?',
    view: 'FieldView|null?',
    status: 'string|null?',
    completed_within_days: 'int|null?',
  },
  FloorCount: {
    floor: 'string|null',
    count: 'int',
  },
  FollowUpCreate: {
    state: 'FollowUpState',
    method: 'Method|null?',
    note: 'string',
    photo_ids: 'uuid[]?',
  },
  FollowUpOut: {
    id: 'uuid',
    state: 'FollowUpState',
    method: 'Method|null',
    note: 'string',
    photos: 'uuid[]',
    created_by: 'Identity',
    created_at: 'utc',
  },
  FollowUpPhotoForm: {
    sha256: 'string',
    capture_source: 'CaptureSource',
    captured_at: 'utc|null?',
    caption: 'string|null?',
  },
  FollowUpPhotoReceipt: {
    id: 'uuid',
    task_id: 'uuid',
    item_id: 'uuid',
    is_overview: 'bool',
    point_ids: 'uuid[]',
    caption: 'string|null',
    captured_at: 'utc|null',
    uploaded_at: 'utc',
    image_version: 'string|null',
    capture_source: 'CaptureSource|null',
    label_timezone: 'string',
    layer: 'StoredLayer',
    labels: 'LayerLabels',
    layer_render: 'LayerRender',
    variants: 'PhotoVariants',
  },
  HasRecordDetails: {
    results: 'int',
    drafts: 'int',
    photos: 'int',
    deficiencies: 'int',
    corrections: 'int',
  },
  Identity: {
    name_zh: 'string|null',
    company_name: 'string|null',
    department: 'string|null',
    is_external_collaborator: 'bool',
  },
  InIssuedReportDetails: {
    report_id: 'uuid',
    report_number: 'string',
  },
  IntakeInfo: {
    arrival_date: 'date|null',
    delivery_no: 'string|null',
    storage_location: 'string|null',
    received_qty: 'decimal|null',
    received_qty_unit: 'string|null',
  },
  IntakeQuantities: {
    rows: 'IntakeQuantityRow[]',
    missing_qty_sheets: 'MissingQtySheet[]',
    note: 'IntakeNote',
  },
  IntakeQuantityQuery: {
    q: 'string|null?',
    arrival_from: 'date|null?',
    arrival_to: 'date|null?',
  },
  IntakeQuantityRow: {
    name: 'string',
    unit: 'string',
    total_qty: 'decimal',
    sheet_count: 'int',
    unfinished_qty: 'decimal',
    return_or_exchange_count: 'int',
  },
  InvalidTransitionDetails: {
    task_ids: 'uuid[]',
  },
  ItemsIncompleteDetails: {
    problems: 'CompletionProblem[]',
  },
  LatestReport: {
    id: 'uuid',
    number: 'string',
    issued_at: 'utc',
  },
  LayerLabels: {
    project_name: 'string|null',
    item_title: 'string|null',
    location: 'string|null',
    uploader_name: 'string|null',
    uploaded_at: 'utc|null',
    captured_at: 'utc|null',
  },
  LayerRender: {
    render_state: 'RenderState|null',
    effective_size: 'LayerSize|null',
  },
  LegacyFieldItemSummary: {
    first_title: 'string|null',
    item_count: 'int',
  },
  LegacyFieldPerson: {
    name_zh: 'string|null',
    is_me: 'bool',
    name_source: 'string|null?',
  },
  LegacyFollowUpLatest: {
    id: 'uuid',
    outcome: 'FollowUpState',
    note: 'string',
    created_at: 'utc',
  },
  LegacyFollowUpSummary: {
    status: 'DeficiencyState',
    count: 'int',
    latest: 'LegacyFollowUpLatest|null',
  },
  LegacyItemSummary: {
    first_title: 'string|null',
    count: 'int',
  },
  LegacyLocation: {
    zone_name: 'string|null',
    location_text: 'string|null',
  },
  LegacyRecordedBy: {
    name_zh: 'string|null',
    is_me: 'bool',
  },
  LegacyTaskItem: {
    id: 'uuid',
    status: 'string',
    needs_reinspection: 'bool',
    snapshots: 'record[]',
    current_snapshot: 'record|null',
  },
  LifecycleImpact: {
    state: 'string',
    revision: 'int',
    archived_at: 'utc|null',
    unfinished_task_count: 'int',
    member_count: 'int',
    completed_unreported_task_count: 'int',
    pending_issue_report_count: 'int',
  },
  LocationInput: {
    zone_id: 'uuid|null',
    received_qty: 'decimal|null?',
  },
  MatrixCell: {
    done: 'int',
    total: 'int',
    draft: 'int|null',
    deficiency_open: 'int',
  },
  MatrixCells: {
    INTAKE: 'MatrixCell|null',
    BUILD: 'MatrixCell|null',
    TEST: 'MatrixCell|null',
  },
  MatrixRow: {
    system: 'string',
    cells: 'MatrixCells',
  },
  MatrixTotal: {
    done: 'int',
    total: 'int',
    deficiency_open: 'int',
  },
  MatrixTotals: {
    INTAKE: 'MatrixTotal|null',
    BUILD: 'MatrixTotal|null',
    TEST: 'MatrixTotal|null',
    all: 'MatrixTotal',
  },
  MeasurementFieldIn: {
    id: 'uuid|null?',
    client_id: 'uuid',
    name: 'string',
    field_type: 'FieldType',
    unit: 'string|null?',
    required: 'bool?',
    time_role: 'TimeRole|null?',
  },
  MeasurementInput: {
    field_id: 'uuid',
    value: 'string',
  },
  MeasurementValue: {
    field_id: 'uuid',
    value: 'string',
    unit: 'string|null',
  },
  MissingQtySheet: {
    id: 'uuid',
    name: 'string',
  },
  NextStep: {
    code: 'NextStepCode',
    count: 'int',
    pending: 'bool',
  },
  NumericStandard: {
    value: 'string|null',
    condition: 'string',
    unit: 'string',
    tolerance: 'string|null',
    range_form: 'string|null',
    lower_bound: 'string|null',
    upper_bound: 'string|null',
    measurement_field_id: 'uuid|null',
  },
  NumericStandardIn: {
    value: 'string|null?',
    condition: 'string',
    unit: 'string',
    tolerance: 'string|null?',
    range_form: 'string|null?',
    lower_bound: 'string|null?',
    upper_bound: 'string|null?',
    measurement_field_client_id: 'uuid',
  },
  Onboarding: {
    has_members: 'bool',
    has_checklists: 'bool',
    has_sheets: 'bool',
  },
  OpenBatchRequest: {
    mode: 'OpenMode',
    rows: 'OpenRow[]',
  },
  OpenBatchResponse: {
    creation_group_id: 'uuid',
    mode: 'OpenMode',
    count: 'int',
    items: 'OpenedSheet[]',
  },
  OpenRow: {
    name: 'string',
    inspection_type: 'InspectionType',
    system: 'SystemInput',
    checklist_id: 'uuid',
    phase: 'Phase|null?',
    due_date: 'date|null?',
    batch_id: 'uuid|null?',
    location_text: 'string|null?',
    assignee_id: 'uuid|null?',
    arrival_date: 'date|null?',
    delivery_no: 'string|null?',
    storage_location: 'string|null?',
    received_qty_unit: 'string|null?',
    medium: 'string|null?',
    test_pressure: 'string|null?',
    locations: 'LocationInput[]',
    from_task_id: 'uuid|null?',
  },
  OpenSheetImpact: {
    id: 'uuid',
    name: 'string',
    status: 'SheetStatus',
    points: 'PointChange[]',
  },
  OpenedSheet: {
    row_index: 'int',
    location_index: 'int',
    sheet: 'Sheet',
  },
  OverdueInfo: {
    is_overdue: 'bool',
    days: 'int',
  },
  OverdueSheetItem: {
    project_id: 'uuid',
    project_name: 'string',
    sheet_id: 'uuid',
    name: 'string',
    due_date: 'date',
    overdue_days: 'int',
    status: 'SheetStatus',
    assignee_name: 'string|null',
  },
  OverdueSheetPage: {
    items: 'OverdueSheetItem[]',
    next_cursor: 'string|null',
  },
  PageQuery: {
    limit: 'int?',
    cursor: 'string|null?',
  },
  PersonRef: {
    id: 'uuid',
    name_zh: 'string',
  },
  PhotoRef: {
    id: 'uuid',
    point_ids: 'uuid[]',
    captured_at: 'utc|null',
  },
  PhotoVariant: {
    width: 'int',
    height: 'int',
    byte_size: 'int',
    sha256: 'string',
  },
  PhotoVariants: {
    field: 'PhotoVariant',
    office: 'PhotoVariant',
  },
  PointChange: {
    point_id: 'string',
    change: 'ChangeKind',
    has_result: 'bool',
    draft_count: 'int?',
  },
  PointFieldOut: {
    id: 'uuid',
    name: 'string',
    field_type: 'FieldType',
    unit: 'string|null',
    required: 'bool',
    time_role: 'TimeRole|null',
  },
  PointIn: {
    id: 'uuid|null?',
    sequence: 'int',
    title: 'string',
    instruction: 'string',
    text_standard: 'TextStandardIn|null?',
    numeric_standard: 'NumericStandardIn|null?',
    measurement_fields: 'MeasurementFieldIn[]?',
    evidence_requirements: 'EvidenceRequirementIn[]',
  },
  PointMeasurementField: {
    field_id: 'uuid',
    name: 'string',
    field_type: 'FieldType',
    unit: 'string|null',
    required: 'bool',
    time_role: 'TimeRole|null',
  },
  Progress: {
    point_count: 'int',
    judged_count: 'int',
    complete_count: 'int',
    draft_count: 'int|null',
    fail_count: 'int',
    na_count: 'int',
  },
  RecentInfo: {
    inspection_type: 'InspectionType|null',
  },
  ReportRef: {
    id: 'uuid',
    number: 'string',
    state: 'ReportState',
  },
  ResultConflict: {
    error: 'ErrorBody',
    current: 'ResultOut',
  },
  ResultGroup: {
    item_id: 'uuid',
    title: 'string',
    points: 'ResultPoint[]',
  },
  ResultOut: {
    point_id: 'uuid',
    outcome: 'Outcome',
    severity: 'Severity|null',
    comment: 'string|null',
    na_kind: 'NaKind|null',
    na_reason: 'string|null',
    recorded_by: 'LegacyRecordedBy',
    follow_up: 'LegacyFollowUpSummary|null?',
    measurements: 'MeasurementValue[]',
    revision: 'int',
    filled_by: 'Identity',
    judged_by: 'Identity',
    filled_by_me: 'bool',
    updated_at: 'utc',
    voided_at: 'utc|null',
    void_reason: 'string|null',
  },
  ResultPoint: {
    point_id: 'uuid',
    sequence: 'int',
    title: 'string',
    measurement_fields: 'PointMeasurementField[]',
    result: 'ResultOut|null',
  },
  ResultPut: {
    outcome: 'Outcome',
    severity: 'Severity|null?',
    comment: 'string|null?',
    na_kind: 'NaKind|null?',
    na_reason: 'string|null?',
    measurements: 'MeasurementInput[]?',
    expected_revision: 'int|null?',
  },
  ResultSheetOut: {
    items: 'ResultGroup[]',
    has_defects: 'bool',
  },
  Sheet: {
    id: 'uuid',
    project_id: 'uuid',
    name: 'string',
    inspection_type: 'InspectionType',
    system: 'SystemRef',
    phase: 'Phase|null',
    due_date: 'date|null',
    batch: 'BatchRef|null',
    checklist: 'ChecklistRef',
    zone: 'ZoneRef|null',
    location_text: 'string|null',
    intake: 'IntakeInfo|null',
    test: 'TestingInfo|null',
    status: 'SheetStatus',
    assignee: 'PersonRef|null',
    started_by_user: 'PersonRef|null?',
    dispatched_at: 'utc|null',
    started_at: 'utc|null',
    completed_at: 'utc|null',
    inspection_date: 'date|null',
    cancelled: 'CancelledInfo|null',
    progress: 'Progress',
    deficiency: 'DeficiencySummary',
    photo_count: 'int',
    has_record: 'bool',
    overdue: 'OverdueInfo',
    report_refs: 'ReportRef[]',
    allowed_actions: 'SheetAction[]',
    creation_group_id: 'uuid',
    row_version: 'int',
    created_at: 'utc',
    item_summary: 'LegacyItemSummary|null?',
    items: 'LegacyTaskItem[]|null?',
    inspection_level: 'string|null?',
    assignee_id: 'uuid|null?',
    zone_id: 'uuid|null?',
    cancellation_reason: 'string|null?',
    cancelled_from: 'string|null?',
    started_by: 'uuid|null?',
    completed_by: 'uuid|null?',
    completed_by_user: 'PersonRef|null?',
    has_defects: 'bool|null?',
    defect_count: 'int|null?',
    improved_count: 'int|null?',
    updated_at: 'utc|null?',
  },
  SheetConflict: {
    error: 'ErrorBody',
    current: 'Sheet',
  },
  SheetDetail: {
    id: 'uuid',
    project_id: 'uuid',
    name: 'string',
    inspection_type: 'InspectionType',
    system: 'SystemRef',
    phase: 'Phase|null',
    due_date: 'date|null',
    batch: 'BatchRef|null',
    checklist: 'ChecklistRef',
    zone: 'ZoneRef|null',
    location_text: 'string|null',
    intake: 'IntakeInfo|null',
    test: 'TestingInfo|null',
    status: 'SheetStatus',
    assignee: 'PersonRef|null',
    started_by_user: 'PersonRef|null',
    dispatched_at: 'utc|null',
    started_at: 'utc|null',
    completed_at: 'utc|null',
    inspection_date: 'date|null',
    cancelled: 'CancelledInfo|null',
    progress: 'Progress',
    deficiency: 'DeficiencySummary',
    photo_count: 'int',
    has_record: 'bool',
    overdue: 'OverdueInfo',
    report_refs: 'ReportRef[]',
    allowed_actions: 'SheetAction[]',
    creation_group_id: 'uuid',
    row_version: 'int',
    created_at: 'utc',
    item_summary: 'LegacyItemSummary|null?',
    items: 'LegacyTaskItem[]|null?',
    inspection_level: 'string|null?',
    assignee_id: 'uuid|null?',
    zone_id: 'uuid|null?',
    cancellation_reason: 'string|null?',
    cancelled_from: 'string|null?',
    started_by: 'uuid|null?',
    completed_by: 'uuid|null?',
    completed_by_user: 'PersonRef|null',
    has_defects: 'bool|null?',
    defect_count: 'int|null?',
    improved_count: 'int|null?',
    updated_at: 'utc|null?',
    points: 'SheetPoint[]',
    actual_inspector: 'string|null',
    proxy_entry: 'bool',
    last_photo: 'PhotoRef|null',
  },
  SheetEvent: {
    id: 'uuid',
    event_type: 'string',
    occurred_at: 'utc',
    actor: 'EventActor',
    summary: 'record',
  },
  SheetEventPage: {
    items: 'SheetEvent[]',
    next_cursor: 'string|null',
  },
  SheetList: {
    items: 'Sheet[]',
  },
  SheetListQuery: {
    limit: 'int?',
    cursor: 'string|null?',
    inspection_type: 'InspectionType|null?',
    system_name: 'string|null?',
    assignee_id: 'uuid|AssigneeNone|null?',
    dispatched_by_me: 'bool|null?',
    in_report: 'InReport|null?',
    batch_id: 'uuid|null?',
    zone_id: 'uuid|null?',
    q: 'string|null?',
    name_exact: 'string|null?',
    sort: 'ListSort?',
    view: 'ListView?',
    status: 'LegacyTaskStatus|null?',
    needs_reinspection: 'bool|null?',
  },
  SheetPage: {
    items: 'Sheet[]',
    next_cursor: 'string|null',
  },
  SheetPatch: {
    expected_row_version: 'int',
    name: 'string|null?',
    system: 'SystemInput|null?',
    phase: 'Phase|null?',
    due_date: 'date|null?',
    batch_id: 'uuid|null?',
    location_text: 'string|null?',
    zone_id: 'uuid|null?',
    arrival_date: 'date|null?',
    delivery_no: 'string|null?',
    storage_location: 'string|null?',
    received_qty: 'decimal|null?',
    received_qty_unit: 'string|null?',
    medium: 'string|null?',
    test_pressure: 'string|null?',
  },
  SheetPoint: {
    point_id: 'uuid',
    sequence: 'int',
    title: 'string',
    instruction: 'string|null',
    text_standard: 'TextStandard|null',
    numeric_standard: 'NumericStandard|null',
    measurement_fields: 'PointMeasurementField[]',
    min_photos: 'int',
    result: 'ResultOut|null',
    draft: 'DraftOut|null',
    needs_refill: 'bool',
    photo_count: 'int',
  },
  SheetStats: {
    total: 'int',
    by_type: 'TypeCounts',
    by_system: 'SystemCount[]',
    by_assignee: 'AssigneeCount[]',
    by_view: 'ViewCounts',
    voided_count: 'int',
  },
  SheetStatsQuery: {
    inspection_type: 'InspectionType|null?',
    system_name: 'string|null?',
    assignee_id: 'uuid|AssigneeNone|null?',
    dispatched_by_me: 'bool|null?',
    in_report: 'InReport|null?',
    batch_id: 'uuid|null?',
    zone_id: 'uuid|null?',
    q: 'string|null?',
    name_exact: 'string|null?',
    view: 'ListView?',
  },
  StoredLayer: {
    enabled: 'bool',
    corner: 'LayerCorner',
    offset_x: 'number',
    offset_y: 'number',
    size: 'LayerSize',
    style: 'LayerStyle',
    border: 'bool',
    overrides: 'record',
  },
  SummaryCards: {
    waiting: 'int',
    deficiency_open: 'int',
    reportable: 'int',
    dispatched_by_me_open: 'int',
    overdue: 'int',
  },
  SummaryMatrix: {
    types: 'InspectionType[]',
    rows: 'MatrixRow[]',
    totals: 'MatrixTotals',
  },
  SummaryProject: {
    id: 'uuid',
    lifecycle_state: 'string',
    project_code: 'string',
    name: 'string',
    company_role: 'string',
  },
  SummaryReports: {
    pending_issue: 'int|null',
    issued: 'int',
    latest: 'LatestReport|null',
  },
  SystemCount: {
    name: 'string',
    count: 'int',
    done: 'int',
    total: 'int',
    draft: 'int|null',
  },
  SystemInput: {
    name: 'string',
    code: 'string|null?',
  },
  SystemList: {
    items: 'SystemOption[]',
  },
  SystemOption: {
    code: 'string|null',
    name: 'string',
    source: 'SystemSource',
  },
  SystemRef: {
    code: 'string|null',
    name: 'string',
  },
  TaskCounts: {
    DRAFT: 'int',
    PENDING: 'int',
    IN_PROGRESS: 'int',
    COMPLETED: 'int',
    CANCELLED: 'int',
  },
  TemplateListQuery: {
    limit: 'int?',
    cursor: 'string|null?',
    inspection_type: 'InspectionType|null?',
    include: 'ChecklistInclude|null?',
  },
  TemplateOption: {
    id: 'uuid',
    name: 'string',
    category_name: 'string|null',
    system: 'SystemRef|null',
    inspection_type: 'InspectionType|null',
    point_count: 'int',
    instruction: 'string|null?',
    inspection_points: 'ChecklistPointOut[]|null?',
  },
  TemplateOptionPage: {
    items: 'TemplateOption[]',
    next_cursor: 'string|null',
  },
  TestingInfo: {
    medium: 'string|null',
    test_pressure: 'string|null',
  },
  TextStandard: {
    text: 'string',
  },
  TextStandardIn: {
    text: 'string',
  },
  TypeCounts: {
    INTAKE: 'int',
    BUILD: 'int',
    TEST: 'int',
  },
  UndoBatchRequest: {
    creation_group_id: 'uuid',
  },
  UndoBlockedDetails: {
    blocked: 'UndoBlockedItem[]',
  },
  UndoBlockedItem: {
    task_id: 'uuid',
    reason: 'UndoBlockReason',
  },
  ViewCounts: {
    DRAFT: 'int|null',
    PENDING: 'int',
    IN_PROGRESS: 'int',
    DEFICIENCY_OPEN: 'int',
    OVERDUE: 'int',
    COMPLETED_CLEAN: 'int',
  },
  WorkflowSummary: {
    project: 'SummaryProject',
    can_update_companies: 'bool',
    can_manage_lifecycle: 'bool',
    can_apply_templates: 'bool',
    can_view_intake_quantities: 'bool',
    viewer_project_role: 'ProjectRoleKey|null',
    viewer_permission_codes: 'string[]',
    member_count: 'int',
    inspection_item_count: 'int',
    zone_count: 'int',
    task_counts: 'TaskCounts',
    task_counts_visible: 'bool',
    pending_reinspection_task_count: 'int',
    draft_tasks_missing_assignee: 'int',
    cards: 'SummaryCards',
    matrix: 'SummaryMatrix',
    draft_count: 'int|null',
    reports: 'SummaryReports',
    onboarding: 'Onboarding',
    next_steps: 'NextStep[]',
    primary_step: 'NextStepCode|null',
  },
  ZoneBatchCreate: {
    rows: 'ZoneCreate[]',
  },
  ZoneCreate: {
    name: 'string',
    floor: 'string|null?',
  },
  ZoneInUseDetails: {
    sheet_count: 'int',
  },
  ZoneItem: {
    id: 'uuid',
    name: 'string',
    floor: 'string|null',
    kind: 'ZoneKind',
    is_active: 'bool',
    sheet_count: 'int',
  },
  ZoneList: {
    items: 'ZoneItem[]',
  },
  ZoneListQuery: {
    include_inactive: 'bool?',
  },
  ZonePatch: {
    name: 'string|null?',
    floor: 'string|null?',
    is_active: 'bool|null?',
  },
  ZoneRef: {
    id: 'uuid',
    name: 'string',
    kind: 'ZoneKind',
    floor: 'string|null',
    is_active: 'bool',
  },
}

// ---- 請求限制（與後端 schema 同源）----
export const inputConstraints: Record<
  string,
  Record<string, InputConstraint>
> = {
  BatchWrite: {
    name: {
      maxLength: 64,
      minLength: 1,
      trim: true,
    },
  },
  BulkNaBody: {
    point_ids: {
      maxItems: 200,
      minItems: 1,
    },
    na_reason: {
      maxLength: 2000,
    },
  },
  CancelBody: {
    reason: {
      maxLength: 200,
      minLength: 1,
      trim: true,
    },
  },
  ChecklistCreate: {
    title: {
      maxLength: 256,
      minLength: 1,
    },
    instruction: {
      maxLength: 2000,
    },
    inspection_points: {
      maxItems: 200,
      minItems: 1,
    },
  },
  ChecklistListQuery: {
    limit: {
      maximum: 100,
      minimum: 1,
    },
    cursor: {
      maxLength: 512,
    },
    q: {
      maxLength: 128,
      minLength: 0,
      trim: true,
    },
  },
  ChecklistPatch: {
    title: {
      maxLength: 256,
      minLength: 1,
    },
    instruction: {
      maxLength: 2000,
    },
    inspection_points: {
      maxItems: 200,
      minItems: 1,
    },
  },
  ChecklistPreviewBody: {
    title: {
      maxLength: 256,
      minLength: 1,
    },
    instruction: {
      maxLength: 2000,
    },
    inspection_points: {
      maxItems: 200,
      minItems: 1,
    },
  },
  CompleteBody: {
    actual_inspector: {
      maxLength: 400,
      minLength: 0,
      trim: true,
    },
    actual_inspector_identity_type: {
      maxLength: 32,
    },
    actual_inspector_project_member_id: {
      maxLength: 64,
    },
  },
  CorrectBasicsBody: {
    expected_row_version: {
      minimum: 1,
    },
    reason: {
      maxLength: 200,
      minLength: 1,
      trim: true,
    },
  },
  CorrectionChanges: {
    name: {
      maxLength: 128,
      minLength: 1,
      trim: true,
    },
    location_text: {
      maxLength: 256,
      minLength: 0,
      trim: true,
    },
    delivery_no: {
      maxLength: 64,
      minLength: 0,
      trim: true,
    },
    received_qty_unit: {
      maxLength: 16,
      minLength: 1,
      trim: true,
    },
  },
  DeficiencyCreate: {
    place_note: {
      maxLength: 200,
      minLength: 0,
      trim: true,
    },
    description: {
      maxLength: 1000,
      minLength: 1,
      trim: true,
    },
  },
  DispatchBatchRequest: {
    task_ids: {
      maxItems: 50,
      minItems: 1,
    },
  },
  DraftMeasurement: {
    value: {
      maxLength: 500,
    },
  },
  DraftPut: {
    comment: {
      maxLength: 4000,
    },
    na_reason: {
      maxLength: 2000,
    },
    measurements: {
      maxItems: 50,
    },
  },
  DuplicateCheckRequest: {
    items: {
      maxItems: 50,
      minItems: 1,
    },
  },
  DuplicateProbe: {
    name: {
      maxLength: 128,
      minLength: 1,
      trim: true,
    },
  },
  EvidenceRequirementIn: {
    min_count: {
      maximum: 1000,
      minimum: 1,
    },
  },
  FieldSheetQuery: {
    limit: {
      maximum: 100,
      minimum: 1,
    },
    cursor: {
      maxLength: 512,
    },
    q: {
      maxLength: 128,
      minLength: 0,
      trim: true,
    },
    floor: {
      maxLength: 32,
      minLength: 0,
      trim: true,
    },
    completed_within_days: {
      maximum: 90,
      minimum: 1,
    },
  },
  FollowUpCreate: {
    note: {
      maxLength: 1000,
      minLength: 1,
      trim: true,
    },
    photo_ids: {
      maxItems: 50,
    },
  },
  FollowUpPhotoForm: {
    sha256: {
      pattern: '^[0-9a-fA-F]{64}$',
    },
    caption: {
      maxLength: 500,
    },
  },
  IntakeQuantityQuery: {
    q: {
      maxLength: 128,
      minLength: 0,
      trim: true,
    },
  },
  MeasurementFieldIn: {
    name: {
      maxLength: 256,
      minLength: 1,
    },
    unit: {
      maxLength: 32,
    },
  },
  MeasurementInput: {
    value: {
      maxLength: 500,
    },
  },
  NumericStandardIn: {
    value: {
      maxLength: 64,
    },
    unit: {
      maxLength: 32,
      minLength: 1,
    },
    tolerance: {
      maxLength: 64,
    },
    lower_bound: {
      maxLength: 64,
    },
    upper_bound: {
      maxLength: 64,
    },
  },
  OpenBatchRequest: {
    rows: {
      maxItems: 200,
      minItems: 1,
    },
  },
  OpenRow: {
    name: {
      maxLength: 128,
      minLength: 1,
      trim: true,
    },
    location_text: {
      maxLength: 256,
      minLength: 0,
      trim: true,
    },
    delivery_no: {
      maxLength: 64,
      minLength: 0,
      trim: true,
    },
    storage_location: {
      maxLength: 128,
      minLength: 0,
      trim: true,
    },
    received_qty_unit: {
      maxLength: 16,
      minLength: 1,
      trim: true,
    },
    medium: {
      maxLength: 64,
      minLength: 0,
      trim: true,
    },
    test_pressure: {
      maxLength: 64,
      minLength: 0,
      trim: true,
    },
    locations: {
      maxItems: 50,
      minItems: 1,
    },
  },
  PageQuery: {
    limit: {
      maximum: 100,
      minimum: 1,
    },
    cursor: {
      maxLength: 512,
    },
  },
  PointIn: {
    sequence: {
      maximum: 32767,
      minimum: 1,
    },
    title: {
      maxLength: 256,
    },
    instruction: {
      maxLength: 2000,
    },
    measurement_fields: {
      maxItems: 50,
    },
    evidence_requirements: {
      maxItems: 1,
      minItems: 1,
    },
  },
  ResultPut: {
    comment: {
      maxLength: 4000,
    },
    na_reason: {
      maxLength: 2000,
    },
    measurements: {
      maxItems: 50,
    },
  },
  SheetListQuery: {
    limit: {
      maximum: 100,
      minimum: 1,
    },
    cursor: {
      maxLength: 512,
    },
    system_name: {
      maxLength: 64,
      minLength: 0,
      trim: true,
    },
    q: {
      maxLength: 128,
      minLength: 0,
      trim: true,
    },
    name_exact: {
      maxLength: 128,
      minLength: 0,
      trim: true,
    },
  },
  SheetPatch: {
    expected_row_version: {
      minimum: 1,
    },
    name: {
      maxLength: 128,
      minLength: 1,
      trim: true,
    },
    location_text: {
      maxLength: 256,
      minLength: 0,
      trim: true,
    },
    delivery_no: {
      maxLength: 64,
      minLength: 0,
      trim: true,
    },
    storage_location: {
      maxLength: 128,
      minLength: 0,
      trim: true,
    },
    received_qty_unit: {
      maxLength: 16,
      minLength: 1,
      trim: true,
    },
    medium: {
      maxLength: 64,
      minLength: 0,
      trim: true,
    },
    test_pressure: {
      maxLength: 64,
      minLength: 0,
      trim: true,
    },
  },
  SheetStatsQuery: {
    system_name: {
      maxLength: 64,
      minLength: 0,
      trim: true,
    },
    q: {
      maxLength: 128,
      minLength: 0,
      trim: true,
    },
    name_exact: {
      maxLength: 128,
      minLength: 0,
      trim: true,
    },
  },
  SystemInput: {
    name: {
      maxLength: 64,
      minLength: 1,
      trim: true,
    },
    code: {
      pattern: '^[A-Za-z0-9_-]{1,16}$',
      trim: true,
    },
  },
  TemplateListQuery: {
    limit: {
      maximum: 100,
      minimum: 1,
    },
    cursor: {
      maxLength: 512,
    },
  },
  TextStandardIn: {
    text: {
      maxLength: 2000,
      minLength: 1,
    },
  },
  ZoneBatchCreate: {
    rows: {
      maxItems: 100,
      minItems: 1,
    },
  },
  ZoneCreate: {
    name: {
      maxLength: 128,
      minLength: 1,
      trim: true,
    },
    floor: {
      maxLength: 32,
      minLength: 0,
      trim: true,
    },
  },
  ZonePatch: {
    name: {
      maxLength: 128,
      minLength: 1,
      trim: true,
    },
    floor: {
      maxLength: 32,
      minLength: 0,
      trim: true,
    },
  },
}

// ---- 端點表（規格「端點總表」）----
export const endpoints = {
  'lifecycle.get': {
    n: 53,
    method: 'GET',
    path: '/projects/{pid}/lifecycle',
    permission: 'project_member.manage',
    statuses: [200],
    query: null,
    request: null,
    response: 'LifecycleImpact',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'zones.list': {
    n: 1,
    method: 'GET',
    path: '/projects/{pid}/zones',
    permission: 'project_zone.read',
    statuses: [200],
    query: 'ZoneListQuery',
    request: null,
    response: 'ZoneList',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'zones.create': {
    n: 2,
    method: 'POST',
    path: '/projects/{pid}/zones',
    permission: 'project_zone.manage',
    statuses: [201],
    query: null,
    request: 'ZoneCreate',
    response: 'ZoneItem',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'zones.batch_create': {
    n: 3,
    method: 'POST',
    path: '/projects/{pid}/zones:batch-create',
    permission: 'project_zone.manage',
    statuses: [201],
    query: null,
    request: 'ZoneBatchCreate',
    response: 'ZoneList',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'zones.update': {
    n: 4,
    method: 'PATCH',
    path: '/projects/{pid}/zones/{zone_id}',
    permission: 'project_zone.manage',
    statuses: [200],
    query: null,
    request: 'ZonePatch',
    response: 'ZoneItem',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'zones.delete': {
    n: 5,
    method: 'DELETE',
    path: '/projects/{pid}/zones/{zone_id}',
    permission: 'project_zone.manage',
    statuses: [204],
    query: null,
    request: null,
    response: null,
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'batches.list': {
    n: 6,
    method: 'GET',
    path: '/projects/{pid}/inspection-batches',
    permission: 'inspection_task.read',
    statuses: [200],
    query: null,
    request: null,
    response: 'BatchList',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'batches.create': {
    n: 7,
    method: 'POST',
    path: '/projects/{pid}/inspection-batches',
    permission: 'inspection_task.manage',
    statuses: [201],
    query: null,
    request: 'BatchWrite',
    response: 'BatchItem',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'batches.rename': {
    n: 8,
    method: 'PATCH',
    path: '/projects/{pid}/inspection-batches/{batch_id}',
    permission: 'inspection_task.manage',
    statuses: [200],
    query: null,
    request: 'BatchWrite',
    response: 'BatchItem',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'batches.delete': {
    n: 9,
    method: 'DELETE',
    path: '/projects/{pid}/inspection-batches/{batch_id}',
    permission: 'inspection_task.manage',
    statuses: [204],
    query: null,
    request: null,
    response: null,
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'systems.list': {
    n: 10,
    method: 'GET',
    path: '/projects/{pid}/inspection-systems',
    permission: 'project_inspection_item.read',
    statuses: [200],
    query: null,
    request: null,
    response: 'SystemList',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'sheets.create_batch': {
    n: 11,
    method: 'POST',
    path: '/projects/{pid}/inspection-tasks:create-batch',
    permission: 'inspection_task.create',
    statuses: [201, 200],
    query: null,
    request: 'OpenBatchRequest',
    response: 'OpenBatchResponse',
    conflict: null,
    idempotent: true,
    multipart: false,
  },
  'sheets.check_duplicates': {
    n: 12,
    method: 'POST',
    path: '/projects/{pid}/inspection-tasks:check-duplicates',
    permission: 'inspection_task.create',
    statuses: [200],
    query: null,
    request: 'DuplicateCheckRequest',
    response: 'DuplicateCheckResponse',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'sheets.dispatch_batch': {
    n: 13,
    method: 'POST',
    path: '/projects/{pid}/inspection-tasks:dispatch-batch',
    permission: 'inspection_task.dispatch',
    statuses: [200],
    query: null,
    request: 'DispatchBatchRequest',
    response: 'SheetList',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'sheets.undo_batch': {
    n: 14,
    method: 'POST',
    path: '/projects/{pid}/inspection-tasks:undo-batch',
    permission: 'inspection_task.delete',
    statuses: [204],
    query: null,
    request: 'UndoBatchRequest',
    response: null,
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'sheets.list': {
    n: 15,
    method: 'GET',
    path: '/projects/{pid}/inspection-tasks',
    permission: 'inspection_task.read',
    statuses: [200],
    query: 'SheetListQuery',
    request: null,
    response: 'SheetPage',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'sheets.stats': {
    n: 16,
    method: 'GET',
    path: '/projects/{pid}/inspection-task-stats',
    permission: 'inspection_task.read',
    statuses: [200],
    query: 'SheetStatsQuery',
    request: null,
    response: 'SheetStats',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'sheets.get': {
    n: 17,
    method: 'GET',
    path: '/inspection-tasks/{id}',
    permission: 'inspection_task.read',
    statuses: [200],
    query: null,
    request: null,
    response: 'SheetDetail',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'sheets.update': {
    n: 18,
    method: 'PATCH',
    path: '/inspection-tasks/{id}',
    permission: 'inspection_task.manage',
    statuses: [200],
    query: null,
    request: 'SheetPatch',
    response: 'Sheet',
    conflict: 'SheetConflict',
    idempotent: false,
    multipart: false,
  },
  'sheets.dispatch': {
    n: 19,
    method: 'POST',
    path: '/inspection-tasks/{id}:dispatch',
    permission: 'inspection_task.dispatch',
    statuses: [200],
    query: null,
    request: 'DispatchBody',
    response: 'Sheet',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'sheets.assign': {
    n: 20,
    method: 'POST',
    path: '/inspection-tasks/{id}:assign',
    permission: 'inspection_task.assign',
    statuses: [200],
    query: null,
    request: 'AssignBody',
    response: 'Sheet',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'sheets.start': {
    n: 21,
    method: 'POST',
    path: '/inspection-tasks/{id}:start',
    permission: 'inspection_task.inspect',
    statuses: [200],
    query: null,
    request: null,
    response: 'Sheet',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'sheets.complete': {
    n: 22,
    method: 'POST',
    path: '/inspection-tasks/{id}:complete',
    permission: 'inspection_task.inspect',
    statuses: [200],
    query: null,
    request: 'CompleteBody',
    response: 'Sheet',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'sheets.cancel': {
    n: 23,
    method: 'POST',
    path: '/inspection-tasks/{id}:cancel',
    permission: 'inspection_task.cancel',
    statuses: [200],
    query: null,
    request: 'CancelBody',
    response: 'Sheet',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'sheets.restore': {
    n: 24,
    method: 'POST',
    path: '/inspection-tasks/{id}:restore',
    permission: 'inspection_task.cancel',
    statuses: [200],
    query: null,
    request: null,
    response: 'Sheet',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'sheets.delete': {
    n: 25,
    method: 'DELETE',
    path: '/inspection-tasks/{id}',
    permission: 'inspection_task.delete',
    statuses: [204],
    query: null,
    request: null,
    response: null,
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'sheets.correct_basics': {
    n: 26,
    method: 'POST',
    path: '/inspection-tasks/{id}:correct-basics',
    permission: 'inspection_task.manage',
    statuses: [200],
    query: null,
    request: 'CorrectBasicsBody',
    response: 'Sheet',
    conflict: 'SheetConflict',
    idempotent: false,
    multipart: false,
  },
  'results.list': {
    n: 27,
    method: 'GET',
    path: '/inspection-tasks/{id}/results',
    permission: 'inspection_result.read',
    statuses: [200],
    query: null,
    request: null,
    response: 'ResultSheetOut',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'results.put': {
    n: 28,
    method: 'PUT',
    path: '/inspection-tasks/{id}/results/{point_id}',
    permission: 'inspection_task.inspect',
    statuses: [200, 201],
    query: null,
    request: 'ResultPut',
    response: 'ResultOut',
    conflict: 'ResultConflict',
    idempotent: false,
    multipart: false,
  },
  'results.bulk_na': {
    n: 29,
    method: 'POST',
    path: '/inspection-tasks/{id}/results:bulk-na',
    permission: 'inspection_task.inspect',
    statuses: [200],
    query: null,
    request: 'BulkNaBody',
    response: 'BulkNaResult',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'drafts.list': {
    n: 30,
    method: 'GET',
    path: '/inspection-tasks/{id}/result-drafts',
    permission: 'inspection_task.inspect',
    statuses: [200],
    query: null,
    request: null,
    response: 'DraftList',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'drafts.put': {
    n: 31,
    method: 'PUT',
    path: '/inspection-tasks/{id}/result-drafts/{point_id}',
    permission: 'inspection_task.inspect',
    statuses: [200, 201],
    query: null,
    request: 'DraftPut',
    response: 'DraftOut',
    conflict: 'DraftConflict',
    idempotent: false,
    multipart: false,
  },
  'drafts.delete': {
    n: 32,
    method: 'DELETE',
    path: '/inspection-tasks/{id}/result-drafts/{point_id}',
    permission: 'inspection_task.inspect',
    statuses: [204],
    query: null,
    request: 'DraftDelete',
    response: null,
    conflict: 'DraftConflict',
    idempotent: false,
    multipart: false,
  },
  'completion_check.get': {
    n: 33,
    method: 'GET',
    path: '/field/inspection-tasks/{id}/completion-check',
    permission: 'inspection_task.inspect',
    statuses: [200],
    query: null,
    request: null,
    response: 'CompletionCheck',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'deficiencies.list': {
    n: 34,
    method: 'GET',
    path: '/inspection-tasks/{id}/deficiencies',
    permission: 'inspection_result.read',
    statuses: [200],
    query: null,
    request: null,
    response: 'DeficiencyList',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'deficiencies.create': {
    n: 35,
    method: 'POST',
    path: '/inspection-tasks/{id}/results/{point_id}/deficiencies',
    permission: 'inspection_result.follow_up',
    statuses: [201, 200],
    query: null,
    request: 'DeficiencyCreate',
    response: 'DeficiencyOut',
    conflict: null,
    idempotent: true,
    multipart: false,
  },
  'follow_ups.create': {
    n: 36,
    method: 'POST',
    path: '/inspection-tasks/{id}/deficiencies/{deficiency_id}/follow-ups',
    permission: 'inspection_task.inspect',
    statuses: [201, 200],
    query: null,
    request: 'FollowUpCreate',
    response: 'FollowUpOut',
    conflict: null,
    idempotent: true,
    multipart: false,
  },
  'follow_ups.upload_photo': {
    n: 37,
    method: 'POST',
    path: '/inspection-tasks/{id}/deficiencies/{deficiency_id}/follow-up-photos',
    permission: 'inspection_task.inspect',
    statuses: [201, 200],
    query: null,
    request: 'FollowUpPhotoForm',
    response: 'FollowUpPhotoReceipt',
    conflict: null,
    idempotent: true,
    multipart: true,
  },
  'checklists.preview_change': {
    n: 38,
    method: 'POST',
    path: '/projects/{pid}/inspection-items/{item_id}:preview-change',
    permission: 'project_inspection_item.edit',
    statuses: [200],
    query: null,
    request: 'ChecklistPreviewBody',
    response: 'ChecklistPreview',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'checklists.update': {
    n: 39,
    method: 'PATCH',
    path: '/projects/{pid}/inspection-items/{item_id}',
    permission: 'project_inspection_item.edit',
    statuses: [200],
    query: null,
    request: 'ChecklistPatch',
    response: 'ChecklistOut',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'summary.get': {
    n: 40,
    method: 'GET',
    path: '/projects/{pid}/workflow-summary',
    permission: 'project.read',
    statuses: [200],
    query: null,
    request: null,
    response: 'WorkflowSummary',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'intake_quantities.get': {
    n: 41,
    method: 'GET',
    path: '/projects/{pid}/intake-quantities',
    permission: 'role:manager|viewer',
    statuses: [200],
    query: 'IntakeQuantityQuery',
    request: null,
    response: 'IntakeQuantities',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'field.sheets.list': {
    n: 42,
    method: 'GET',
    path: '/field/inspection-tasks',
    permission: 'inspection_task.inspect',
    statuses: [200],
    query: 'FieldSheetQuery',
    request: null,
    response: 'FieldSheetPage',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'field.sheets.get': {
    n: 43,
    method: 'GET',
    path: '/field/inspection-tasks/{id}',
    permission: 'inspection_task.inspect',
    statuses: [200],
    query: null,
    request: null,
    response: 'FieldSheetDetail',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'overdue_sheets.list': {
    n: 44,
    method: 'GET',
    path: '/admin/dashboard/overdue-sheets',
    permission: 'admin_dashboard.read',
    statuses: [200],
    query: 'PageQuery',
    request: null,
    response: 'OverdueSheetPage',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'sheets.events': {
    n: 45,
    method: 'GET',
    path: '/inspection-tasks/{id}/events',
    permission: 'inspection_result.read_history',
    statuses: [200],
    query: 'PageQuery',
    request: null,
    response: 'SheetEventPage',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'checklists.list': {
    n: 46,
    method: 'GET',
    path: '/projects/{pid}/inspection-items',
    permission: 'project_inspection_item.read',
    statuses: [200],
    query: 'ChecklistListQuery',
    request: null,
    response: 'ChecklistPage',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'checklists.create': {
    n: 47,
    method: 'POST',
    path: '/projects/{pid}/inspection-items',
    permission: 'project_inspection_item.edit',
    statuses: [201],
    query: null,
    request: 'ChecklistCreate',
    response: 'ChecklistOut',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'checklists.deactivate': {
    n: 48,
    method: 'POST',
    path: '/projects/{pid}/inspection-items/{item_id}:deactivate',
    permission: 'project_inspection_item.edit',
    statuses: [200],
    query: null,
    request: null,
    response: 'ChecklistOut',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'checklists.activate': {
    n: 48,
    method: 'POST',
    path: '/projects/{pid}/inspection-items/{item_id}:activate',
    permission: 'project_inspection_item.edit',
    statuses: [200],
    query: null,
    request: null,
    response: 'ChecklistOut',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'checklists.delete': {
    n: 49,
    method: 'DELETE',
    path: '/projects/{pid}/inspection-items/{item_id}',
    permission: 'project_inspection_item.edit',
    statuses: [204],
    query: null,
    request: null,
    response: null,
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'checklists.apply_template': {
    n: 50,
    method: 'POST',
    path: '/projects/{pid}/inspection-items:apply-template',
    permission: 'template.apply',
    statuses: [201],
    query: null,
    request: 'ApplyTemplateBody',
    response: 'AppliedChecklistList',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'templates.list': {
    n: 51,
    method: 'GET',
    path: '/projects/{pid}/templates',
    permission: 'template.apply',
    statuses: [200],
    query: 'TemplateListQuery',
    request: null,
    response: 'TemplateOptionPage',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
  'checklists.sheets': {
    n: 52,
    method: 'GET',
    path: '/projects/{pid}/inspection-items/{item_id}/tasks',
    permission: 'project_inspection_item.read',
    statuses: [200],
    query: 'PageQuery',
    request: null,
    response: 'ChecklistSheetPage',
    conflict: null,
    idempotent: false,
    multipart: false,
  },
} as const

// ---- 有型別的 error.details（錯誤碼 → 模型）----
export const errorDetails: Record<string, string> = {
  'zones.delete|project_zone.in_use': 'ZoneInUseDetails',
  'sheets.create_batch|inspection_task.batch_too_large':
    'BatchTooLargeDetails',
  'sheets.dispatch_batch|inspection_task.invalid_transition':
    'InvalidTransitionDetails',
  'sheets.undo_batch|inspection_task.undo_blocked': 'UndoBlockedDetails',
  'sheets.cancel|inspection_task.in_issued_report': 'InIssuedReportDetails',
  'sheets.delete|inspection_task.has_record': 'HasRecordDetails',
  'sheets.complete|inspection_task.items_incomplete': 'ItemsIncompleteDetails',
  'results.bulk_na|inspection_result.bulk_conflict': 'BulkConflictDetails',
  'checklists.update|project_inspection_item.apply_choice_required':
    'ApplyChoiceDetails',
  'checklists.update|project_inspection_item.preview_stale':
    'ChecklistPreviewStaleDetails',
  'checklists.preview_change|project_inspection_item.changed':
    'ChecklistChangedDetails',
  'checklists.update|project_inspection_item.changed':
    'ChecklistChangedDetails',
  'checklists.delete|project_inspection_item.in_use': 'ChecklistInUseDetails',
}
