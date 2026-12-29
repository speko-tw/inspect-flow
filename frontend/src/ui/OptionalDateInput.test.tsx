import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { Field } from '../components'
import { OptionalDateInput } from './OptionalDateInput'

it.each(['date', 'datetime-local'] as const)(
  '空 %s 聚焦、點選與離開不偷偷填今天；選值及清空保留原生字串',
  async (type) => {
    const change = vi.fn()
    const blur = vi.fn()
    function Harness() {
      const [value, setValue] = useState('')
      return (
        <Field id="demo-date" label="DEMO 日期">
          <OptionalDateInput
            type={type}
            value={value}
            onBlur={blur}
            onChange={(event) => {
              change(event.target.value)
              setValue(event.target.value)
            }}
          />
        </Field>
      )
    }
    render(<Harness />)
    const user = userEvent.setup()
    const input = screen.getByLabelText('DEMO 日期') as HTMLInputElement
    expect(input).toHaveValue('')
    expect(screen.getByText('未設定')).toBeVisible()
    await user.click(input)
    expect(input).toHaveAttribute('type', type)
    expect(input).toHaveValue('')
    expect(change).not.toHaveBeenCalled()
    await user.tab()
    expect(blur).toHaveBeenCalledOnce()
    expect(screen.getByText('未設定')).toBeVisible()
    const value = type === 'date' ? '2026-12-27' : '2026-12-27T09:30'
    fireEvent.change(input, { target: { value } })
    expect(change).toHaveBeenLastCalledWith(value)
    expect(input).toHaveValue(value)
    fireEvent.change(input, { target: { value: '' } })
    expect(change).toHaveBeenLastCalledWith('')
    expect(input).toHaveValue('')
    expect(screen.getByText('未設定')).toBeVisible()
  },
)

it('篩選的空日期寫不限，必填語意與欄位 id 仍交給原生輸入', () => {
  render(
    <Field id="demo-filter-date" label="DEMO 起日" required>
      <OptionalDateInput emptyLabel="不限" value="" onChange={vi.fn()} />
    </Field>,
  )
  const input = screen.getByLabelText(/DEMO 起日/)
  expect(input).toBeRequired()
  expect(input).toHaveAttribute('id', 'demo-filter-date')
  expect(screen.getByText('不限')).toBeVisible()
})

afterEach(() => vi.restoreAllMocks())

it('日期打到一半離欄顯示未完成，不能默默當空值送出', async () => {
  const save = vi.fn()
  const change = vi.fn()
  render(
    <form
      aria-label="DEMO 日期表單"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
    >
      <label>
        DEMO 日期
        <OptionalDateInput value="2026-12-27" onChange={change} />
      </label>
      <button type="submit">DEMO 儲存</button>
    </form>,
  )
  const input = screen.getByLabelText('DEMO 日期') as HTMLInputElement
  const bad = vi
    .spyOn(Object.getPrototypeOf(input.validity), 'badInput', 'get')
    .mockReturnValue(true)
  fireEvent.input(input, { target: { value: '' } })
  fireEvent.blur(input)
  expect(screen.getByText('日期還沒填完整，請補齊或清除。')).toBeVisible()
  expect(input).toHaveAttribute('aria-invalid', 'true')
  fireEvent.submit(screen.getByRole('form'))
  expect(save).not.toHaveBeenCalled()
  expect(change).not.toHaveBeenCalled()
  bad.mockReturnValue(false)
  fireEvent.change(input, { target: { value: '2026-12-28' } })
  fireEvent.submit(screen.getByRole('form'))
  expect(save).toHaveBeenCalledOnce()
})

it('日期清空：未完成日期離欄後全部清除，不保留舊旗標或舊日期', () => {
  const save = vi.fn()
  const change = vi.fn()
  render(
    <form
      noValidate
      aria-label="DEMO 清空"
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
    >
      <label>
        DEMO 日期
        <OptionalDateInput value="2026-12-27" onChange={change} />
      </label>
      <button type="submit">DEMO 儲存</button>
    </form>,
  )
  const input = screen.getByLabelText('DEMO 日期') as HTMLInputElement
  const bad = vi
    .spyOn(Object.getPrototypeOf(input.validity), 'badInput', 'get')
    .mockReturnValue(true)
  fireEvent.input(input, { target: { value: '' } })
  fireEvent.blur(input)
  expect(screen.getByText('日期還沒填完整，請補齊或清除。')).toBeVisible()
  bad.mockReturnValue(false)
  // 原生空字串沒有變，完整清除分段可能只在離欄時可辨識。
  fireEvent.blur(input)
  fireEvent.submit(screen.getByRole('form'))
  expect(save).toHaveBeenCalledOnce()
  expect(screen.queryByText('日期還沒填完整，請補齊或清除。')).toBeNull()
  expect(change).toHaveBeenCalledOnce()
  expect(change.mock.calls[0]![0].target.value).toBe('')
})
