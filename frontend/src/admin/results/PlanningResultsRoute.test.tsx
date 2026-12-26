import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Link, Route, Routes } from 'react-router'
import { useState } from 'react'

import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import { useUnsavedNavigationGuard } from '../../ui/navigation'
import { OfficeResultsPage } from './OfficeResultsPage'
import type { InspectionTask } from '../planning/api'
import { getResults, readHistory } from './api'

vi.mock('./api', () => ({ getResults: vi.fn(), readHistory: vi.fn() }))

const task = {
  id: 'task-demo-1',
  name: '示範查驗單',
  status: 'COMPLETED',
  items: [],
} as unknown as InspectionTask

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(getResults).mockResolvedValue({ items: [], has_defects: false })
  vi.mocked(readHistory).mockResolvedValue([])
})

function ResultsHarness() {
  const [dirty, setDirty] = useState(false)
  const guard = useUnsavedNavigationGuard(dirty)
  return (
    <OfficeResultsPage
      task={task}
      projectName="示範專案"
      taskPath="/projects/project-demo-1/sheets/task-demo-1"
      canRead
      canFollowUp
      canCorrect
      canReadHistory
      canReadPhotos={false}
      navigationGuard={guard}
      onDirtyChange={setDirty}
    />
  )
}

describe('T9 與查驗單路由整合', () => {
  it('更正草稿的站內離開只使用一個 blocker，保留及放棄都有效', async () => {
    vi.mocked(getResults).mockResolvedValue({
      has_defects: true,
      items: [
        {
          item_id: 'item',
          title: '固定',
          item_status: 'COMPLETED',
          needs_reinspection: false,
          points: [
            {
              point_id: 'point',
              sequence: 1,
              title: '固定點',
              measurement_fields: [],
              result: {
                point_id: 'point',
                outcome: 'FAIL',
                severity: 'MODERATE',
                comment: '待補強',
                na_reason: null,
                measurements: [],
                revision: 1,
                recorded_by: { name_zh: '檢查員', is_me: true },
                updated_at: '2026-12-06T01:00:00Z',
                voided_at: null,
                void_reason: null,
                follow_up: { status: 'OPEN', count: 0, latest: null },
              },
            },
          ],
        },
      ],
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await act(async () => {
        render(
          <DataMemoryRouter
            initialEntries={['/projects/project-demo-1/sheets/task-demo-1']}
          >
            <Routes>
              <Route
                path="/projects/:projectId/sheets/:taskId"
                element={
                  <>
                    <ResultsHarness />
                    <Link to="/outside">離開結果頁</Link>
                  </>
                }
              />
              <Route path="/outside" element={<h1>其他頁面</h1>} />
            </Routes>
          </DataMemoryRouter>,
        )
      })
      fireEvent.click(
        await screen.findByRole('button', { name: /項次 1：固定點/ }),
      )
      fireEvent.click(screen.getByRole('button', { name: '更正結果' }))
      fireEvent.change(screen.getByLabelText('註解'), {
        target: { value: '尚未完成的更正草稿' },
      })
      fireEvent.click(screen.getByRole('link', { name: '離開結果頁' }))
      expect(await screen.findByText('有尚未儲存的變更')).toBeVisible()
      fireEvent.click(screen.getByRole('button', { name: '留在更正頁' }))
      expect(screen.getByLabelText('註解')).toHaveValue('尚未完成的更正草稿')
      fireEvent.click(screen.getByRole('link', { name: '離開結果頁' }))
      fireEvent.click(await screen.findByRole('button', { name: '放棄修改' }))
      await waitFor(() => expect(screen.queryByLabelText('註解')).toBeNull())
      expect(
        await screen.findByRole('heading', { name: '其他頁面' }),
      ).toBeVisible()
      expect(
        warn.mock.calls
          .flat()
          .some((value) => String(value).includes('one blocker')),
      ).toBe(false)
    } finally {
      warn.mockRestore()
    }
  })
})
