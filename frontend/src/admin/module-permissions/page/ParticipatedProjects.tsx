import { Link } from 'react-router'
import { Button } from '../../../components'
import type { ParticipatingProject } from '../api'

/**
 * 「參與專案與角色」清單：沒有角色的專案附「補上」連結，
 * 載入失敗時就近提供重新載入。participation 為 null 代表尚在載入。
 */
export function ParticipatedProjects({
  participation,
  onReload,
}: {
  participation: { projects: ParticipatingProject[]; error: string } | null
  onReload: () => void
}) {
  return (
    <>
      <h3>參與專案與角色</h3>
      {participation?.error && <p role="alert">{participation.error}</p>}
      {participation?.error && (
        <Button onClick={onReload}>重新載入參與專案</Button>
      )}
      {!participation && <p role="status">載入參與專案…</p>}
      {!participation?.error && participation?.projects.length === 0 && (
        <p>目前沒有參與專案。</p>
      )}
      <ul>
        {participation?.projects.map((project) => (
          <li key={project.id}>
            <Link to={`/projects/${project.id}/members`}>
              {project.project_code}／{project.name}
            </Link>
            ：
            {project.roles.length > 0 ? (
              project.roles.map((role) => role.name).join('、')
            ) : (
              <>
                尚未指派角色（
                <Link to={`/projects/${project.id}/members`}>補上</Link>）
              </>
            )}
          </li>
        ))}
      </ul>
    </>
  )
}
