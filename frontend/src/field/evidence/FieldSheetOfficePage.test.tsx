import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { fieldApi } from '../../sheets'
import { fetchFieldWorkflowPermissions } from '../api'
import { detail } from '../FieldPage.testSupport'
import FieldSheetOfficePage from './FieldSheetOfficePage'

vi.mock('../api', () => ({ fetchFieldWorkflowPermissions: vi.fn() }))
vi.mock('./SheetOfficePhotos', () => ({
  SheetOfficePhotos: ({ codes }: { codes: string[] }) => (
    <p>內業入口：{codes.join('、')}</p>
  ),
}))
afterEach(() => vi.restoreAllMocks())
function open() {
  render(
    <MemoryRouter initialEntries={['/sheets/demo/photos?office=1']}>
      <Routes>
        <Route path="/sheets/:id/photos" element={<FieldSheetOfficePage />} />
      </Routes>
    </MemoryRouter>,
  )
}
it('載入正確的單與權限才掛載內業照片入口', async () => {
  vi.spyOn(fieldApi, 'get').mockResolvedValue(detail())
  vi.mocked(fetchFieldWorkflowPermissions).mockResolvedValue({
    viewer_permission_codes: ['evidence.manage'],
  })
  open()
  expect(await screen.findByText('內業入口：evidence.manage')).toBeVisible()
  expect(fieldApi.get).toHaveBeenCalledWith('demo')
  expect(fetchFieldWorkflowPermissions).toHaveBeenCalledWith(
    detail().project_id,
  )
  expect(screen.getByRole('link', { name: '返回現場照片' })).toHaveAttribute(
    'href',
    '/sheets/demo/photos',
  )
})
it('讀取失敗保留返回與重試，不掛載內業編修器', async () => {
  vi.spyOn(fieldApi, 'get')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(detail())
  vi.mocked(fetchFieldWorkflowPermissions).mockResolvedValue({})
  open()
  expect(
    await screen.findByText('無法讀取內業照片，請重新載入。'),
  ).toBeVisible()
  expect(screen.queryByText(/^內業入口/)).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
  expect(await screen.findByText('內業入口：')).toBeVisible()
})
