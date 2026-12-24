import { Notice } from '../../ui/Notice'
import type { TemplateChoice } from './useReportTemplateChoice'
import './ReportTemplatesPage.css'

/** RPT-R02：專案守門只給啟用樣板名稱與說明，不開放管理操作。 */
export function ReportTemplateChoice({ choice }: { choice: TemplateChoice }) {
  const { items, selected, error } = choice
  return (
    <section className="report-template-choice">
      <label htmlFor="report-template-choice">報告樣板</label>
      <select
        id="report-template-choice"
        aria-describedby="report-template-choice-help"
        value={selected?.id ?? ''}
        onChange={(event) => choice.select(event.target.value)}
      >
        {!items.some((row) => row.is_default) && (
          <option value="">系統內建自主檢查表</option>
        )}
        {items.map((row) => (
          <option key={row.id} value={row.id}>
            {row.name}・v{row.version}
            {row.is_builtin ? '（系統內建）' : ''}
            {row.is_default ? '・預設' : ''}
          </option>
        ))}
      </select>
      <div id="report-template-choice-help">
        <p>
          {selected?.description ||
            (!selected || selected.is_builtin
              ? '依查核項目分頁，包含查驗照片頁。'
              : '這份樣板沒有填寫說明。')}
        </p>
        <p className="field-hint">報告建立後不能換樣板，請先確認。</p>
      </div>
      {error && (
        <Notice variant="info" autoReveal={false}>
          其他樣板暫時無法載入，仍可使用內建自主檢查表。{error}
          <button type="button" onClick={choice.reload}>
            重新載入樣板
          </button>
        </Notice>
      )}
    </section>
  )
}
