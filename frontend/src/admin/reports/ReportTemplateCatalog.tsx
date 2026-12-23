import { useEffect, useState } from 'react'

import { request } from '../../http'
import { Notice } from '../../ui/Notice'
import { templateError } from './ReportTemplateApi'

type Field = { name: string; section: string; required: boolean }

/** RPT-R08：只列支援的標記，不引入自訂程式語法或缺失報告區塊。 */
export function ReportTemplateCatalog() {
  const [fields, setFields] = useState<Field[]>([])
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    request<{ fields: Field[] }>('/reports/templates/fields', {
      signal: controller.signal,
    })
      .then(({ fields }) =>
        setFields(fields.filter((field) => field.section !== '缺失複查頁')),
      )
      .catch((caught) => {
        if (!controller.signal.aborted) setError(templateError(caught))
      })
    return () => controller.abort()
  }, [])
  return (
    <details className="report-template-catalog">
      <summary>製作 Word 樣板：欄位清單與標記說明</summary>
      <p>
        在 Word 放入下列標記，不能加入程式語法。必要欄位不能省略。
        重複區塊只支援項次與照片，而且必須完整包住同一列。
      </p>
      {error && <Notice variant="error">{error}</Notice>}
      {feedback && <Notice>{feedback}</Notice>}
      <ul>
        {fields.map((field) => (
          <li key={field.name}>
            <span>
              {field.section}・<code>{`{{${field.name}}}`}</code>
              {field.required && '（必填）'}
            </span>
            <button
              type="button"
              aria-label={`複製${field.name}標記`}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(`{{${field.name}}}`)
                  setFeedback(`已複製「${field.name}」標記。`)
                } catch {
                  setFeedback('無法自動複製，請選取標記文字手動複製。')
                }
              }}
            >
              複製
            </button>
          </li>
        ))}
      </ul>
    </details>
  )
}
