import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { markSignedOut } from '../auth/sessionMemory'
import {
  deficienciesApi,
  disableSheetsMock,
  fieldApi,
  SheetsApiError,
} from '../sheets'
import { setupDeficiencies } from '../deficiencies/testSupport'
import * as workflow from './api'
import * as evidence from './evidence/evidenceApi'
import { mountField } from './FieldPage.testSupport'
import TaskDetail from './TaskDetail'

vi.mock('./uploadQueue/UploadQueueProvider', async (original) => ({
  ...(await original<typeof import('./uploadQueue/UploadQueueProvider')>()),
  useUploadCounts: () => ({ pending: 0, uploading: 0, failed: 0 }),
}))
afterEach(() => {
  markSignedOut()
  disableSheetsMock()
  vi.restoreAllMocks()
})

it.each(['reload', 'new-place'])(
  '#1305：處置回讀失敗後 %s，保留最新登記結果且不重送',
  async (recovery) => {
    const { sheet } = await setupDeficiencies('engineer')
    vi.spyOn(workflow, 'fetchFieldWorkflowPermissions').mockResolvedValue({
      viewer_permission_codes: [],
    })
    vi.spyOn(evidence, 'fetchFieldPhotos').mockResolvedValue([])
    const get = vi.spyOn(fieldApi, 'get')
    const write = vi.spyOn(deficienciesApi, 'registerFollowUp')
    mountField(
      <TaskDetail taskId={sheet.id} />,
      `/sheets/${sheet.id}?tab=deficiencies`,
      { id: 'demo' },
    )
    fireEvent.click(
      (await screen.findAllByRole('button', { name: '再登記一次' }))[0],
    )
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('radio', { name: '改善中' }))
    fireEvent.change(within(dialog).getByRole('textbox', { name: /說明/ }), {
      target: { value: 'DEMO 處置完成登記' },
    })
    get.mockRejectedValueOnce(new SheetsApiError(500))
    fireEvent.click(within(dialog).getByRole('button', { name: '確認登記' }))
    const warning = '處理已登記，但最新狀態尚未讀到，請重新載入。'
    expect(await screen.findByText(warning)).toBeVisible()
    expect(write).toHaveBeenCalledTimes(1)
    if (recovery === 'new-place') {
      const create = vi.spyOn(deficienciesApi, 'create')
      fireEvent.click(screen.getByRole('button', { name: '新增另一處缺失' }))
      const add = screen.getByRole('dialog')
      fireEvent.change(
        within(add).getByRole('textbox', { name: /不符合說明/ }),
        {
          target: { value: 'DEMO 新缺失' },
        },
      )
      fireEvent.click(within(add).getByRole('radio', { name: '嚴重' }))
      fireEvent.click(within(add).getByRole('button', { name: '確認新增' }))
      await waitFor(() => expect(get).toHaveBeenCalledTimes(3))
      await waitFor(() =>
        expect(
          screen.queryByText('最新查驗單狀態尚未讀到，已保留目前內容。'),
        ).toBeNull(),
      )
      expect(screen.queryByText(warning)).toBeNull()
      expect(screen.getByText(/已新增另一處缺失/)).toBeVisible()
      expect(create).toHaveBeenCalledTimes(1)
      expect(write).toHaveBeenCalledTimes(1)
      return
    }
    fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
    await waitFor(() =>
      expect(
        screen.queryByText('最新查驗單狀態尚未讀到，已保留目前內容。'),
      ).toBeNull(),
    )
    expect(await screen.findByText('已登記：改善中')).toBeVisible()
    expect(screen.queryByText(warning)).toBeNull()
    expect(screen.getByText('DEMO 處置完成登記')).toBeVisible()
    expect(write).toHaveBeenCalledTimes(1)
    expect(get).toHaveBeenCalledTimes(3)
  },
)
