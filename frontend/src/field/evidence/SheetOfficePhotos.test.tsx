import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SheetOfficePhotos } from './SheetOfficePhotos'
import { fetchCoverage } from './evidenceApi'
import { createMockSheets } from '../../sheets/mock'
import { fieldApi, setSheetsTransport } from '../../sheets'

const received = vi.hoisted(() => vi.fn())
vi.mock('./evidenceApi', () => ({ fetchCoverage: vi.fn() }))
vi.mock('../../admin/evidence/OfficeEvidencePage', () => ({
  OfficeEvidencePage: (props: unknown) => {
    received(props)
    return <p>內業照片組件</p>
  },
}))

async function sheet() {
  const mock = createMockSheets()
  const restore = setSheetsTransport(mock.transport)
  try {
    return await fieldApi.get((await fieldApi.list()).items[0].id)
  } finally {
    restore()
  }
}

describe('新單的內業照片入口', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(fetchCoverage).mockResolvedValue({
      all_points_satisfied: true,
      items: [
        {
          item_id: 'demo-group',
          title: 'DEMO 檢查表',
          overview_count: 0,
          points: [],
        },
      ],
    })
  })
  it('從coverage帶真群組與新返回路徑，完成單不開刪除', async () => {
    const data = { ...(await sheet()), status: 'COMPLETED' as const }
    render(
      <MemoryRouter>
        <SheetOfficePhotos
          sheet={data}
          codes={['evidence.manage', 'evidence.read_history']}
        />
      </MemoryRouter>,
    )
    await screen.findByText('內業照片組件')
    expect(fetchCoverage).toHaveBeenCalledWith(data.id)
    expect(received).toHaveBeenLastCalledWith(
      expect.objectContaining({
        taskId: data.id,
        backPath: `/sheets/${data.id}/photos`,
        canEdit: true,
        canDelete: false,
        canReadHistory: true,
        items: [
          { id: 'demo-group', current_snapshot: { title: 'DEMO 檢查表' } },
        ],
      }),
    )
    expect(received.mock.lastCall?.[0]).not.toHaveProperty('planId')
  })
  it('權限不足不讀coverage也不掛內業編修器', async () => {
    render(
      <MemoryRouter>
        <SheetOfficePhotos sheet={await sheet()} codes={[]} />
      </MemoryRouter>,
    )
    expect(screen.getByText('你沒有內業照片編修權限。')).toBeVisible()
    expect(fetchCoverage).not.toHaveBeenCalled()
    expect(received).not.toHaveBeenCalled()
  })
  it('專案封存後唯讀', async () => {
    render(
      <MemoryRouter>
        <SheetOfficePhotos
          sheet={{
            ...(await sheet()),
            status: 'COMPLETED',
            project_lifecycle_state: 'ARCHIVED',
          }}
          codes={['evidence.manage']}
        />
      </MemoryRouter>,
    )
    await waitFor(() => expect(received).toHaveBeenCalled())
    expect(received).toHaveBeenLastCalledWith(
      expect.objectContaining({
        canEdit: false,
        canDelete: false,
      }),
    )
  })
})
