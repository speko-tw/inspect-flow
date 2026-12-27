import { useContext, type ReactNode } from 'react'
import { UNSAFE_DataRouterContext } from 'react-router'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { useUnsavedNavigationGuard } from '../../ui/navigation'
import { LeaveGuard } from './LeaveGuard'

/** 單項更正重用全站導覽阻擋，包含瀏覽器返回與重新整理。 */
export function SheetEditBoundary({
  dirty,
  children,
}: {
  dirty: boolean
  children: ReactNode
}) {
  const dataRouter = useContext(UNSAFE_DataRouterContext)
  return dataRouter ? (
    <RouterBoundary dirty={dirty}>{children}</RouterBoundary>
  ) : (
    <>
      <LeaveGuard active={dirty} kind="edit" />
      {children}
    </>
  )
}

/** 待決導覽只隱藏編輯器；保留解碼影像與草稿，不卸載子元件。 */
function RouterBoundary({
  dirty,
  children,
}: {
  dirty: boolean
  children: ReactNode
}) {
  const guard = useUnsavedNavigationGuard(dirty)
  return (
    <>
      <div hidden={guard.pending} inert={guard.pending || undefined}>
        {children}
      </div>
      {guard.pending && (
        <ConfirmBox
          modal
          role="dialog"
          title="修改尚未儲存"
          cancelLabel="繼續編輯"
          confirmLabel="捨棄變更"
          variant="danger"
          onCancel={guard.stay}
          onConfirm={guard.leave}
        >
          <p>離開後，這次的修改會消失。</p>
        </ConfirmBox>
      )}
    </>
  )
}
