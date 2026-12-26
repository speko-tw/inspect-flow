import { afterEach, describe, expect, it, vi } from 'vitest'
import { checklistsApi } from '../../../sheets'
import checklists from '../../../sheets/fixtures/checklists.list.response.json'
import templates from '../../../sheets/fixtures/templates.list.response.json'
import type { ChecklistPage, TemplateOptionPage } from '../../../sheets'
import { loadChecklists, loadTemplates } from './data'

afterEach(() => vi.restoreAllMocks())

describe('完整候選清單', () => {
  it('檢查表沿 cursor 讀完再交給畫面篩選', async () => {
    const page = checklists as ChecklistPage
    const spy = vi
      .spyOn(checklistsApi, 'list')
      .mockResolvedValueOnce({ ...page, next_cursor: 'next-page' })
      .mockResolvedValueOnce({ ...page, next_cursor: null })
    const rows = await loadChecklists('demo-project')
    expect(rows).toEqual([...page.items, ...page.items])
    expect(spy).toHaveBeenNthCalledWith(1, 'demo-project', {
      limit: 100,
      cursor: null,
    })
    expect(spy).toHaveBeenNthCalledWith(2, 'demo-project', {
      limit: 100,
      cursor: 'next-page',
    })
  })

  it('範本沿 cursor 讀完，不把第二頁當成不存在', async () => {
    const page = templates as TemplateOptionPage
    const spy = vi
      .spyOn(checklistsApi, 'templates')
      .mockResolvedValueOnce({ ...page, next_cursor: 'next-page' })
      .mockResolvedValueOnce({ ...page, next_cursor: null })
    expect(await loadTemplates('demo-project')).toEqual([
      ...page.items,
      ...page.items,
    ])
    expect(spy).toHaveBeenNthCalledWith(2, 'demo-project', {
      limit: 100,
      cursor: 'next-page',
      include: 'points',
    })
    expect(spy).toHaveBeenNthCalledWith(1, 'demo-project', {
      limit: 100,
      cursor: null,
      include: 'points',
    })
  })

  it('中途失敗必須拒絕，不能回傳不完整清單', async () => {
    vi.spyOn(checklistsApi, 'list')
      .mockResolvedValueOnce({
        ...(checklists as ChecklistPage),
        next_cursor: 'next-page',
      })
      .mockRejectedValueOnce(new Error('無法讀取下一頁'))
    await expect(loadChecklists('demo-project')).rejects.toThrow(
      '無法讀取下一頁',
    )
  })
})
