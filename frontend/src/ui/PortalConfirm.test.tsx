import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { waitForFocus } from '../testing/focus'
import { PortalConfirm } from './PortalConfirm'

it('modal 停用背景、Tab 不離框，關閉後回指定的原始觸發者', async () => {
  function Harness() {
    const [open, setOpen] = useState(false)
    return (
      <>
        <button id="demo-launcher" onClick={() => setOpen(true)}>
          DEMO 開啟
        </button>
        {open && (
          <PortalConfirm
            title="DEMO 選擇"
            confirmLabel="DEMO 確認"
            returnFocusId="demo-launcher"
            onConfirm={vi.fn()}
            onCancel={() => setOpen(false)}
          >
            <label>
              DEMO 名稱
              <input />
            </label>
          </PortalConfirm>
        )}
      </>
    )
  }
  const user = userEvent.setup()
  const { container } = render(<Harness />)
  const trigger = screen.getByRole('button', { name: 'DEMO 開啟' })
  await user.click(trigger)
  const dialog = screen.getByRole('dialog', { name: 'DEMO 選擇' })
  expect(dialog).toHaveAttribute('aria-modal', 'true')
  expect(container).toHaveAttribute('inert')
  await waitForFocus(screen.getByRole('button', { name: '取消' }))
  await user.tab()
  await waitForFocus(screen.getByRole('button', { name: 'DEMO 確認' }))
  await user.tab()
  await waitForFocus(screen.getByRole('textbox', { name: 'DEMO 名稱' }))
  await user.tab({ shift: true })
  await waitForFocus(screen.getByRole('button', { name: 'DEMO 確認' }))
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(container).not.toHaveAttribute('inert')
  await waitForFocus(trigger)
})

it('成功選用後焦點回原選擇欄，不停在 body', async () => {
  function Harness() {
    const [open, setOpen] = useState(false)
    return (
      <>
        <button id="demo-success" onClick={() => setOpen(true)}>
          DEMO 開啟
        </button>
        {open && (
          <PortalConfirm
            title="DEMO 成功"
            returnFocusId="demo-success"
            confirmLabel="DEMO 用這份"
            onConfirm={() => setOpen(false)}
            onCancel={() => setOpen(false)}
          >
            DEMO 內容
          </PortalConfirm>
        )}
      </>
    )
  }
  const user = userEvent.setup()
  render(<Harness />)
  const trigger = screen.getByRole('button', { name: 'DEMO 開啟' })
  await user.click(trigger)
  await user.click(screen.getByRole('button', { name: 'DEMO 用這份' }))
  await waitForFocus(trigger)
})
