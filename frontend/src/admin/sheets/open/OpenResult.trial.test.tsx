import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { sheetsApi, type SheetDetail } from '../../../sheets'
import { createMockSheets } from '../../../sheets/mock'
import { OpenResult } from './OpenResult'

afterEach(() => vi.restoreAllMocks())
it('草稿完成頁可就地選人派出，保留再開與復原為次要', async () => {
  const world = createMockSheets({ role: 'engineer' }).controls.world()
  const sheet: SheetDetail = {
    ...world.sheets.find((sheet) => sheet.status === 'DRAFT')!,
    allowed_actions: ['dispatch'],
  }
  const dispatch = vi
    .spyOn(sheetsApi, 'dispatchBatch')
    .mockResolvedValue({ items: [] })
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <OpenResult
        projectId={world.project.id}
        result={{
          mode: 'DRAFT',
          count: 1,
          creation_group_id: 'demo-group',
          items: [{ row_index: 0, location_index: 0, sheet }],
        }}
        assignees={[
          { id: 'demo-person', username: 'demo', name_zh: 'DEMO 人員' },
        ]}
        onRepeat={vi.fn()}
        onUndone={vi.fn()}
      />
    </MemoryRouter>,
  )
  const button = screen.getByRole('button', { name: '派出這 1 張' })
  expect(button).toHaveClass('btn-primary')
  expect(screen.getByRole('button', { name: '再開一張同樣的' })).toHaveClass(
    'btn-secondary',
  )
  await user.selectOptions(screen.getByLabelText(/派給/), 'demo-person')
  await user.click(button)
  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(world.project.id, {
      task_ids: [sheet.id],
      assignee_id: 'demo-person',
    }),
  )
  expect(await screen.findByText(/已建立並派出 1 張/)).toBeVisible()
})
