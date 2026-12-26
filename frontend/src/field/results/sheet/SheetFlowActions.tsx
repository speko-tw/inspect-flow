import { BottomBar } from '../../../components/BottomBar'
import { Button } from '../../../components/Button'

/** SHT-AC92：未填齊時優先暫存；兩鈕位置固定，只切換強調。 */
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
}) {
  const incomplete = left > 0
  const disabled = saving || conflict || confirming
  const save = (
    <Button
      disabled={disabled}
      variant={incomplete ? 'primary' : 'secondary'}
      onClick={saveLeave}
    >
      暫存離開
    </Button>
  )
  const complete = (
    <Button
      disabled={disabled || (review && pending > 0)}
      variant={incomplete ? 'secondary' : 'primary'}
      aria-label={`完成查驗（還剩 ${left} 項）`}
      onClick={finish}
    >
      {`完成查驗（還剩 ${left} 項）`}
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
