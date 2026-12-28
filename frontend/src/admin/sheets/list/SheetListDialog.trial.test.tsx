import { render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createMockSheets } from '../../../sheets/mock'
import SheetListDialog from './SheetListDialog'

it('F23 派出框具名呈現本次處理的張數與每張單名', () => {
  const world = createMockSheets({ role: 'engineer' }).controls.world()
  const first = world.sheets.find((item) => item.status === 'DRAFT')!
  const items = [
    { ...first, name: 'DEMO 第一張' },
    { ...first, id: 'demo-second', name: 'DEMO 第二張' },
  ]
  render(
    <SheetListDialog
      dialog="dispatch"
      busy={false}
      target={null}
      dispatchable={items}
      assignee=""
      setAssignee={vi.fn()}
      members={[]}
      error=""
      onCancel={vi.fn()}
      onConfirm={vi.fn()}
    />,
  )
  const dialog = screen.getByRole('dialog', { name: '派出 2 張' })
  expect(
    within(dialog).getByRole('list', { name: '這次派出的查驗單' }),
  ).toHaveTextContent('DEMO 第一張')
  expect(within(dialog).getByRole('list')).toHaveTextContent('DEMO 第二張')
})
