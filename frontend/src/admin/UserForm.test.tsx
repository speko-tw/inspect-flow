// 新增使用者表單的可用性提示（#284 第 4～6 項）。

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import UserForm from './UserForm'

const companies = [
  {
    id: 'company-1',
    name: '示範公司',
    is_active: true,
    deleted_at: null,
  },
]

function renderForm() {
  return render(
    <UserForm
      companies={companies}
      onCreated={() => {}}
      onDirtyChange={() => {}}
    />,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('UserForm 必填標示（#284 第 4 項）', () => {
  it('帳號名稱、Email、中文姓名顯示共用必填標記，其他欄位沒有', () => {
    const { container } = renderForm()

    for (const label of [/^帳號名稱/, /^Email/, /^中文姓名/]) {
      const field = screen.getByLabelText(label)
      expect(field).toBeRequired()
      const id = field.getAttribute('id')
      expect(
        document.querySelector(`label[for="${id}"] .required-mark`),
      ).toBeInTheDocument()
    }
    // 沒有帳號類型選項：外部協作人員已移除（#1071）。
    expect(screen.queryByRole('radiogroup')).toBeNull()
    for (const label of [/^英文姓名/, /^公司/, /^部門/, /^地點/, /^工號/]) {
      expect(
        document.querySelector(
          `label[for="${screen.getByLabelText(label).getAttribute('id')}"] ` +
            '.required-mark',
        ),
      ).not.toBeInTheDocument()
    }
    // 「*」只是視覺標示，不進入無障礙名稱。
    expect(
      container.querySelectorAll('.required-mark[aria-hidden="true"]'),
    ).toHaveLength(3)
    expect(
      screen.getByRole('textbox', { name: '帳號名稱' }),
    ).toBeInTheDocument()
  })
})

describe('UserForm 延後載入公司選項（#712）', () => {
  it('聚焦公司欄位時請求公司選項', () => {
    const onCompanyOptionsRequested = vi.fn()
    render(
      <UserForm
        companies={companies}
        onCompanyOptionsRequested={onCompanyOptionsRequested}
        onCreated={() => {}}
      />,
    )

    fireEvent.focus(screen.getByLabelText(/^公司/))

    expect(onCompanyOptionsRequested).toHaveBeenCalledOnce()
  })
})

describe('UserForm 反灰欄位說明（#284 第 5 項）', () => {
  it('未連結公司時，部門、地點、工號反灰並各自說明原因', () => {
    renderForm()

    expect(screen.getAllByText('連結公司後才能填寫')).toHaveLength(3)
    for (const label of [/^部門/, /^地點/, /^工號/]) {
      const input = screen.getByLabelText(label)
      expect(input).toBeDisabled()
      expect(input).toHaveAccessibleDescription('連結公司後才能填寫')
    }
  })

  it('選了公司後欄位可填寫，說明消失', () => {
    renderForm()
    fireEvent.change(screen.getByLabelText(/^公司/), {
      target: { value: 'company-1' },
    })

    expect(screen.queryByText('連結公司後才能填寫')).toBeNull()
    for (const label of [/^部門/, /^地點/, /^工號/]) {
      const input = screen.getByLabelText(label)
      expect(input).toBeEnabled()
      expect(input).toHaveAccessibleDescription('')
    }
  })
})

describe('UserForm 帳號名稱規則說明（#284 第 6 項）', () => {
  it('欄位附上規則說明', () => {
    renderForm()

    expect(screen.getByLabelText(/^帳號名稱/)).toHaveAccessibleDescription(
      '3～32 字元，英文字母開頭，可用英數與 . _ -',
    )
    expect(
      screen.getByText('3～32 字元，英文字母開頭，可用英數與 . _ -'),
    ).toBeVisible()
  })
})

it('#1000 共用表單錯誤與摘要依欄位合法值同步清除', async () => {
  renderForm()
  fireEvent.submit(
    screen.getByRole('button', { name: '新增人員' }).closest('form')!,
  )
  const email = screen.getByLabelText(/^Email/)
  const username = screen.getByLabelText(/^帳號名稱/)
  await waitFor(() => expect(username).toHaveAttribute('aria-invalid', 'true'))
  email.focus()
  fireEvent.change(email, { target: { value: 'invalid' } })
  expect(email).toHaveFocus()
  expect(email).toHaveAttribute('aria-invalid', 'true')
  expect(screen.getByRole('alert')).toHaveTextContent('Email 尚未填寫')
  fireEvent.change(email, { target: { value: 'demo@example.test' } })
  expect(email).not.toHaveAttribute('aria-invalid', 'true')
  expect(email).toHaveFocus()
  expect(screen.getByRole('alert')).not.toHaveTextContent('Email 尚未填寫')
  expect(username).toHaveAttribute('aria-invalid', 'true')
  fireEvent.change(username, { target: { value: 'demo.user' } })
  expect(username).not.toHaveAttribute('aria-invalid', 'true')
  expect(screen.getByRole('alert')).not.toHaveTextContent('帳號名稱尚未填寫')
})
