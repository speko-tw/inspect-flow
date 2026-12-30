import { BottomBar } from '../../../components/BottomBar'
import { Button } from '../../../components/Button'

/** 填齊後就近前進；暫存離開保留固定的次要位置。 */
export function SheetFlowActions({
  left,
  review,
  saving,
  conflict,
  confirming,
  pending,
  notice,
  saveLeave,
  finish,
  finishWaiting = false,
  currentReady = false,
  next,
}: {
  left: number
  review: boolean
  saving: boolean
  conflict: boolean
  confirming: boolean
  pending: number
  notice: string
  saveLeave: () => void
  finish: () => void
  /** 正在等預檢結果：只停用「完成」，「暫存離開」仍可按。 */
  finishWaiting?: boolean
  currentReady?: boolean
  next?: () => void
}) {
  const incomplete = left > 0
  const advance = !review && currentReady && next
  const label = advance
    ? '下一項'
    : !review && currentReady
      ? '完成查驗'
      : `完成查驗（還剩 ${left} 項）`
  const disabled = saving || conflict || confirming
  const save = (
    <Button disabled={disabled} variant="secondary" onClick={saveLeave}>
      暫存離開
    </Button>
  )
  const complete = (
    <Button
      aria-busy={finishWaiting || undefined}
      disabled={disabled || (review && pending > 0) || finishWaiting}
      variant={currentReady || !incomplete ? 'primary' : 'secondary'}
      aria-label={label}
      onClick={advance || finish}
    >
      {label}
    </Button>
  )
  return (
    <BottomBar
      aria-label="查驗單操作"
      desktopSticky
      note={
        notice || (pending > 0 ? `還有 ${pending} 張照片未上傳。` : undefined)
      }
    >
      {save}
      {complete}
    </BottomBar>
  )
}
