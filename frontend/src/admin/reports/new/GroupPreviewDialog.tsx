import { useEffect, useRef, useState } from 'react'

import { HttpError } from '../../../http'
import { ConfirmBox } from '../../../ui/ConfirmBox'
import { Notice } from '../../../ui/Notice'
import { createErrorMessage } from './helpers'
import { SHEET_TYPE_LABELS } from './pickerModel'
import {
  createReportBatch,
  CreateUncertainError,
  previewBatch,
  type BatchGroup,
  type createAttemptLedger,
} from './sourceApi'

/**
 * 「依系統與類型各做一份」：先列出分組（系統、類型、張數），確認後
 * 全成或全敗地建立 N 份草稿。逾時或斷線時不知道有沒有建立，用同一把
 * 冪等鍵再試，不會重複建立。
 */
export function GroupPreviewDialog({
  projectId,
  taskIds,
  ledger,
  templateVersionId,
  onCancel,
  onCreated,
}: {
  projectId: string
  taskIds: string[]
  ledger: ReturnType<typeof createAttemptLedger>
  /** 挑選頁選的樣板版本；每一份都用它。 */
  templateVersionId?: string
  onCancel: () => void
  onCreated: (count: number) => void
}) {
  const [groups, setGroups] = useState<BatchGroup[] | null>(null)
  const [error, setError] = useState('')
  const [uncertain, setUncertain] = useState(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    const controller = new AbortController()
    previewBatch(projectId, taskIds, ['system', 'type'], controller.signal)
      .then((result) => {
        if (alive.current) setGroups(result.groups)
      })
      .catch((caught: unknown) => {
        if (alive.current && !controller.signal.aborted)
          setError(createErrorMessage(caught).message)
      })
    return () => {
      alive.current = false
      controller.abort()
    }
    // 對話框開著期間選取不會變。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId])

  async function create() {
    const content = {
      taskIds,
      groupBy: ['system', 'type'] as ('system' | 'type')[],
      templateVersionId,
    }
    setError('')
    setUncertain(false)
    try {
      const result = await createReportBatch(
        projectId,
        content,
        ledger.begin(content),
      )
      ledger.resolve(content)
      if (alive.current) onCreated(result.groups.length)
    } catch (caught) {
      if (!alive.current) return
      if (caught instanceof CreateUncertainError) setUncertain(true)
      else {
        // 伺服器明確回應（被拒）就是確定的結果。
        if (caught instanceof HttpError) ledger.resolve(content)
        setError(createErrorMessage(caught).message)
      }
    }
  }

  return (
    <ConfirmBox
      modal
      role="dialog"
      title={groups ? `分成 ${groups.length} 份報告` : '依系統與類型各做一份'}
      confirmLabel={
        uncertain ? '再試一次' : `建立 ${groups?.length ?? 0} 份草稿`
      }
      confirmDisabled={!groups || groups.length === 0}
      onCancel={onCancel}
      onConfirm={create}
    >
      {!groups && !error && <p>正在計算分組…</p>}
      {groups && (
        <ul aria-label="分組">
          {groups.map((group) => (
            <li key={`${group.system.name}-${group.inspection_type}`}>
              <strong>{group.system.name}</strong>・
              {SHEET_TYPE_LABELS[group.inspection_type]}・
              {group.task_ids.length} 張
              {group.document_number
                ? `・編號 ${group.document_number}`
                : '・編號建立時配（核發時才確定）'}
            </li>
          ))}
        </ul>
      )}
      <p>全部建立成功或全部不建立；建立後回到報告清單，各份草稿待產生。</p>
      {uncertain && (
        <Notice variant="warning">
          連線逾時或中斷，不確定有沒有建立。再試一次不會重複建立。
        </Notice>
      )}
      {error && <Notice variant="error">{error}</Notice>}
    </ConfirmBox>
  )
}
