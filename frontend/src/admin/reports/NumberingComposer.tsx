import { useState } from 'react'

import { Notice } from '../../ui/Notice'
import * as api from './api'
import { describeReportError } from './errors'

const SEGMENTS = [
  ['prefix', '前綴'],
  ['floor_range', '樓層範圍'],
  ['system_code', '系統代碼'],
  ['document_type', '文件類型'],
] as const

/**
 * 只為本份初版草稿重新配號的編號組成面板。
 * 欄位內按 Enter 不送出整份表單（否則會誤觸「儲存並產生」），
 * 失敗原因直接顯示在「套用」按鈕旁（UDS-R18）。
 */
export function NumberingComposer({
  projectId,
  reportId,
  revision,
  initialPrefix,
  disabled,
  onApplied,
  guardRun,
  onReload,
}: {
  projectId: string
  reportId: string
  revision: number
  initialPrefix: string
  disabled: boolean
  onApplied: (result: {
    document_number: string
    form_revision: number
  }) => void
  guardRun: (action: () => Promise<void>) => Promise<void>
  /** 報告已被別處改過時，載入最新內容。 */
  onReload: () => void
}) {
  const [values, setValues] = useState({
    prefix: initialPrefix,
    floor_range: '',
    system_code: '',
    document_type: 'RPT',
  })
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState('')
  const [reloadable, setReloadable] = useState(false)

  function apply() {
    void guardRun(async () => {
      setApplying(true)
      setError('')
      setReloadable(false)
      try {
        onApplied(
          await api.applyDefaultNumber(projectId, reportId, revision, values),
        )
      } catch (caught: unknown) {
        // 依後端專用錯誤碼說明原因與下一步（別處改過、產生中、太長…）。
        const view = describeReportError(caught, 'number')
        setError(`沒有套用成功：${view.message}`)
        setReloadable(view.reload)
      } finally {
        setApplying(false)
      }
    })
  }

  return (
    <details
      className="report-numbering"
      onKeyDown={(event) => {
        if (
          event.key === 'Enter' &&
          event.target instanceof HTMLInputElement
        ) {
          event.preventDefault()
          event.stopPropagation()
        }
      }}
    >
      <summary>調整這份報告的編號組成</summary>
      <p>空白段落整段省略；套用會立即保存編號。</p>
      {SEGMENTS.map(([key, label]) => (
        <label key={key}>
          {label}
          <input
            value={values[key]}
            maxLength={key === 'document_type' ? 20 : 40}
            onChange={(event) =>
              setValues((current) => ({
                ...current,
                [key]: event.target.value,
              }))
            }
          />
        </label>
      ))}
      <div className="report-actions">
        <button
          type="button"
          disabled={disabled || applying}
          aria-busy={applying}
          onClick={apply}
        >
          套用編號組成
        </button>
      </div>
      {error && (
        <Notice variant="error">
          <p>{error}</p>
          {reloadable && (
            <button type="button" onClick={onReload}>
              載入最新內容
            </button>
          )}
        </Notice>
      )}
    </details>
  )
}
