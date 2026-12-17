import { useEffect, useRef, useState, type FormEvent } from 'react'

import { Button } from '../../components/Button'
import { isForbidden } from '../../http'
import { EmptyState } from '../../components'
import { useCurrentUser } from '../../auth/useCurrentUser'
import { ManagementApiError, managementErrorMessage } from '../api'
import {
  addProjectMember,
  listAssignableRoles,
  listMyProjects,
  listProjectsPage,
  type ProjectListItem,
  type Role,
} from '../projects/api'
import MemberRoleFields from '../projects/MemberRoleFields'
import { Notice } from '../../ui/Notice'
import { mapWithConcurrency } from '../mapWithConcurrency'

type CreatedPerson = {
  id: string
  username: string
  name_zh: string | null
}

type ProjectChoice = {
  id: string
  project_code: string
  name: string
}

type CatalogState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; projects: ProjectChoice[] }

type RolesState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; roles: Role[] }

const ROLE_LOOKUP_CONCURRENCY = 4

/** ADM-R56：在新增完成頁用正式成員 API 加入可管理的專案。 */
export function PeopleCreatedCompletion({
  created,
  onJoined,
}: {
  created: CreatedPerson
  onJoined: () => void
}) {
  const { user } = useCurrentUser()
  const [catalog, setCatalog] = useState<CatalogState>({ kind: 'loading' })
  const [catalogReload, setCatalogReload] = useState(0)
  const [selectedProjectId, setSelectedProjectId] = useState('')
  const [rolesState, setRolesState] = useState<RolesState>({ kind: 'idle' })
  const [selectedRoleIds, setSelectedRoleIds] = useState<string[]>([])
  const [roleError, setRoleError] = useState('')
  const [submitError, setSubmitError] = useState('')
  const [busy, setBusy] = useState(false)
  const [joined, setJoined] = useState<
    Array<{ projectId: string; projectName: string }>
  >([])
  const roleCache = useRef(new Map<string, Role[]>())
  const roleRequest = useRef(0)

  useEffect(() => {
    let active = true

    async function loadCatalog() {
      setCatalog({ kind: 'loading' })
      try {
        if (user.is_admin) {
          const projects: ProjectChoice[] = []
          let cursor: string | null = null
          do {
            const page = await listProjectsPage({ cursor, limit: 100 })
            projects.push(...page.items.map(projectChoice))
            cursor = page.next_cursor
          } while (cursor)
          if (active) setCatalog({ kind: 'ready', projects })
          return
        }

        if (!user.can_manage_project_planning_or_members) {
          if (active) setCatalog({ kind: 'ready', projects: [] })
          return
        }

        const visibleProjects = await listMyProjects()
        const manageable: ProjectChoice[] = []
        const errors: unknown[] = []
        await mapWithConcurrency(
          visibleProjects,
          async (project) => {
            try {
              const roles = await listAssignableRoles(project.id)
              if (roles.length > 0) {
                roleCache.current.set(project.id, roles)
                manageable.push(projectChoice(project))
              }
            } catch (caught) {
              if (!isForbidden(caught)) errors.push(caught)
            }
          },
          { limit: ROLE_LOOKUP_CONCURRENCY, isStale: () => !active },
        )
        if (errors.length > 0) throw errors[0]
        if (active)
          setCatalog({
            kind: 'ready',
            projects: manageable.sort((left, right) =>
              `${left.project_code}${left.name}`.localeCompare(
                `${right.project_code}${right.name}`,
                'zh-Hant',
              ),
            ),
          })
      } catch (caught) {
        if (active)
          setCatalog({
            kind: 'error',
            message: managementErrorMessage(caught),
          })
      }
    }

    void loadCatalog()
    return () => {
      active = false
      roleRequest.current += 1
    }
  }, [
    catalogReload,
    user.can_manage_project_planning_or_members,
    user.is_admin,
  ])

  async function selectProject(projectId: string) {
    roleRequest.current += 1
    const requestId = roleRequest.current
    setSelectedProjectId(projectId)
    setSelectedRoleIds([])
    setRoleError('')
    setSubmitError('')
    if (!projectId) {
      setRolesState({ kind: 'idle' })
      return
    }
    const cached = roleCache.current.get(projectId)
    if (cached) {
      setRolesState({ kind: 'ready', roles: cached })
      return
    }
    setRolesState({ kind: 'loading' })
    try {
      const roles = await listAssignableRoles(projectId)
      roleCache.current.set(projectId, roles)
      if (roleRequest.current === requestId)
        setRolesState({ kind: 'ready', roles })
    } catch (caught) {
      if (roleRequest.current === requestId)
        setRolesState({
          kind: 'error',
          message: managementErrorMessage(caught),
        })
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !selectedProjectId || rolesState.kind !== 'ready') return
    if (selectedRoleIds.length === 0) {
      setRoleError('請至少選擇一個專案角色。')
      return
    }
    setBusy(true)
    setRoleError('')
    setSubmitError('')
    try {
      await addProjectMember(selectedProjectId, created.id, selectedRoleIds)
      const project =
        catalog.kind === 'ready'
          ? catalog.projects.find((item) => item.id === selectedProjectId)
          : undefined
      setJoined((current) =>
        current.some((item) => item.projectId === selectedProjectId)
          ? current
          : [
              ...current,
              {
                projectId: selectedProjectId,
                projectName: project?.name ?? '專案',
              },
            ],
      )
      setSelectedProjectId('')
      setRolesState({ kind: 'idle' })
      setSelectedRoleIds([])
      onJoined()
    } catch (caught) {
      if (
        caught instanceof ManagementApiError &&
        caught.code === 'project.member_conflict'
      ) {
        setSubmitError('這位人員已加入該專案；請重新載入人員詳情確認。')
      } else {
        setSubmitError(managementErrorMessage(caught))
      }
    } finally {
      setBusy(false)
    }
  }

  const visibleProjects =
    catalog.kind === 'ready'
      ? catalog.projects.filter(
          (project) => !joined.some((item) => item.projectId === project.id),
        )
      : []

  return (
    <section
      aria-labelledby="created-join-heading"
      className="account-created-join"
    >
      <h3 id="created-join-heading">加入專案</h3>
      <p>選擇專案和正式角色，加入後這位人員才能查看該專案內容。</p>
      {joined.map((item) => (
        <Notice key={item.projectId}>已加入「{item.projectName}」。</Notice>
      ))}
      {catalog.kind === 'loading' && <p role="status">載入可管理的專案…</p>}
      {catalog.kind === 'error' && (
        <>
          <Notice variant="error">專案清單載入失敗：{catalog.message}</Notice>
          <Button
            onClick={() => setCatalogReload((value) => value + 1)}
            type="button"
            variant="secondary"
          >
            重新載入專案
          </Button>
        </>
      )}
      {catalog.kind === 'ready' && visibleProjects.length === 0 && (
        <EmptyState
          kind="empty"
          subject="可管理的專案"
          description={
            user.is_admin
              ? '目前沒有可加入的專案。'
              : '目前沒有你可管理成員的專案，請專案經理將新人加入專案。'
          }
        />
      )}
      {catalog.kind === 'ready' && visibleProjects.length > 0 && (
        <form onSubmit={(event) => void submit(event)}>
          <label htmlFor="created-person-project">專案</label>
          <select
            disabled={busy}
            id="created-person-project"
            onChange={(event) => void selectProject(event.target.value)}
            value={selectedProjectId}
          >
            <option value="">選擇專案</option>
            {visibleProjects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.project_code}／{project.name}
              </option>
            ))}
          </select>
          {rolesState.kind === 'loading' && <p role="status">載入專案角色…</p>}
          {rolesState.kind === 'error' && (
            <>
              <Notice variant="error">
                角色清單載入失敗：{rolesState.message}
              </Notice>
              <Button
                disabled={busy}
                onClick={() => void selectProject(selectedProjectId)}
                type="button"
                variant="secondary"
              >
                重新載入角色
              </Button>
            </>
          )}
          {rolesState.kind === 'ready' && (
            <MemberRoleFields
              error={roleError}
              onChange={setSelectedRoleIds}
              roles={rolesState.roles}
              selected={selectedRoleIds}
            />
          )}
          {submitError && <Notice variant="error">{submitError}</Notice>}
          <Button
            disabled={
              busy ||
              !selectedProjectId ||
              rolesState.kind !== 'ready' ||
              selectedRoleIds.length === 0
            }
            loading={busy}
            type="submit"
            variant="primary"
          >
            加入專案
          </Button>
        </form>
      )}
    </section>
  )
}

function projectChoice(
  project:
    | ProjectListItem
    | {
        id: string
        project_code: string
        name: string
      },
): ProjectChoice {
  return {
    id: project.id,
    project_code: project.project_code,
    name: project.name,
  }
}
