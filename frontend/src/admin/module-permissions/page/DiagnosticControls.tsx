import { Button, FormField } from '../../../components'
import { Notice } from '../../../ui/Notice'
import type { Project } from '../../projects/api'

/** 診斷時需要先選專案的操作類型。 */
export function diagnosticNeedsProject(action: string): boolean {
  return ['task-list', 'members'].includes(action)
}

/**
 * 診斷表單的輸入區：要檢查的操作、專案（部分操作才需要）、
 * 專案選項載入失敗的重試，以及「檢查帳號權限」按鈕。
 * 檢查只讀取不寫入，所以按鈕是次要層級，不與頁面其他主要動作競爭。
 */
export function DiagnosticControls({
  diagnosticAction,
  diagnosticProject,
  projects,
  projectOptionsStatus,
  projectOptionsError,
  checkDisabled,
  onActionChange,
  onProjectChange,
  onReloadProjects,
  onCheck,
}: {
  diagnosticAction: string
  diagnosticProject: string
  projects: Project[]
  projectOptionsStatus: 'idle' | 'loading' | 'ready' | 'error'
  projectOptionsError: string
  checkDisabled: boolean
  onActionChange: (action: string) => void
  onProjectChange: (projectId: string) => void
  onReloadProjects: () => void
  onCheck: () => void
}) {
  return (
    <div className="permission-diagnostic-form">
      <FormField id="diagnostic-action" label="要檢查的操作">
        {(control) => (
          <select
            {...control}
            value={diagnosticAction}
            onChange={(event) => onActionChange(event.target.value)}
          >
            <option value="task-list">查看任務清單</option>
            <option value="create-project">建立專案</option>
            <option value="template">管理範本庫</option>
            <option value="members">管理專案成員</option>
          </select>
        )}
      </FormField>
      {diagnosticNeedsProject(diagnosticAction) && (
        <FormField id="diagnostic-project" label="專案">
          {(control) => (
            <select
              {...control}
              value={diagnosticProject}
              disabled={projectOptionsStatus !== 'ready'}
              onChange={(event) => onProjectChange(event.target.value)}
            >
              <option value="" disabled={projectOptionsStatus !== 'ready'}>
                {projectOptionsStatus === 'error'
                  ? '無法載入專案'
                  : projectOptionsStatus !== 'ready'
                    ? '載入專案中…'
                    : '選擇專案'}
              </option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.project_code}／{project.name}
                </option>
              ))}
            </select>
          )}
        </FormField>
      )}
      {projectOptionsStatus === 'error' && (
        <div>
          <Notice autoReveal={false} variant="error">
            專案選項載入失敗：{projectOptionsError}
          </Notice>
          <Button onClick={onReloadProjects} type="button">
            重新載入專案選項
          </Button>
        </div>
      )}
      <div className="permission-form-actions">
        <Button disabled={checkDisabled} onClick={onCheck} type="button">
          檢查帳號權限
        </Button>
      </div>
    </div>
  )
}
