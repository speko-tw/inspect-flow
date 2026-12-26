import { expect, it } from 'vitest'
import { createMockSheets } from './engine'

it.each([undefined, '2026-12-27'])(
  '臺灣凌晨 00:30 完成查驗可用今天，明天仍被拒絕：%s',
  async (inspectionDate) => {
    const { transport, controls } = createMockSheets({
      role: 'engineer',
      now: '2026-12-26T16:30:00Z',
    })
    const world = controls.world()
    expect(world.clock.today).toBe('2026-12-27')
    const sheet = world.sheets.find((row) => row.status === 'COMPLETED')!
    sheet.status = 'IN_PROGRESS'
    const path = { id: sheet.id }
    await expect(
      transport('sheets.complete', {
        path,
        body: { inspection_date: '2026-12-28' },
      }),
    ).rejects.toMatchObject({ status: 422 })
    const done = await transport('sheets.complete', {
      path,
      body: inspectionDate ? { inspection_date: inspectionDate } : {},
    })
    expect(done.data.inspection_date).toBe('2026-12-27')
    expect(done.data.completed_at).toBe('2026-12-26T16:30:00Z')
  },
)
