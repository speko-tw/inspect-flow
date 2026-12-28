import { expect, it } from 'vitest'
import { createMockSheets } from '../../../sheets/mock'
import { checklistsApi, setSheetsTransport } from '../../../sheets'
import { emptyForm, selectChecklist, selectType } from './openForm'

it('#1305：切類型保留已選檢查表與系統，不以預設覆蓋', async () => {
  const mock = createMockSheets()
  const restore = setSheetsTransport(mock.transport)
  try {
    const list = await checklistsApi.list(mock.controls.world().project.id)
    const form = {
      ...emptyForm(),
      checklist_id: list.items[0].id,
      system: { name: 'DEMO 手選系統', code: 'DEMO' },
    }
    expect(selectType(form, 'TEST', list.items)).toMatchObject({
      inspection_type: 'TEST',
      checklist_id: form.checklist_id,
      system: form.system,
    })
  } finally {
    restore()
  }
})

it('#1305：改選或清空檢查表都不清除已選系統', async () => {
  const mock = createMockSheets()
  const restore = setSheetsTransport(mock.transport)
  try {
    const list = await checklistsApi.list(mock.controls.world().project.id)
    const form = {
      ...emptyForm(),
      system: { name: 'DEMO 手選系統', code: 'DEMO' },
    }
    const checklist = {
      ...list.items[0],
      default_system: { name: 'DEMO 自動系統', code: null },
    }
    expect(selectChecklist(form, checklist).system).toEqual(form.system)
    expect(selectChecklist(form).system).toEqual(form.system)
  } finally {
    restore()
  }
})
