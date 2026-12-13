import { FormField } from '../../../components'
import type { Project } from '../../projects/api'
import type { Profile } from './moduleProfiles'

/**
 * 新增帳號精靈第三步：選擇要加入的專案（可略過）。主管只看全公司
 * 進度，不需要加入專案，所以選單停用。
 */
export function WizardProjectStep({
  projects,
  projectId,
  profile,
  locked,
  loading,
  onChange,
}: {
  projects: Project[]
  projectId: string
  profile: Profile | null
  locked: boolean
  loading: boolean
  onChange: (projectId: string) => void
}) {
  return (
    <FormField
      description={
        profile === 'manager'
          ? '主管只看全公司進度，不需要加入專案。'
          : '現場查核與外部協作人員要先加入專案，才看得到任務。'
      }
      id="wizard-project"
      label="加入專案（可略過）"
    >
      {(control) => (
        <select
          {...control}
          disabled={locked || profile === 'manager' || loading}
          value={projectId}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">{loading ? '載入專案中…' : '稍後再加入'}</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.project_code}／{project.name}
            </option>
          ))}
        </select>
      )}
    </FormField>
  )
}
