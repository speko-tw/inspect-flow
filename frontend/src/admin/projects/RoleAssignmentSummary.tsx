import type { Role } from './api'

/** 在新增或修改專案成員前重述角色與其能力，避免選錯後直接送出。 */
export function RoleAssignmentSummary({
  mode,
  projectName,
  role,
}: {
  mode: 'add' | 'change'
  projectName: string
  role: Role | undefined
}) {
  if (!role || !projectName) return null

  const action =
    mode === 'add'
      ? `將以「${role.name}」加入 ${projectName}`
      : `將在 ${projectName} 改為「${role.name}」`

  return (
    <p className="field-hint role-assignment-summary">
      {action}：{role.description}
    </p>
  )
}
