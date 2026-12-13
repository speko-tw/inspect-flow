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
  accessChangeVariant,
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
  /** 只有收回時用外框紅（UDS-R26：收回屬立即撤權）。 */
  accessChangeVariant: 'primary' | 'danger'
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
          <fieldset
            className="permission-fieldset"
            disabled={busy || accessLoadedFor !== selectedUser}
          >
            <legend>
              {'權限（已選取 '}
              {userAccess.length}
              {' 項）'}
            </legend>
            <div className="permission-checklist">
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
            </div>
          </fieldset>
          {JSON.stringify([...accessDraft].sort()) !==
            JSON.stringify([...userAccess].sort()) && (
            <div className="permission-form-actions">
              <Button
                disabled={busy}
                onClick={onSubmit}
                type="button"
                variant={accessChangeVariant}
              >
                {accessChangeLabel}
              </Button>
            </div>
          )}
        </>
      )}
      {feedback}
      {revokePanel}
    </Card>
  )
}
