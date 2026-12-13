import type { MouseEvent, ReactNode, RefObject } from 'react'
import { Button, Card } from '../../../components'
import { Notice } from '../../../ui/Notice'
import type { ModulePermission } from '../api'

/** 非管理員（被委派者）看到的權限開通卡片的載入狀態。 */
type AccessLoadState = {
  userId: string
  status: 'loading' | 'ready' | 'error'
  error: string
}

/**
 * 受委派者的「權限開通」卡片：只列出可開通的功能勾選，
 * 不能替自己開通或轉交委派。權限快照尚未就緒時整組停用。
 */
export function DelegatedPermissionsCard({
  headingRef,
  selectedUser,
  accessLoad,
  catalogErrors,
  busy,
  capabilitySummaryReady,
  visiblePermissions,
  accessDraft,
  userAccess,
  accessChangeLabel,
  accessChangeVariant,
  feedback,
  revokePanel,
  onToggle,
  onReloadAccess,
  onSubmit,
}: {
  headingRef: RefObject<HTMLHeadingElement | null>
  selectedUser: string
  accessLoad: AccessLoadState
  catalogErrors: ReactNode
  busy: boolean
  capabilitySummaryReady: boolean
  visiblePermissions: ModulePermission[]
  accessDraft: string[]
  userAccess: string[]
  accessChangeLabel: string
  accessChangeVariant: 'primary' | 'danger'
  feedback: ReactNode
  /** 只在收回確認屬於本卡片時傳入。 */
  revokePanel: ReactNode
  onToggle: (code: string, checked: boolean) => void
  onReloadAccess: () => void
  onSubmit: (event: MouseEvent<HTMLButtonElement>) => void
}) {
  return (
    <Card aria-label="權限開通" role="region">
      <h2 ref={headingRef} tabIndex={-1}>
        權限
      </h2>
      <p>只能開通受委派範圍內的權限，不能替自己開通或轉交委派。</p>
      {catalogErrors}
      {accessLoad.userId === selectedUser && accessLoad.status === 'error' && (
        <>
          <Notice autoReveal={false} variant="error">
            <p>目前無法載入</p>
            <p>{accessLoad.error}</p>
          </Notice>
          <Button onClick={onReloadAccess} type="button">
            重新載入權限
          </Button>
        </>
      )}
      <fieldset
        className="permission-fieldset"
        disabled={busy || !capabilitySummaryReady}
      >
        <legend>可開通的功能</legend>
        <div className="permission-checklist">
          {visiblePermissions.map((item) => (
            <label key={item.code}>
              <input
                checked={accessDraft.includes(item.code)}
                type="checkbox"
                onChange={(event) => onToggle(item.code, event.target.checked)}
              />{' '}
              {item.description.replace('模組', '功能')}
            </label>
          ))}
        </div>
      </fieldset>
      {capabilitySummaryReady &&
        JSON.stringify([...accessDraft].sort()) !==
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
      {feedback}
      {revokePanel}
    </Card>
  )
}
