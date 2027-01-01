import { useCallback, useMemo, useState } from 'react'
import { useLocation } from 'react-router'
import type { FieldSheetDetail } from '../../../sheets'
import { BackLink } from '../../../layout/BackLink'
import EvidenceSection from '../../evidence/EvidenceSection'
import type {
  Coverage,
  FieldPhoto,
  PhotoManagementScope,
} from '../../evidence/types'
import FieldResults from '../FieldResults'
import { ResultLeaveGuard } from '../ResultLeaveGuard'
import { completedResults, completedTask } from './completedSheet'

/** 已完成的照片區唯讀，結果更正統一由外層守衛保護。 */
function readonlyPhotos() {}

/** 完成後仍可查看／更正與核對衝突，照片與結果共用一個離頁保護。 */
export function CompletedSheetResults({ sheet }: { sheet: FieldSheetDetail }) {
  const location = useLocation()
  const task = useMemo(() => completedTask(sheet), [sheet])
  const [coverage, setCoverage] = useState<Coverage | null>(null)
  const [photos, setPhotos] = useState<FieldPhoto[]>([])
  const [scope, setScope] = useState<PhotoManagementScope | null>(null)
  const [host, setHost] = useState<HTMLElement | null>(null)
  const [dirty, setDirty] = useState(false)
  const [photoRefresh, setPhotoRefresh] = useState(0)
  const corrected = useCallback((photo: FieldPhoto) => {
    setPhotos((rows) => rows.map((row) => (row.id === photo.id ? photo : row)))
    setPhotoRefresh((n) => n + 1)
  }, [])
  return (
    <>
      <BackLink to={`/sheets${location.search}`}>返回我的查驗單</BackLink>
      <h1>{sheet.name}</h1>
      <p>查驗已完成 · 實際檢查日 {sheet.inspection_date ?? '未記錄'}</p>
      <p>
        實際檢查人：{sheet.actual_inspector ?? '未記錄'}
        {sheet.proxy_entry ? '（代登）' : ''}
      </p>
      <ResultLeaveGuard active={dirty} />
      <FieldResults
        task={task}
        taskId={sheet.id}
        tableSource={completedResults}
        onCompleted={() => {}}
        onUnsavedChange={setDirty}
        coverage={coverage}
        photos={photos}
        onPhotoScopeChange={setScope}
        onPhotoHostChange={setHost}
        onPhotoCorrected={corrected}
      />
      <EvidenceSection
        taskId={sheet.id}
        status="COMPLETED"
        projectName={sheet.project_name}
        sheetName={sheet.name}
        projectReadonly={sheet.project_lifecycle_state !== 'ACTIVE'}
        location={task.location}
        onCoverageChange={setCoverage}
        onUnsavedChange={readonlyPhotos}
        onPhotosChange={setPhotos}
        photoRefreshKey={photoRefresh}
        photoScope={scope}
        photoHost={host}
        presentation={scope ? 'scoped' : 'feedback'}
      />
    </>
  )
}
