import { Link } from 'react-router'

import { ConfirmBox } from '../../ui/ConfirmBox'
import { Notice } from '../../ui/Notice'
import type { ReportRecord } from './api'
import { ARCHIVED_MESSAGE } from './errors'
import { formatContent, formatTime, STATUS_LABELS } from './format'

const DISCARDABLE = ['DRAFT', 'PENDING_ISSUE', 'EXPIRED']

/**
 * 報告列表：名稱、狀態、內容、最後更新與操作。
 * 捨棄成功的訊息放在列表上方，失敗留在確認框內（UDS-R18）。
 */
export function ReportList({
  records,
  canGenerate,
  archived = false,
  busy,
  discarding,
  discardError,
  message,
  onOpen,
  onAskDiscard,
  onConfirmDiscard,
}: {
  records: ReportRecord[]
  canGenerate: boolean
  /** 專案已封存：唯讀，並說明原因。 */
  archived?: boolean
  busy: boolean
  discarding: string | null
  discardError: string
  message: string
  onOpen: (id: string, form: boolean) => void
  onAskDiscard: (id: string | null) => void
  onConfirmDiscard: (id: string) => Promise<void>
}) {
  return (
    <>
      {message && <Notice variant="success">{message}</Notice>}
      {archived && <p className="report-readonly">{ARCHIVED_MESSAGE}</p>}
      {!archived && !canGenerate && records.length > 0 && (
        <p className="report-readonly">
          你可以查看有權限的報告；新增或修改需要專案工程師以上角色。
        </p>
      )}
      <ul className="report-records">
        {records.map((record) => {
          const draft = canGenerate && record.status === 'DRAFT'
          return (
            <li key={record.id}>
              <div>
                <Link to={`?report=${record.id}`}>
                  {record.name ?? record.document_number}
                </Link>
                <p>
                  {record.document_number} 版次 {record.revision_label}
                </p>
              </div>
              <div data-label="狀態">
                <span>{STATUS_LABELS[record.status] ?? record.status}</span>
                {record.current_revision_label &&
                  record.has_working_revision && (
                    <p className="report-row-note">
                      版次 {record.current_revision_label}{' '}
                      仍是現行版；新版草稿核發後才會取代。
                    </p>
                  )}
                {record.change_summary && (
                  <p className="report-row-note">{record.change_summary}</p>
                )}
                {record.last_attempt?.status === 'FAILED' && (
                  <p className="report-row-note">
                    上次產生失敗
                    {record.last_attempt.reason
                      ? `：${record.last_attempt.reason}`
                      : '，可重試'}
                  </p>
                )}
              </div>
              <div data-label="內容">{formatContent(record.content)}</div>
              <div data-label="最後更新">{formatTime(record.updated_at)}</div>
              <div className="report-row-actions">
                <button type="button" onClick={() => onOpen(record.id, draft)}>
                  {draft ? '繼續填寫' : '查看報告'}
                </button>
                {canGenerate && DISCARDABLE.includes(record.status) && (
                  <button
                    className="btn-danger-outline"
                    type="button"
                    onClick={() => onAskDiscard(record.id)}
                  >
                    捨棄草稿
                  </button>
                )}
                {discarding === record.id && (
                  <ConfirmBox
                    variant="danger"
                    title="捨棄這份草稿？"
                    confirmLabel="確認捨棄"
                    busy={busy}
                    onCancel={() => onAskDiscard(null)}
                    onConfirm={() => onConfirmDiscard(record.id)}
                  >
                    <p>
                      {record.name ?? record.document_number}
                      ：預覽將無法下載。
                      {record.revision === 1
                        ? '初版會釋放文件編號；流水號不會倒退。'
                        : '原報告繼續保留文件編號；流水號不會倒退。'}
                    </p>
                    {discardError && (
                      <Notice variant="error">{discardError}</Notice>
                    )}
                  </ConfirmBox>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </>
  )
}
