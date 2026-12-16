import permissionCodeContract from '../../../permissionCodeContract'
import type { Role } from '../../roles/api'
import type { PermissionBundle } from '../api'

/** 新增帳號精靈的職務起手式；決定預設權限組合與專案角色。 */
export type Profile = 'system' | 'manager' | 'office' | 'field' | 'external'

/**
 * 建立帳號、套用組合、加入專案不是同一筆交易；逐步記住完成進度，
 * 重試時才只補未完成的步驟。
 */
export type Provisioning = {
  userId: string
  bundleId: string | null
  roleId: string
  projectId: string
  bundleDone: boolean
  memberDone: boolean
  mergeExistingRoles: boolean
}

/** 精靈第二步可選的職務與一句話說明。 */
export const PROFILE_OPTIONS: Array<{
  id: Profile
  label: string
  summary: string
}> = [
  {
    id: 'system',
    label: '系統管理',
    summary: '管理所有系統功能',
  },
  {
    id: 'manager',
    label: '主管',
    summary: '查看全公司專案進度',
  },
  {
    id: 'office',
    label: '內業規劃',
    summary: '規劃與管理已授權專案',
  },
  {
    id: 'field',
    label: '現場查核',
    summary: '執行指派的現場查核工作',
  },
  {
    id: 'external',
    label: '外部協作',
    summary: '只看被加入的專案',
  },
]

// DOM-R35、DOM-R72：委派選項沿用權限登記表的外部可用標記。
export const EXTERNAL_ALLOWED_PERMISSION_CODES = new Set(
  permissionCodeContract.codes
    .filter((item) => item.external_allowed)
    .map((item) => item.code),
)

/** 各職務「可做／不可做」的白話清單與預設專案角色名稱。 */
export const PROFILE_ACCESS: Record<
  Profile,
  { can: string[]; cannot: string[]; projectRole: string }
> = {
  system: {
    can: ['管理帳號與權限', '查看全部專案進度', '管理專案成員'],
    cannot: ['不能替自己建立額外權限'],
    projectRole: '專案工程師',
  },
  manager: {
    can: ['查看全部專案進度'],
    cannot: ['不能新增專案', '不能管理專案成員'],
    projectRole: '無',
  },
  office: {
    can: ['規劃與查看已授權專案', '新增專案', '使用查核與範本功能'],
    cannot: ['查看未授權的專案', '管理範本庫'],
    projectRole: '專案工程師',
  },
  field: {
    can: ['查看已加入的專案', '使用查核任務'],
    cannot: ['新增專案', '管理專案成員', '管理範本庫'],
    projectRole: '現場工程師',
  },
  external: {
    can: ['查看已加入且有查閱角色的專案', '依專案角色查看查核資料'],
    cannot: ['新增專案', '查看其他專案', '管理成員、權限或範本庫'],
    projectRole: '專案查閱人員',
  },
}

/** 各職務預設套用的權限組合名稱。 */
export const PROFILE_BUNDLES: Partial<Record<Profile, string>> = {
  manager: '公司主管',
  office: '專案工程師常用',
  field: '現場工程師常用',
  external: '現場工程師常用',
}

/** 預設權限組合必須恰好包含的功能代碼；內容被改過就不採用。 */
export const PROFILE_BUNDLE_CODES: Partial<Record<Profile, string[]>> = {
  manager: ['project.use', 'all_project_progress.read'],
  office: ['project.use', 'project.create', 'inspection.use', 'template.use'],
  field: ['project.use', 'inspection.use'],
  external: ['project.use', 'inspection.use'],
}

const PROJECT_READ_ROLE_CODES = [
  'project.read',
  'project_inspection_item.read',
  'project_zone.read',
  'inspection_plan.read',
  'inspection_task.read',
]

/** 現場與外部職務的預設專案角色須精確符合的能力代碼。 */
export const PROFILE_ROLE_CODES: Partial<Record<Profile, string[]>> = {
  field: [
    ...PROJECT_READ_ROLE_CODES,
    'inspection_task.inspect',
    'inspection_task.correct',
  ],
  external: [
    ...PROJECT_READ_ROLE_CODES,
    'evidence.read',
    'inspection_result.read',
  ],
}

/** 「重新套用職務」按鈕旁的白話說明。 */
export const JOB_REAPPLY_EXPLANATION = [
  '依職務補上功能；職務含專案角色且選了專案時',
  '會加入該角色，不移除既有功能或角色。',
].join('')

/** 以無重複且完整相同的代碼集合辨識起手式，避免陣列順序影響比對。 */
export function samePermissionCodes(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false
  const normalizedLeft = [...new Set(left)].sort()
  const normalizedRight = [...new Set(right)].sort()
  return (
    normalizedLeft.length === left.length &&
    normalizedLeft.every((code, index) => code === normalizedRight[index])
  )
}

/** 同名組合內容遭修改或候選不唯一時拒絕猜測，避免套錯職務權限。 */
export function profileDefaultBundle(
  bundles: PermissionBundle[],
  profile: Profile,
): PermissionBundle | null {
  const name = PROFILE_BUNDLES[profile]
  const expectedCodes = PROFILE_BUNDLE_CODES[profile]
  if (!name || !expectedCodes) return null
  const named = bundles.filter((bundle) => bundle.name === name)
  if (named.length === 1) {
    return samePermissionCodes(named[0].permission_codes, expectedCodes)
      ? named[0]
      : null
  }
  if (named.length > 1) return null
  const matching = bundles.filter((bundle) =>
    samePermissionCodes(bundle.permission_codes, expectedCodes),
  )
  return matching.length === 1 ? matching[0] : null
}

/**
 * system／office 沿用新專案預設角色；
 * 現場與外部職務須精確符合角色能力及可指派條件，避免額外授權。
 */
export function profileDefaultRole(
  roles: Role[],
  profile: Profile,
  creatorRoleId: string,
): Role | null {
  if (profile === 'manager') return null
  if (profile === 'system' || profile === 'office') {
    return roles.find((role) => role.id === creatorRoleId) ?? null
  }
  const expectedCodes = PROFILE_ROLE_CODES[profile]
  if (!expectedCodes) return null
  const matching = roles.filter(
    (role) =>
      role.is_assignable === true &&
      role.is_external_allowed === (profile === 'external') &&
      samePermissionCodes(role.permission_codes, expectedCodes),
  )
  return matching.length === 1 ? matching[0] : null
}

/** 確認頁顯示的預設專案角色；找不到唯一角色時退回職務的通用名稱。 */
export function profileRoleLabel(
  roles: Role[],
  profile: Profile,
  creatorRoleId: string,
): string {
  return (
    profileDefaultRole(roles, profile, creatorRoleId)?.name ??
    PROFILE_ACCESS[profile].projectRole
  )
}
