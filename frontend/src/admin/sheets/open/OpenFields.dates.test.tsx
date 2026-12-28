import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { BasicFields } from './OpenFields'
import { emptyForm, openRow } from './openForm'

it('F17 未填日期有明確空值提示，未操作與清空皆保留 null', () => {
  function Harness() {
    const [form, setForm] = useState(emptyForm)
    return (
      <>
        <BasicFields
          part="due"
          form={form}
          errors={{}}
          change={(next) => setForm({ ...form, ...next })}
        />
        <output>{JSON.stringify(openRow(form).due_date)}</output>
      </>
    )
  }
  render(<Harness />)
  const input = screen.getByLabelText(/預定完成日/)
  expect(input).toHaveValue('')
  expect(screen.getByText('未設定')).toBeVisible()
  expect(screen.getByRole('status')).toHaveTextContent('null')
  fireEvent.change(input, { target: { value: '2026-12-27' } })
  expect(input).toHaveValue('2026-12-27')
  expect(screen.queryByText('未設定')).toBeNull()
  fireEvent.change(input, { target: { value: '' } })
  expect(screen.getByRole('status')).toHaveTextContent('null')
})
