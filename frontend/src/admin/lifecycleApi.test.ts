import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  deleteCompany,
  deleteUser,
  getCompanyDeleteImpact,
  getUserDeleteImpact,
} from './lifecycleApi'

const personId = '8f14e45f-ea2d-4d67-9a6b-123456789abc'
const companyId = 'c9f0f895-fb98-4e1e-9b2a-abcdef123456'

afterEach(() => vi.unstubAllGlobals())

function stubJsonResponse(body: unknown, status = 200) {
  const fetchMock = vi.fn().mockResolvedValue(Response.json(body, { status }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('lifecycleApi', () => {
  it('讀取人員三欄影響摘要並丟棄額外專案資料', async () => {
    const fetchMock = stubJsonResponse({
      referenced_project_count: 2,
      incomplete_assignment_count: 1,
      sole_project_manager: false,
      visible_projects: [{ id: 'private-id', name: '私人專案名稱' }],
    })

    const result = await getUserDeleteImpact(personId)

    expect(fetchMock).toHaveBeenCalledWith(
      `/api/v1/users/${personId}/delete-impact`,
      expect.objectContaining({ credentials: 'same-origin' }),
    )
    expect(result).toEqual({
      referenced_project_count: 2,
      incomplete_assignment_count: 1,
      sole_project_manager: false,
    })
    expect(result).not.toHaveProperty('visible_projects')
    expect(JSON.stringify(result)).not.toContain('私人專案名稱')
  })

  it.each([
    [
      {
        referenced_project_count: -1,
        incomplete_assignment_count: 0,
        sole_project_manager: false,
      },
    ],
    [
      {
        referenced_project_count: 1.5,
        incomplete_assignment_count: 0,
        sole_project_manager: false,
      },
    ],
    [{ referenced_project_count: 0, incomplete_assignment_count: 0 }],
  ])('拒絕人員摘要中的錯誤欄位：%s', async (body) => {
    stubJsonResponse(body)
    await expect(getUserDeleteImpact(personId)).rejects.toThrow(
      '人員刪除影響摘要格式不正確。',
    )
  })

  it('以公司專屬五欄摘要拒絕舊四欄回應', async () => {
    const fetchMock = stubJsonResponse({
      employee_count: 4,
      project_company_count: 0,
      report_project_count: 3,
      unfinished_assignments: 1,
      sole_project_manager: false,
    })

    await expect(getCompanyDeleteImpact(companyId)).rejects.toThrow(
      '公司刪除影響摘要格式不正確。',
    )
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/v1/companies/${companyId}/delete-impact`,
      expect.objectContaining({ credentials: 'same-origin' }),
    )
  })

  it('讀取完整公司五欄摘要且不保留額外欄位', async () => {
    stubJsonResponse({
      employee_count: 4,
      project_company_count: 0,
      report_project_count: 3,
      unfinished_assignments: 1,
      sole_project_manager: true,
      reference_count: 7,
      private_projects: ['不回傳'],
    })

    const result = await getCompanyDeleteImpact(companyId)

    expect(result).toEqual({
      employee_count: 4,
      project_company_count: 0,
      report_project_count: 3,
      unfinished_assignments: 1,
      sole_project_manager: true,
      reference_count: 7,
    })
    expect(result).not.toHaveProperty('private_projects')
  })

  it('以精確本文刪除人員並傳送唯一確認欄位', async () => {
    const fetchMock = stubJsonResponse({
      id: personId,
      deleted: true,
      permanently_disabled: true,
      display_name: '已刪除人員',
      physically_deleted: false,
      private_value: 'must not escape',
    })

    const result = await deleteUser(personId, {
      confirmation_name: 'lin.mu',
    })

    expect(fetchMock).toHaveBeenCalledWith(
      `/api/v1/users/${personId}`,
      expect.objectContaining({
        method: 'DELETE',
        body: JSON.stringify({ confirmation_name: 'lin.mu' }),
      }),
    )
    expect(result).toEqual({
      id: personId,
      deleted: true,
      permanently_disabled: true,
      display_name: '已刪除人員',
      physically_deleted: false,
    })
    expect(result).not.toHaveProperty('private_value')
  })

  it('以精確本文退場公司並保留實際結果分支', async () => {
    const fetchMock = stubJsonResponse({
      id: companyId,
      deleted: true,
      permanently_retired: true,
      physically_deleted: true,
      private_value: 'must not escape',
    })

    const result = await deleteCompany(companyId, {
      confirmation_name: '北區工程公司',
    })

    expect(fetchMock).toHaveBeenCalledWith(
      `/api/v1/companies/${companyId}`,
      expect.objectContaining({
        method: 'DELETE',
        body: JSON.stringify({ confirmation_name: '北區工程公司' }),
      }),
    )
    expect(result).toEqual({
      id: companyId,
      deleted: true,
      permanently_retired: true,
      physically_deleted: true,
    })
  })

  it.each([
    ['person', () => deleteUser(personId, { confirmation_name: 'lin.mu' })],
    [
      'company',
      () =>
        deleteCompany(companyId, {
          confirmation_name: '北區工程公司',
        }),
    ],
  ])('不把 %s DELETE 的 204 空本文當成成功結果', async (_kind, action) => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(action()).rejects.toThrow(/結果格式不正確/)
  })

  it.each([401, 403, 409])('保留伺服器 HTTP %i 刪除錯誤', async (status) => {
    stubJsonResponse({ error: { code: 'lifecycle.denied' } }, status)

    await expect(
      deleteUser(personId, { confirmation_name: 'lin.mu' }),
    ).rejects.toMatchObject({ status })
  })
})
