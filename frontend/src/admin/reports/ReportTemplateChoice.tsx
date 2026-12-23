import { useEffect, useState } from 'react'

import { request } from '../../http'
import { Notice } from '../../ui/Notice'
import { templateError } from './ReportTemplateApi'
import './ReportTemplatesPage.css'

type Candidate = {
  id: string
  name: string
  description: string
  is_builtin: boolean
  active_version_id: string
  version: number
}

/** RPT-R02：專案守門只給啟用樣板名稱與說明，不開放管理操作。 */
export function ReportTemplateChoice({
  projectId,
  value,
  onChange,
}: {
  projectId: string
  value: string
  onChange: (id: string) => void
}) {
  const [items, setItems] = useState<Candidate[]>([])
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    request<{ items: Candidate[] }>(
      `/projects/${projectId}/report-templates`,
      {
        signal: controller.signal,
      },
    )
      .then(({ items }) => {
        if (controller.signal.aborted) return
        if (!Array.isArray(items)) throw new Error('INVALID_RESPONSE')
        setItems(items)
        setError('')
      })
      .catch((caught) => {
        if (!controller.signal.aborted) setError(templateError(caught))
      })
    return () => controller.abort()
  }, [projectId, reload])
  const builtin = items.find((row) => row.is_builtin)
  const selected = items.find((row) => row.active_version_id === value)
  return (
    <section className="report-template-choice">
      <label htmlFor="report-template-choice">報告樣板</label>
      <select
        id="report-template-choice"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">
          {builtin
            ? `${builtin.name}・v${builtin.version}（系統內建）`
            : '內建自主檢查表（使用中的版本）'}
        </option>
        {items
          .filter((row) => !row.is_builtin)
          .map((row) => (
            <option key={row.id} value={row.active_version_id}>
              {row.name}・v{row.version}
            </option>
          ))}
      </select>
      <p>
        {(value ? selected?.description : builtin?.description) ||
          '依查核項目分頁，包含查驗照片頁。'}
      </p>
      {error && (
        <Notice variant="info" autoReveal={false}>
          其他樣板暫時無法載入，仍可使用內建自主檢查表。{error}
          <button
            type="button"
            onClick={() => setReload((value) => value + 1)}
          >
            重新載入樣板
          </button>
        </Notice>
      )}
    </section>
  )
}
