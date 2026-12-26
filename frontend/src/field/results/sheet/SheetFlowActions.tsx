import { BottomBar } from '../../../components/BottomBar'
import { Button } from '../../../components/Button'

/** SHT-AC92：未填齊時優先暫存；缺項入口仍可按，主操作固定在右。 */
export function SheetFlowActions({
  left,
  review,
  saving,
  conflict,
  confirming,
  pending,
  ready,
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
  ready: boolean
  notice: string
  saveLeave: () => void
  finish: () => void
}) {
  const incomplete = left > 0 || (review && !ready)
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
      aria-label={review ? '確認完成' : `完成查驗（還剩 ${left} 項）`}
      onClick={finish}
    >
      {review ? '確認完成' : '完成查驗'}
    </Button>
  )
  return (
    <BottomBar
      aria-label="查驗單操作"
      note={
        notice ||
        (pending > 0
          ? `還有 ${pending} 張照片未上傳。`
          : incomplete
            ? `還剩 ${left} 項，按完成查驗可到第一個缺項。`
            : undefined)
      }
    >
      {incomplete ? (
        <>
          {complete}
          {save}
        </>
      ) : (
        <>
          {save}
          {complete}
        </>
      )}
    </BottomBar>
  )
}
