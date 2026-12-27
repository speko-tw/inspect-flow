import { newIdempotencyKey } from '../../field/uploadQueue/idempotencyKey'
import { ManagementApiError } from '../api'
import type { ProjectItemData } from '../projectItems/api'
import type { Project } from '../projects/api'
import type {
  InspectionPlan,
  InspectionTask,
  TaskInspectionItem,
  PlanStatus,
  PlanningClient,
  ProjectZone,
  SuggestedAssignee,
  UpdateLocationInput,
  UpdateTaskNameInput,
  UpdateTaskItemsInput,
} from './api'

interface TaskLocation {
  zone: { id: string; name: string } | null
  location_text: string | null
}

interface MockPlan extends InspectionPlan {
  tasks: InspectionTask[]
}

interface PlanCursorKey {
  createdAtMicros: number
  id: string
}

const PLAN_PAGE_LIMIT = 100
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const PAGE_CURSOR_TIME_PATTERN =
  /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})\.(\d{6})\+00:00$/

function encodeBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
}

function decodeBase64Url(value: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('invalid cursor')
  const base64 = value.replaceAll('-', '+').replaceAll('_', '/')
  const padding = (4 - (base64.length % 4)) % 4
  const decoded = atob(base64 + '='.repeat(padding))
  const bytes = Uint8Array.from(decoded, (character) =>
    character.charCodeAt(0),
  )
  const result = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  if (encodeBase64Url(result) !== value) throw new Error('noncanonical cursor')
  return result
}

function cursorTimestamp(createdAt: string): string {
  const match = createdAt.match(
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(?:Z|\+00:00)$/,
  )
  if (!match) throw new Error('invalid mock plan timestamp')
  return `${match[1]}.${(match[2] ?? '').padEnd(6, '0')}+00:00`
}

function timestampMicros(timestamp: string): number {
  const match = timestamp.match(PAGE_CURSOR_TIME_PATTERN)
  if (!match) throw new Error('invalid cursor timestamp')
  const milliseconds = Date.parse(`${match[1]}Z`)
  if (
    Number(match[1].slice(0, 4)) === 0 ||
    !Number.isFinite(milliseconds) ||
    new Date(milliseconds).toISOString().slice(0, 19) !== match[1]
  ) {
    throw new Error('invalid cursor timestamp')
  }
  return milliseconds * 1000 + Number(match[2])
}

function encodePlanCursor(createdAt: string, id: string): string {
  return encodeBase64Url(JSON.stringify({ t: cursorTimestamp(createdAt), id }))
}

function decodePlanCursor(cursor: string): PlanCursorKey {
  try {
    const payload: unknown = JSON.parse(decodeBase64Url(cursor))
    if (
      typeof payload !== 'object' ||
      payload === null ||
      Array.isArray(payload) ||
      Object.keys(payload).length !== 2 ||
      !('t' in payload) ||
      !('id' in payload) ||
      typeof payload.t !== 'string' ||
      typeof payload.id !== 'string' ||
      !UUID_PATTERN.test(payload.id)
    ) {
      throw new Error('invalid cursor payload')
    }
    const createdAtMicros = timestampMicros(payload.t)
    if (encodePlanCursor(payload.t, payload.id) !== cursor) {
      throw new Error('noncanonical cursor')
    }
    return { createdAtMicros, id: payload.id }
  } catch {
    throw new ManagementApiError(422, 'request.validation_failed')
  }
}

const PROJECTS: Pick<Project, 'id' | 'name'>[] = [
  { id: 'project-demo-1', name: '示範工程 A' },
  { id: 'project-demo-2', name: '示範工程 B' },
]

const ITEMS: Record<string, ProjectItemData[]> = {
  'project-demo-1': [
    {
      id: 'item-demo-1',
      project_id: 'project-demo-1',
      source_template_name: '示範範本',
      applied_at: '2026-10-10T00:00:00Z',
      inspection_points: [],
      sequence: 1,
      title: '混凝土外觀',
      instruction: '確認表面無明顯裂縫或蜂窩。',
    },
    {
      id: 'item-demo-2',
      project_id: 'project-demo-1',
      source_template_name: '示範範本',
      applied_at: '2026-10-10T00:00:00Z',
      inspection_points: [],
      sequence: 2,
      title: '鋼筋保護層',
      instruction: '依核定圖說檢查保護層厚度。',
    },
    {
      id: 'item-demo-3',
      project_id: 'project-demo-1',
      source_template_name: '示範範本',
      applied_at: '2026-10-10T00:00:00Z',
      inspection_points: [],
      sequence: 3,
      title: '施工縫處理',
      instruction: '確認施工縫清潔與止水處理。',
    },
  ],
  'project-demo-2': [
    {
      id: 'item-demo-4',
      project_id: 'project-demo-2',
      source_template_name: '示範範本',
      applied_at: '2026-10-10T00:00:00Z',
      inspection_points: [],
      sequence: 1,
      title: '材料進場查驗',
      instruction: '核對材料標示及出廠文件。',
    },
  ],
}

const MEMBERS: Record<string, SuggestedAssignee[]> = {
  'project-demo-1': [
    { id: 'project-a-member-1', username: 'field-one', name_zh: '現場人員甲' },
    { id: 'project-a-member-2', username: 'field-two', name_zh: '現場人員乙' },
  ],
  'project-demo-2': [
    {
      id: 'project-b-member-1',
      username: 'field-three',
      name_zh: '專案 B 現場人員',
    },
  ],
}

function clone<T>(value: T): T {
  return structuredClone(value)
}

function derivedStatus(plan: MockPlan): PlanStatus {
  const tasks = plan.tasks
  if (tasks.length === 0 || tasks.some((task) => task.status === 'DRAFT')) {
    return tasks.some((task) => task.status !== 'DRAFT')
      ? 'IN_PROGRESS'
      : 'DRAFT'
  }
  const activeTasks = tasks.filter((task) => task.status !== 'CANCELLED')
  if (activeTasks.length === 0) return 'CANCELLED'
  if (activeTasks.every((task) => task.status === 'COMPLETED')) {
    return 'COMPLETED'
  }
  return 'IN_PROGRESS'
}

function normalizedName(name: string): string {
  return name
    .trim()
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replaceAll('ß', 'ss')
    .replaceAll('ς', 'σ')
}

function characterCount(value: string): number {
  return Array.from(value).length
}

/** 建立獨立的規劃資料，用於頁面互動測試。 */
export function createMockPlanningClient(options?: {
  actingUserId?: string
  completionReady?: boolean
}): PlanningClient & {
  getProject(projectId: string): Promise<Pick<Project, 'id' | 'name'>>
  listProjectItems(projectId: string): Promise<ProjectItemData[]>
} {
  const zones: ProjectZone[] = []
  const plans: MockPlan[] = []
  const actingUserId = options?.actingUserId ?? 'project-a-member-2'
  const completionReady = options?.completionReady ?? false

  function project(projectId: string): Pick<Project, 'id' | 'name'> {
    const found = PROJECTS.find((entry) => entry.id === projectId)
    if (!found) throw new ManagementApiError(404, 'resource.not_found')
    return found
  }

  function planForTask(taskId: string): {
    plan: MockPlan
    task: InspectionTask
  } {
    const plan = plans.find((entry) =>
      entry.tasks.some((task) => task.id === taskId),
    )
    const task = plan?.tasks.find((entry) => entry.id === taskId)
    if (!plan || !task) throw new ManagementApiError(404, 'resource.not_found')
    return { plan, task }
  }

  function getPlan(planId: string): MockPlan {
    const found = plans.find((entry) => entry.id === planId)
    if (!found) throw new ManagementApiError(404, 'resource.not_found')
    return found
  }

  function findZone(
    projectId: string,
    zoneId: string | null,
  ): ProjectZone | null {
    if (zoneId === null) return null
    const zone = zones.find(
      (entry) => entry.id === zoneId && entry.project_id === projectId,
    )
    if (!zone)
      throw new ManagementApiError(422, 'inspection_task.invalid_zone')
    return zone
  }

  function validateLocation(
    projectId: string,
    input: UpdateLocationInput,
  ): TaskLocation {
    const projectZones = zones.filter((zone) => zone.project_id === projectId)
    const zone = findZone(projectId, input.zone_id)
    if (projectZones.length > 0 && zone === null) {
      throw new ManagementApiError(422, 'inspection_task.invalid_zone')
    }
    if (projectZones.length === 0 && input.zone_id !== null) {
      throw new ManagementApiError(422, 'inspection_task.invalid_zone')
    }
    const locationText = input.location_text?.trim() ?? ''
    if (characterCount(locationText) > 256) {
      throw new ManagementApiError(422, 'inspection_task.invalid_location')
    }
    return {
      zone: zone ? { id: zone.id, name: zone.name } : null,
      location_text: locationText || null,
    }
  }

  return {
    async getProject(projectId) {
      return clone(project(projectId))
    },
    async listProjectItems(projectId) {
      project(projectId)
      return clone(ITEMS[projectId] ?? [])
    },
    async listProjectZones(projectId) {
      project(projectId)
      return clone(zones.filter((zone) => zone.project_id === projectId))
    },
    async listProjectAssignees(projectId) {
      project(projectId)
      return clone(MEMBERS[projectId] ?? [])
    },
    async createZone(projectId, rawName) {
      project(projectId)
      const name = rawName.trim()
      if (!name || characterCount(name) > 128) {
        throw new ManagementApiError(422, 'project_zone.invalid_name')
      }
      if (
        zones.some(
          (zone) =>
            zone.project_id === projectId &&
            normalizedName(zone.name) === normalizedName(name),
        )
      ) {
        throw new ManagementApiError(409, 'project_zone.name_conflict')
      }
      const zone = { id: newIdempotencyKey(), project_id: projectId, name }
      zones.push(zone)
      return clone(zone)
    },
    async renameZone(projectId, zoneId, rawName) {
      project(projectId)
      const zone = zones.find(
        (entry) => entry.id === zoneId && entry.project_id === projectId,
      )
      if (!zone) throw new ManagementApiError(404, 'resource.not_found')
      const name = rawName.trim()
      if (!name || characterCount(name) > 128) {
        throw new ManagementApiError(422, 'project_zone.invalid_name')
      }
      if (
        zones.some(
          (entry) =>
            entry.id !== zoneId &&
            entry.project_id === projectId &&
            normalizedName(entry.name) === normalizedName(name),
        )
      ) {
        throw new ManagementApiError(409, 'project_zone.name_conflict')
      }
      zone.name = name
      for (const currentPlan of plans) {
        for (const task of currentPlan.tasks) {
          if (task.zone?.id === zoneId) {
            task.zone.name = name
          }
        }
      }
      return clone(zone)
    },
    async deleteZone(projectId, zoneId) {
      project(projectId)
      const index = zones.findIndex(
        (entry) => entry.id === zoneId && entry.project_id === projectId,
      )
      if (index < 0) throw new ManagementApiError(404, 'resource.not_found')
      if (
        plans.some((entry) =>
          entry.tasks.some((task) => task.zone?.id === zoneId),
        )
      ) {
        throw new ManagementApiError(409, 'project_zone.in_use')
      }
      zones.splice(index, 1)
    },
    async listPlans(projectId, cursor) {
      project(projectId)
      const after = cursor == null ? null : decodePlanCursor(cursor)
      const matching = plans
        .filter((entry) => entry.project_id === projectId)
        .map((plan) => {
          const timestamp = cursorTimestamp(plan.created_at)
          return {
            plan,
            key: {
              createdAtMicros: timestampMicros(timestamp),
              id: plan.id,
            },
          }
        })
        .sort((left, right) => {
          if (left.key.createdAtMicros !== right.key.createdAtMicros) {
            return left.key.createdAtMicros - right.key.createdAtMicros
          }
          return left.key.id < right.key.id
            ? -1
            : left.key.id > right.key.id
              ? 1
              : 0
        })
      const remaining = after
        ? matching.filter(
            ({ key }) =>
              key.createdAtMicros > after.createdAtMicros ||
              (key.createdAtMicros === after.createdAtMicros &&
                key.id > after.id),
          )
        : matching
      const page = remaining.slice(0, PLAN_PAGE_LIMIT)
      const items = page.map(({ plan }) => ({
        id: plan.id,
        project_id: plan.project_id,
        name: plan.name,
        status: plan.status,
        archived: plan.status === 'ARCHIVED',
        planned_completion_date: plan.planned_completion_date ?? null,
        created_at: plan.created_at,
        updated_at: plan.updated_at,
      }))
      const last = page.at(-1)?.plan
      return clone({
        items,
        next_cursor:
          last && remaining.length > PLAN_PAGE_LIMIT
            ? encodePlanCursor(last.created_at, last.id)
            : null,
      })
    },
    async getPlan(planId) {
      return clone(getPlan(planId))
    },
    async getTask(taskId) {
      return clone(planForTask(taskId).task)
    },
    async createPlan(projectId, input) {
      project(projectId)
      const name = input.name.trim()
      if (!name || characterCount(name) > 128) {
        throw new ManagementApiError(422, 'inspection_plan.invalid_name')
      }
      const plan: MockPlan = {
        id: newIdempotencyKey(),
        project_id: projectId,
        name,
        status: 'DRAFT',
        archived: false,
        planned_completion_date: input.planned_completion_date ?? null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        tasks: [],
      }
      plans.push(plan)
      return clone(plan)
    },
    async updatePlan(planId, input) {
      const plan = getPlan(planId)
      if (plan.status === 'ARCHIVED') {
        throw new ManagementApiError(409, 'inspection_plan.archived')
      }
      if (input.name !== undefined) {
        const name = input.name.trim()
        if (!name || characterCount(name) > 128) {
          throw new ManagementApiError(422, 'inspection_plan.invalid_name')
        }
        plan.name = name
      }
      if ('planned_completion_date' in input) {
        plan.planned_completion_date = input.planned_completion_date
      }
      return clone(plan)
    },
    async createTask(planId, input) {
      const plan = getPlan(planId)
      if (plan.status === 'ARCHIVED')
        throw new ManagementApiError(409, 'inspection_plan.archived')
      if (input.item_ids.length === 0) {
        throw new ManagementApiError(422, 'inspection_task.items_required')
      }
      if (!input.name.trim() || characterCount(input.name.trim()) > 128) {
        throw new ManagementApiError(422, 'inspection_task.invalid_name')
      }
      const projectZones = zones.filter(
        (zone) => zone.project_id === plan.project_id,
      )
      if (projectZones.length > 0 && input.zone_id === null) {
        throw new ManagementApiError(422, 'inspection_task.invalid_zone')
      }
      if (projectZones.length === 0 && input.zone_id !== null) {
        throw new ManagementApiError(422, 'inspection_task.invalid_zone')
      }
      const itemById = new Map(
        (ITEMS[plan.project_id] ?? []).map((item) => [item.id, item]),
      )
      const items: TaskInspectionItem[] = input.item_ids.map((id) => {
        const item = itemById.get(id)
        if (!item)
          throw new ManagementApiError(
            422,
            'inspection_task.invalid_project_item',
          )
        const snapshot = {
          revision: 1,
          source_standard_revision: 1,
          title: item.title,
          instruction: item.instruction,
          source_template_name: item.source_template_name ?? '示範範本',
          is_current: true,
          inspection_points: item.inspection_points,
        }
        return {
          id: item.id,
          status: 'PENDING',
          needs_reinspection: false,
          snapshots: [snapshot],
          current_snapshot: snapshot,
        }
      })
      const location = validateLocation(plan.project_id, input)
      const assignee = (MEMBERS[plan.project_id] ?? []).find(
        (person) => person.id === input.suggested_assignee_id,
      )
      if (input.suggested_assignee_id && !assignee) {
        throw new ManagementApiError(422, 'inspection_task.invalid_assignee')
      }
      const task: InspectionTask = {
        id: newIdempotencyKey(),
        project_id: plan.project_id,
        plan_id: planId,
        plan: { id: plan.id, name: plan.name, archived: plan.archived },
        item_summary: {
          first_title: items[0]?.current_snapshot?.title ?? null,
          count: items.length,
        },
        name: input.name.trim(),
        status: 'DRAFT',
        // mock 專案一律是承攬施工方（IP-R16），不模擬改角色。
        inspection_level: 'self_inspection',
        items,
        assignee_id: assignee?.id ?? null,
        assignee: assignee ?? null,
        zone_id: location.zone?.id ?? null,
        zone: location.zone,
        location_text: location.location_text,
        cancellation_reason: null,
        cancelled_from: null,
        started_by: null,
        completed_by: null,
        started_by_user: null,
        completed_by_user: null,
        dispatched_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }
      plan.tasks.push(task)
      plan.status = derivedStatus(plan)
      return clone(task)
    },
    async setSuggestedAssignee(taskId, assigneeId) {
      const { plan, task } = planForTask(taskId)
      if (plan.status === 'ARCHIVED') {
        throw new ManagementApiError(409, 'inspection_plan.archived')
      }
      const assignee = (MEMBERS[plan.project_id] ?? []).find(
        (entry) => entry.id === assigneeId,
      )
      if (assigneeId && !assignee) {
        throw new ManagementApiError(422, 'inspection_task.invalid_assignee')
      }
      task.assignee_id = assignee?.id ?? null
      task.assignee = assignee ?? null
      return clone(task)
    },
    async startTask(taskId) {
      const { plan, task } = planForTask(taskId)
      if (plan.status === 'ARCHIVED' || task.status !== 'PENDING') {
        throw new ManagementApiError(409, 'inspection_task.invalid_transition')
      }
      task.status = 'IN_PROGRESS'
      task.started_by = actingUserId
      plan.status = derivedStatus(plan)
      return clone(task)
    },
    async completeTask(taskId) {
      const { plan, task } = planForTask(taskId)
      if (plan.status === 'ARCHIVED' || task.status !== 'IN_PROGRESS') {
        throw new ManagementApiError(409, 'inspection_task.invalid_transition')
      }
      if (!completionReady) {
        throw new ManagementApiError(422, 'inspection_task.items_incomplete')
      }
      task.status = 'COMPLETED'
      task.completed_by = actingUserId
      plan.status = derivedStatus(plan)
      return clone(task)
    },
    async updateLocation(taskId, input) {
      const { plan, task } = planForTask(taskId)
      if (plan.status === 'ARCHIVED') {
        throw new ManagementApiError(409, 'inspection_plan.archived')
      }
      if (!['DRAFT', 'PENDING', 'IN_PROGRESS'].includes(task.status)) {
        throw new ManagementApiError(409, 'inspection_task.location_locked')
      }
      const location = validateLocation(plan.project_id, input)
      task.zone_id = location.zone?.id ?? null
      task.zone = location.zone
      task.location_text = location.location_text
      return clone(task)
    },
    async updateTaskName(taskId, input: UpdateTaskNameInput) {
      const { plan, task } = planForTask(taskId)
      if (plan.status === 'ARCHIVED') {
        throw new ManagementApiError(409, 'inspection_plan.archived')
      }
      if (!['DRAFT', 'PENDING', 'IN_PROGRESS'].includes(task.status)) {
        throw new ManagementApiError(409, 'inspection_task.invalid_transition')
      }
      const name = input.name.trim()
      if (!name || characterCount(name) > 128) {
        throw new ManagementApiError(422, 'inspection_task.invalid_name')
      }
      task.name = name
      return clone(task)
    },

    async updateTaskItems(taskId, input: UpdateTaskItemsInput) {
      const { plan, task } = planForTask(taskId)
      if (plan.status === 'ARCHIVED') {
        throw new ManagementApiError(409, 'inspection_plan.archived')
      }
      if (task.status !== 'DRAFT') {
        throw new ManagementApiError(409, 'inspection_task.invalid_transition')
      }
      if (input.item_ids.length === 0) {
        throw new ManagementApiError(422, 'inspection_task.items_required')
      }
      if (input.item_ids.length > 200) {
        throw new ManagementApiError(422, 'request.validation_failed')
      }
      if (new Set(input.item_ids).size !== input.item_ids.length) {
        throw new ManagementApiError(422, 'request.validation_failed')
      }
      const itemById = new Map(
        (ITEMS[plan.project_id] ?? []).map((item) => [item.id, item]),
      )
      const nextItems = input.item_ids.map((id) => {
        const item = itemById.get(id)
        if (!item) {
          throw new ManagementApiError(
            422,
            'inspection_task.invalid_project_item',
          )
        }
        const snapshot = {
          revision: 1,
          source_standard_revision: 1,
          title: item.title,
          instruction: item.instruction,
          source_template_name: item.source_template_name ?? '示範範本',
          is_current: true,
          inspection_points: item.inspection_points,
        }
        return {
          id: item.id,
          status: 'PENDING',
          needs_reinspection: false,
          snapshots: [snapshot],
          current_snapshot: snapshot,
        } satisfies TaskInspectionItem
      })
      task.items = nextItems
      task.updated_at = new Date().toISOString()
      return clone(task)
    },
    async dispatchTask(taskId) {
      const { plan, task } = planForTask(taskId)
      if (plan.status === 'ARCHIVED' || task.status !== 'DRAFT') {
        throw new ManagementApiError(409, 'inspection_task.invalid_transition')
      }
      task.status = 'PENDING'
      plan.status = derivedStatus(plan)
      return clone(task)
    },
    async deleteDraftTask(taskId) {
      const { plan, task } = planForTask(taskId)
      if (plan.status === 'ARCHIVED' || task.status !== 'DRAFT') {
        throw new ManagementApiError(409, 'inspection_task.invalid_transition')
      }
      plan.tasks.splice(plan.tasks.indexOf(task), 1)
      plan.status = derivedStatus(plan)
    },
    async cancelTask(taskId, rawReason) {
      const { plan, task } = planForTask(taskId)
      if (
        plan.status === 'ARCHIVED' ||
        !['PENDING', 'IN_PROGRESS'].includes(task.status)
      ) {
        throw new ManagementApiError(409, 'inspection_task.invalid_transition')
      }
      const reason = rawReason.trim()
      if (!reason)
        throw new ManagementApiError(422, 'inspection_task.reason_required')
      if (task.status !== 'PENDING' && task.status !== 'IN_PROGRESS') {
        throw new ManagementApiError(409, 'inspection_task.invalid_transition')
      }
      task.cancelled_from = task.status
      task.status = 'CANCELLED'
      task.cancellation_reason = reason
      plan.status = derivedStatus(plan)
      return clone(task)
    },
    async restoreTask(taskId) {
      const { plan, task } = planForTask(taskId)
      if (
        plan.status === 'ARCHIVED' ||
        task.status !== 'CANCELLED' ||
        !task.cancelled_from
      ) {
        throw new ManagementApiError(409, 'inspection_task.invalid_transition')
      }
      task.status = task.cancelled_from
      task.cancelled_from = null
      task.cancellation_reason = null
      plan.status = derivedStatus(plan)
      return clone(task)
    },
    async archivePlan(planId) {
      const plan = getPlan(planId)
      plan.status = 'ARCHIVED'
      return clone(plan)
    },
    async unarchivePlan(planId) {
      const plan = getPlan(planId)
      plan.status = derivedStatus(plan)
      return clone(plan)
    },
  }
}
