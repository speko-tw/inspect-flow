import { Button } from '../../components'
import { useState } from 'react'

import { Notice } from '../../ui/Notice'
import type { TemplateIssue } from './ReportTemplateApi'

/** 欄位放在印不出內容的位置。 */
const MISPLACED = [
  'PHOTO_FIELD_OUTSIDE_BLOCK',
  'POINT_FIELD_OUTSIDE_BLOCK',
  'ITEM_FIELD_IN_HEADER',
]

/** 檢查不過時一次列出全部問題，使用者在 Word 改一次就能再傳。 */
export function ReportTemplateIssues({ issues }: { issues: TemplateIssue[] }) {
  const [copied, setCopied] = useState<{
    index: number
    text: string
    failed: boolean
  }>()

  async function copy(index: number, value: string) {
    try {
      await navigator.clipboard.writeText(value)
      setCopied({ index, text: `已複製 ${value}`, failed: false })
    } catch {
      setCopied({
        index,
        text: '無法自動複製，請選取文字手動複製。',
        failed: true,
      })
    }
  }

  return (
    <section aria-label="要先處理的問題" className="report-template-issues">
      <Notice variant="error">
        <strong>有 {issues.length} 個問題要先處理，現在還不能儲存。</strong>
        <p>用 Word 改好全部問題後，重新選擇檔案再檢查一次。</p>
      </Notice>
      <ol>
        {issues.map((issue, index) => (
          <li key={`${issue.code}-${index}`}>
            <strong>
              <code>{issue.marker}</code>
              {issue.code === 'UNKNOWN_FIELD' && '：系統沒有這個欄位'}
              {issue.code === 'MISSING_REQUIRED_FIELD' && '：少了這個必要欄位'}
              {MISPLACED.includes(issue.code) && '：放錯位置'}
              {issue.code === 'FIELD_NOT_AVAILABLE' && '：目前帶不出資料'}
              {issue.code === 'CONTINUOUS_SECTION_ON_ITEM_PAGE' &&
                '：表頭和項次會對不上'}
            </strong>
            <span>
              位置：
              {issue.code === 'MISSING_REQUIRED_FIELD'
                ? '整份檔案都找不到'
                : issue.location}
            </span>
            <span>{issue.hint}</span>
            {issue.suggestion && (
              <span className="report-template-suggestion">
                <span>
                  {issue.code === 'UNKNOWN_FIELD' ||
                  issue.code === 'UNKNOWN_BLOCK'
                    ? '你可能想用：'
                    : MISPLACED.includes(issue.code)
                      ? '可以寫成：'
                      : '請加上：'}
                  <code>{issue.suggestion}</code>
                </span>
                <Button
                  type="button"
                  aria-label={`複製 ${issue.suggestion}`}
                  onClick={() => void copy(index, issue.suggestion!)}
                >
                  複製
                </Button>
              </span>
            )}
            {copied?.index === index && (
              <Notice
                autoReveal={false}
                variant={copied.failed ? 'error' : 'success'}
              >
                {copied.text}
              </Notice>
            )}
          </li>
        ))}
      </ol>
    </section>
  )
}
