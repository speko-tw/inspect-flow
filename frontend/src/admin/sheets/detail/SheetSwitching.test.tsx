import { act, fireEvent, render, screen } from '@testing-library/react'
import { Route, Routes, useNavigate } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'

import { setSheetsTransport } from '../../../sheets'
import { createMockSheets, PROJECT_ID } from '../../../sheets/mock'
import { DataMemoryRouter } from '../../../testing/DataMemoryRouter'
import { ProjectLifecycleContext } from '../../projectHome/ProjectSectionShell'
import SheetDetailPage from './SheetDetailPage'

vi.mock('../../projects/api', () => ({
  listProjectMembers: vi.fn(async () => []),
}))

let restore: (() => void) | undefined
afterEach(() => restore?.())

function Switcher({ to }: { to: string }) {
  const navigate = useNavigate()
  return <button onClick={() => navigate(to)}>切到另一張單</button>
}

it('快速切換兩張單：前一張的慢回應不會蓋掉後一張', async () => {
  const mock = createMockSheets({ role: 'manager' })
  const [first, second] = mock.controls
    .world()
    .sheets.filter((sheet, index, all) => {
      return all.findIndex((other) => other.name === sheet.name) === index
    })
  expect(first.name).not.toBe(second.name)
  let releaseFirst: () => void = () => undefined
  const firstRelease = new Promise<void>((resolve) => {
    releaseFirst = resolve
  })
  restore = setSheetsTransport((async (id, args) => {
    // 第一張的單頁回應被拖住，第二張立刻回來。
    if (
      id === 'sheets.get' &&
      (args.path as { id?: string } | undefined)?.id === first.id
    )
      await firstRelease
    return mock.transport(id, args)
  }) as typeof mock.transport)
  const base = `/projects/${PROJECT_ID}/sheets`
  render(
    <DataMemoryRouter initialEntries={[`${base}/${first.id}`]}>
      <Switcher to={`${base}/${second.id}`} />
      <Routes>
        <Route
          path="/projects/:projectId/sheets/:sheetId/*"
          element={
            <ProjectLifecycleContext.Provider value="ACTIVE">
              <SheetDetailPage canCreate canReadHistory />
            </ProjectLifecycleContext.Provider>
          }
        />
      </Routes>
    </DataMemoryRouter>,
  )
  fireEvent.click(screen.getByRole('button', { name: '切到另一張單' }))
  expect(
    await screen.findByRole('heading', { name: second.name }),
  ).toBeVisible()
  // 前一張現在才回來。
  await act(async () => {
    releaseFirst()
    await new Promise((resolve) => setTimeout(resolve, 50))
  })
  expect(screen.getByRole('heading', { name: second.name })).toBeVisible()
  expect(screen.queryByRole('heading', { name: first.name })).toBeNull()
})
