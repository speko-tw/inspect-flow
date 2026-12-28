import { useEffect, useState } from 'react'
import * as api from '../api'
import { listTemplates } from '../ReportTemplateApi'
import { ReportDefaultsPanel } from './ReportDefaultsPanel'
import type { ReportDefaults, DefaultTemplate } from './types'
import { Notice } from '../../../ui/Notice'
import { Button } from '../../../components'
import {
  useUnsavedNavigationGuard,
  UnsavedLeaveBox,
} from '../../../ui/navigation'

/** RPT-R37：正式設定容器，保存後重讀，離開保留未存輸入。 */
export function ReportDefaultsSection({
  projectId,
  canManage,
}: {
  projectId: string
  canManage: boolean
}) {
  const [value, setValue] = useState<ReportDefaults | null>(null)
  const [templates, setTemplates] = useState<DefaultTemplate[]>([])
  const [error, setError] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [retry, setRetry] = useState(0)
  const leave = useUnsavedNavigationGuard(dirty)
  useEffect(() => {
    let active = true
    Promise.all([api.getReportDefaults(projectId), listTemplates()])
      .then(([next, catalog]) => {
        if (!active) return
        setValue(next)
        setTemplates(
          catalog.items.map((t) => ({
            id: t.id,
            name: t.name,
            available: !!t.active_version_id,
          })),
        )
        setError(false)
      })
      .catch(() => {
        if (active) setError(true)
      })
    return () => {
      active = false
    }
  }, [projectId, retry])
  return (
    <>
      <UnsavedLeaveBox guard={leave} />
      <h1>報告設定</h1>
      {error && (
        <Notice variant="error">
          報告設定讀不到，請重新載入。
          <Button onClick={() => setRetry((v) => v + 1)}>重新載入</Button>
        </Notice>
      )}
      {!value && !error && <p>載入報告設定…</p>}
      {value && (
        <ReportDefaultsPanel
          value={value}
          highestAssigned={value.highest_assigned_number ?? undefined}
          templates={templates}
          canManage={canManage}
          onDirtyChange={setDirty}
          onSave={async (patch) => {
            await api.patchReportDefaults(projectId, patch)
            try {
              setValue(await api.getReportDefaults(projectId))
            } catch (cause) {
              throw new Error('saved_read_failed', { cause })
            }
          }}
        />
      )}
    </>
  )
}
