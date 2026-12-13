import { ManagementApiError } from '../../api'
import {
  addProjectMember,
  listProjectMembers,
  setProjectMemberRoles,
} from '../../projects/api'
import { applyPermissionBundle } from '../api'
import type { Provisioning } from './moduleProfiles'

/**
 * 建立帳號、套用組合及加入專案不是同一筆交易；這裡只補未完成的步驟，
 * 每完成一步就以 onProgress 回報最新進度，讓呼叫端記住成功結果。
 * 任一步失敗會直接拋出，已完成的進度不回滾。
 */
export async function runProvisioningSteps(
  pending: Provisioning,
  onProgress: (next: Provisioning) => void,
): Promise<Provisioning> {
  let next = pending
  if (next.bundleId && !next.bundleDone) {
    await applyPermissionBundle(next.userId, next.bundleId)
    next = { ...next, bundleDone: true }
    onProgress(next)
  }
  if (next.projectId && !next.memberDone) {
    // 重新套用職務只補角色，保留這個帳號原本在專案內的其他能力。
    if (next.mergeExistingRoles) {
      const members = await listProjectMembers(next.projectId)
      const existingMember = members.find(
        (member) => member.user_id === next.userId,
      )
      if (existingMember) {
        const roleIds = existingMember.role_ids.includes(next.roleId)
          ? existingMember.role_ids
          : [...existingMember.role_ids, next.roleId]
        if (roleIds !== existingMember.role_ids) {
          await setProjectMemberRoles(next.projectId, next.userId, roleIds)
        }
      } else {
        await addProjectMember(next.projectId, next.userId, [next.roleId])
      }
    } else {
      try {
        await addProjectMember(next.projectId, next.userId, [next.roleId])
      } catch (caught) {
        const isConflict =
          caught instanceof ManagementApiError &&
          caught.status === 409 &&
          caught.code === 'project.member_conflict'
        if (!isConflict) throw caught
        const members = await listProjectMembers(next.projectId)
        const existingMember = members.find(
          (member) => member.user_id === next.userId,
        )
        // 上次加入可能已成功但回應遺失；只有角色完全符合才視為完成，
        // 不能把任何成員衝突都當作這次設定已套用。
        const expectedRoleExists =
          existingMember?.role_ids.length === 1 &&
          existingMember.role_ids.includes(next.roleId)
        if (!expectedRoleExists) throw caught
      }
    }
    next = { ...next, memberDone: true }
    onProgress(next)
  }
  return next
}
