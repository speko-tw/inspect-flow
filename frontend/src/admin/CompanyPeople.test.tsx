import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'

import { CompanyPeople } from './CompanyPeople'
import { stubRoutes } from './companyTestFixtures'

afterEach(() => vi.unstubAllGlobals())

it('讀取公司旗下人員端點並呈現姓名、帳號與狀態', async () => {
  const fetcher = stubRoutes({
    'GET /companies/demo/users': Response.json({
      items: [
        {
          id: 'u1',
          username: 'first',
          name_zh: '第一位',
          is_active: true,
          deleted_at: null,
        },
        {
          id: 'u2',
          username: 'second',
          name_zh: '第二位',
          is_active: false,
          deleted_at: null,
        },
      ],
    }),
  })
  render(
    <MemoryRouter>
      <CompanyPeople companyId="demo" />
    </MemoryRouter>,
  )
  expect(await screen.findByRole('link', { name: '第一位' })).toHaveAttribute(
    'href',
    '/users/u1',
  )
  const table = screen.getByRole('table')
  expect(table).toHaveAccessibleName('旗下人員')
  expect(screen.getByRole('columnheader', { name: '姓名' })).toBeVisible()
  expect(screen.getByRole('columnheader', { name: '帳號名稱' })).toBeVisible()
  expect(screen.getByRole('columnheader', { name: '狀態' })).toBeVisible()
  expect(screen.getByRole('cell', { name: 'first' })).toBeVisible()
  expect(screen.getByText('啟用')).toBeVisible()
  expect(await screen.findByRole('link', { name: '第二位' })).toHaveAttribute(
    'href',
    '/users/u2',
  )
  expect(screen.getByText('停用')).toBeVisible()
  expect(fetcher.mock.calls[0]?.[0]).toContain('/companies/demo/users')
  expect(fetcher).toHaveBeenCalledTimes(1)
})
