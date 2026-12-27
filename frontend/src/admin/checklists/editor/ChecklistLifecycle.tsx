import { useState } from 'react'
import { useParams } from 'react-router'
import { Button, Card, DangerZone, DangerAction } from '../../../components'
import { checklistsApi, type ChecklistOut } from '../../../sheets'
import { ConfirmBox } from '../../../ui/ConfirmBox'
import { Notice } from '../../../ui/Notice'
import { httpErrorMessage } from '../../../http'

/** 停用保留舊紀錄；只有確定未被使用的表才提供刪除，伺服器仍會覆核。 */
export function ChecklistLifecycle({
  record,
  onDone,
}: {
  record: ChecklistOut
  onDone: () => void
}) {
  const { projectId = '' } = useParams()
  const [action, setAction] = useState<'deactivate' | 'activate' | 'remove'>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const used = record.used_sheet_count
  const toggle = record.is_active ? 'deactivate' : 'activate'
  const verb = record.is_active ? '停用' : '恢復'
  return (
    <>
      {/* 停用、恢復都能反悔：用一般樣式，不放進紅色危險區（紅色只給刪除）。 */}
      <section
        aria-labelledby="checklist-toggle-heading"
        className="checklist-toggle"
      >
        <Card className="checklist-block">
          <h2 id="checklist-toggle-heading">
            {record.is_active ? '停用這張檢查表' : '恢復這張檢查表'}
          </h2>
          <p>
            {record.is_active
              ? '停用後，新開的查驗單選不到這張表；舊紀錄不動，隨時可以恢復。'
              : '恢復後，新開的查驗單可以再選這張表。'}
          </p>
          <Button
            type="button"
            disabled={busy}
            onClick={() => {
              setError('')
              setAction(toggle)
            }}
          >
            {verb}這張檢查表
          </Button>
        </Card>
      </section>
      <DangerZone description="從未被查驗單用過才能刪除；刪除後無法復原。">
        <DangerAction
          description={
            used === 0 ? (
              '刪除後無法復原。'
            ) : (
              <span id="checklist-delete-reason">
                {used === null
                  ? '尚未取得使用張數，不能刪除。'
                  : `已有 ${used} 張查驗單使用，不能刪除；可以停用。`}
              </span>
            )
          }
          action={
            <Button
              type="button"
              variant="danger"
              disabled={busy || used !== 0}
              aria-describedby={
                used !== 0 ? 'checklist-delete-reason' : undefined
              }
              onClick={() => {
                setError('')
                setAction('remove')
              }}
            >
              刪除這張檢查表
            </Button>
          }
        />
      </DangerZone>
      {action && (
        <ConfirmBox
          title={`${action === 'remove' ? '刪除' : verb}這張檢查表？`}
          confirmLabel={`確認${action === 'remove' ? '刪除' : verb}`}
          // 只有刪除不能反悔才用紅色；停用、恢復都是一般確認。
          variant={action === 'remove' ? 'danger' : 'neutral'}
          busy={busy}
          onCancel={() => {
            setAction(undefined)
            setError('')
          }}
          onConfirm={async () => {
            setBusy(true)
            setError('')
            try {
              await checklistsApi[action](projectId, record.id)
              onDone()
            } catch (cause) {
              setError(httpErrorMessage(cause))
            } finally {
              setBusy(false)
            }
          }}
        >
          <p>檢查表：{record.title}</p>
          <p>尚未儲存的編輯不會儲存。</p>
          <p>
            {action === 'remove'
              ? '這張檢查表未被任何查驗單用過。刪除後無法復原。'
              : action === 'activate'
                ? '恢復後，新開的查驗單可以再選這張表。'
                : `已有 ${used ?? '未知'} 張查驗單使用。停用後新開單選不到，舊紀錄不動。`}
          </p>
          {error && <Notice variant="error">{error}</Notice>}
        </ConfirmBox>
      )}
    </>
  )
}
