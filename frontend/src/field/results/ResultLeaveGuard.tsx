import {
  UnsavedLeaveBox,
  useUnsavedNavigationGuard,
} from '../../ui/navigation'

/** 單獨呈現結果區時，沿用共用導覽防護。 */
export function ResultLeaveGuard({ active }: { active: boolean }) {
  const guard = useUnsavedNavigationGuard(active)
  return <UnsavedLeaveBox guard={guard} />
}
