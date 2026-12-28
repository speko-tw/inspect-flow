import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createMockSheets } from '../../../sheets/mock'
import { checklistsApi, setSheetsTransport } from '../../../sheets'
import { emptyForm } from './openForm'
import { SystemField } from './OpenSharedFields'

it.each(['default', 'last', 'none'] as const)(
  'F16 系統提示對應檢查表的 %s 資料，不宣稱不存在的預設',
  async (kind) => {
    const mock = createMockSheets()
    const restore = setSheetsTransport(mock.transport)
    try {
      const list = await checklistsApi.list(mock.controls.world().project.id)
      const item = {
        ...list.items[0],
        default_system:
          kind === 'default' ? { name: 'DEMO 預設', code: null } : null,
        last_system:
          kind === 'last' ? { name: 'DEMO 上次', code: null } : null,
      }
      render(
        <SystemField
          form={{ ...emptyForm(), checklist_id: item.id }}
          checklists={[item]}
          systems={[]}
          enterOther={false}
          onEnterOther={vi.fn()}
          change={vi.fn()}
        />,
      )
      if (kind === 'default')
        expect(screen.getByText(/這份表有預設系統/)).toBeVisible()
      else if (kind === 'last')
        expect(screen.getByText(/沒有預設系統.*沿用上次/)).toBeVisible()
      else
        expect(
          screen.getByText('沒有預設系統，請自行選擇或輸入。'),
        ).toBeVisible()
    } finally {
      restore()
    }
  },
)
