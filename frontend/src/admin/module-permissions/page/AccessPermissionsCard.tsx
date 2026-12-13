import type { MouseEvent, ReactNode, RefObject } from 'react'
import { Button, Card } from '../../../components'
import type { ModulePermission } from '../api'

/**
 * 進階設定裡的「已設定的權限」卡片：勾選草稿與已開通權限不同時，
 * 才出現套用按鈕；收回會先走確認框（ADM-R10）。
 */
export function AccessPermissionsCard({
  headingRef,
  selectedUser,
  busy,
  accessLoadedFor,
  userAccess,
  accessDraft,
  visiblePermissions,
  accessChangeLabel,
  feedback,
  revokePanel,
  onToggle,
  onSubmit,
}: {
  headingRef: RefObject<HTMLHeadingElement | null>
  selectedUser: string
  busy: boolean
  accessLoadedFor: string
  userAccess: string[]
  accessDraft: string[]
  visiblePermissions: ModulePermission[]
  accessChangeLabel: string
  feedback: ReactNode
  /** 只在收回確認屬於本卡片時傳入。 */
  revokePanel: ReactNode
  onToggle: (code: string, checked: boolean) => void
  onSubmit: (event: MouseEvent<HTMLButtonElement>) => void
}) {
  return (
    <Card aria-label="已設定的權限" role="region">
      <h2 ref={headingRef} tabIndex={-1}>
        已設定的權限
      </h2>
      <p>這裡顯示帳號已開通的權限；專案內能力請查看「參與專案與角色」。</p>
      {selectedUser && (
        <>
          <fieldset disabled={busy || accessLoadedFor !== selectedUser}>
            <legend>
              {'權限（已選取 '}
              {userAccess.length}
              {' 項）'}
            </legend>
            {visiblePermissions.map((item) => (
              <label key={item.code}>
                <input
                  checked={accessDraft.includes(item.code)}
                  type="checkbox"
                  onChange={(event) =>
                    onToggle(item.code, event.target.checked)
                  }
                />{' '}
                {item.description.replace('模組', '功能')}
              </label>
            ))}
          </fieldset>
          {JSON.stringify([...accessDraft].sort()) !==
            JSON.stringify([...userAccess].sort()) && (
            <Button disabled={busy} onClick={onSubmit}>
              {accessChangeLabel}
            </Button>
          )}
        </>
      )}
      {feedback}
      {revokePanel}
    </Card>
  )
}
