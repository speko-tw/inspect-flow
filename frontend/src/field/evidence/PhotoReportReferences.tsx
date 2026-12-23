import type { FieldPhoto } from './types'

/** 正式報告引用鎖定的原因與更正方式，留在照片操作旁。 */
export function PhotoReportReferences({ photo }: { photo: FieldPhoto }) {
  if (!photo.report_references?.length) return null
  return (
    <div className="evidence-hint" role="note">
      <p>這張照片已用於正式報告，不能刪除或替換現場版：</p>
      <ul>
        {photo.report_references.map((report) => (
          <li key={report.report_id}>
            {report.document_number} 版次 {report.revision_label}
          </li>
        ))}
      </ul>
      <p>要更正請新增正確照片，並請專案經理出新版；已核發的報告保持原內容。</p>
    </div>
  )
}
