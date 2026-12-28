import type { TemplateMapping } from './ReportTemplateApi'

/** RPT-R06：逐項列出辨認的標記與位置，不顯示內部資料來源路徑。 */
export function ReportTemplateFields({
  mapping,
}: {
  mapping: TemplateMapping
}) {
  return (
    <section className="report-template-fields">
      <h2 className="section-title">檢查結果</h2>
      <p>以下標記已通過檢查；正式資料由建立報告的人挑選。</p>
      <ul>
        {mapping.fields.map((field, index) => (
          <li key={`f-${index}`}>
            <strong>{`{{${field.name}}}`}</strong>
            <span>{field.location}</span>
          </li>
        ))}
        {mapping.blocks.map((block, index) => (
          <li key={`b-${index}`}>
            <strong>{block.name}重複區塊</strong>
            <span>{block.location}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
