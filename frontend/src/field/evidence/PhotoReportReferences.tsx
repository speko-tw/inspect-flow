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
      <p>
        如果只是照片放錯、查核判定與實測值正確，請專案經理出新版，並在挑選時取消這張照片；不必重新查核，照片仍保留在查核紀錄。
      </p>
      <p>
        如果判定、實測值或現場查核也要更正，請先由內業走重新查核流程；現場補查、補拍並完成任務後，再出新版挑選正確內容。
        舊核發報告保持原內容。
      </p>
    </div>
  )
}
