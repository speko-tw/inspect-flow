import { Badge } from '../../ui/Badge'

const ROLE_CAPABILITIES = new Map([
  ['viewer', '只能查看'],
  ['inspector', '可執行查核'],
  ['engineer', '可執行查核'],
  ['manager', '可執行查核'],
])

/** 依固定角色鍵顯示查核能力標籤；未知鍵不顯示。 */
export default function RoleCapabilityBadge({
  roleKey,
}: {
  roleKey: string | null | undefined
}) {
  const label = roleKey ? ROLE_CAPABILITIES.get(roleKey) : undefined
  return label ? <Badge variant="info">{label}</Badge> : null
}
