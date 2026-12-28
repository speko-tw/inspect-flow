import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { checklistsApi } from '../../../sheets'
import { PickTemplate } from './InlineChoices'

afterEach(() => vi.restoreAllMocks())

it('F14 範本選擇是 modal，背景 inert，搜尋、類型與選後確認皆可用', async () => {
  vi.spyOn(checklistsApi, 'templates').mockResolvedValue({
    items: [
      {
        id: 'demo-a',
        name: 'DEMO 進料',
        inspection_type: 'INTAKE',
        system: null,
        category_name: null,
        point_count: 3,
      },
      {
        id: 'demo-b',
        name: 'DEMO 測試',
        inspection_type: 'TEST',
        system: null,
        category_name: null,
        point_count: 4,
      },
    ],
    next_cursor: null,
  })
  const cancel = vi.fn()
  const view = render(
    <>
      <button>DEMO 背景</button>
      <PickTemplate
        projectId="demo"
        type="INTAKE"
        onAdded={vi.fn()}
        onCancel={cancel}
      />
    </>,
  )
  const dialog = await screen.findByRole('dialog')
  expect(dialog).toHaveAttribute('aria-modal', 'true')
  expect(view.container).toHaveAttribute('inert')
  const confirm = within(dialog).getByRole('button', { name: '用這份' })
  expect(confirm).toBeDisabled()
  fireEvent.change(within(dialog).getByLabelText('範本類型'), {
    target: { value: '' },
  })
  fireEvent.change(within(dialog).getByLabelText('搜尋範本'), {
    target: { value: '測試' },
  })
  const radio = await within(dialog).findByRole('radio', { name: /DEMO 測試/ })
  expect(within(dialog).queryByRole('radio', { name: /DEMO 進料/ })).toBeNull()
  fireEvent.click(radio)
  expect(confirm).toBeEnabled()
  fireEvent.keyDown(dialog, { key: 'Escape' })
  expect(cancel).toHaveBeenCalledOnce()
  view.unmount()
  expect(view.container).not.toHaveAttribute('inert')
})
