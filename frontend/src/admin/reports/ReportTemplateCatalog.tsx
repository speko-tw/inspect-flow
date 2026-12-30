import { Button } from '../../components'
import { useEffect, useState } from 'react'

import { request } from '../../http'
import { Notice } from '../../ui/Notice'
import { exampleTemplateUrl, templateError } from './ReportTemplateApi'

type Field = {
  name: string
  section: string
  required: boolean
  available?: boolean
}

/** RPT-R08：只列支援的標記，不引入自訂程式語法或缺失報告區塊。 */
export function ReportTemplateCatalog() {
  const [fields, setFields] = useState<Field[]>([])
  const [feedback, setFeedback] = useState('')
  const [copyFailed, setCopyFailed] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    request<{ fields: Field[] }>('/reports/templates/fields', {
      signal: controller.signal,
    })
      .then(({ fields }) =>
        // 還沒有資料來源的欄位放進樣板會被退回，不列給人複製。
        setFields(
          fields.filter(
            (field) =>
              field.section !== '缺失複查頁' && field.available !== false,
          ),
        ),
      )
      .catch((caught) => {
        if (!controller.signal.aborted) setError(templateError(caught))
      })
    return () => controller.abort()
  }, [])
  return (
    <details className="report-template-catalog">
      <summary className="section-title">
        製作 Word 樣板：欄位清單與標記說明
      </summary>
      <p>
        在 Word
        {'放入下列標記，不能加入程式語法。必要欄位不能省略，' +
          '同一個欄位可以放在好幾個地方。重複區塊只支援項次與照片，' +
          '而且必須完整包住同一列。'}
      </p>
      <p>
        第一次做，先
        <a href={exampleTemplateUrl()} download="自主檢查表示範樣板.docx">
          下載示範樣板
        </a>
        照著改：
      </p>
      <p>表頭有分項、位置、日期與檢查人員，每個檢查表會各印一張。</p>
      {error && <Notice variant="error">{error}</Notice>}
      {feedback && (
        <Notice variant={copyFailed ? 'error' : 'success'}>{feedback}</Notice>
      )}
      <ul>
        {fields.map((field) => (
          <li key={field.name}>
            <span>
              {field.section}・<code>{`{{${field.name}}}`}</code>
              {field.required && '（必填）'}
            </span>
            <Button
              type="button"
              aria-label={`複製${field.name}標記`}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(`{{${field.name}}}`)
                  setCopyFailed(false)
                  setFeedback(`已複製「${field.name}」標記。`)
                } catch {
                  setCopyFailed(true)
                  setFeedback('無法自動複製，請選取標記文字手動複製。')
                }
              }}
            >
              複製
            </Button>
          </li>
        ))}
      </ul>
    </details>
  )
}
