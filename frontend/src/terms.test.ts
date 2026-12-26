import { describe, expect, it } from 'vitest'

import {
  highestRoleLabel,
  NAV_LABELS,
  PAGE_TITLES,
  PROJECT_TAB_LABELS,
  ROLE_LABELS,
  TERMS,
} from './terms'

describe('SHT-R91 名詞常數表', () => {
  it('畫面用語不含舊稱', () => {
    const all = [
      ...Object.values(TERMS),
      ...Object.values(NAV_LABELS),
      ...Object.values(PAGE_TITLES),
      ...Object.values(PROJECT_TAB_LABELS),
      ...Object.values(ROLE_LABELS),
    ].join('｜')
    for (const legacy of [
      '任務',
      '查核項目',
      '查核項次',
      '分區',
      '取消任務',
    ]) {
      expect(all).not.toContain(legacy)
    }
  })

  it('SHT-R89：專案頁籤依序為概況、查驗單、檢查表、報告、成員', () => {
    expect(Object.values(PROJECT_TAB_LABELS)).toEqual([
      '概況',
      '查驗單',
      '檢查表',
      '報告',
      '成員',
    ])
  })

  it('全站導覽用語', () => {
    expect(NAV_LABELS.tasks).toBe('我的查驗單')
    expect(NAV_LABELS.templates).toBe('檢查表範本')
  })

  it('SHT-R90：角色顯示名稱與最高角色', () => {
    expect(ROLE_LABELS.manager).toBe('專案經理（工地經理）')
    expect(highestRoleLabel(['viewer', 'engineer'])).toBe('專案工程師')
    expect(highestRoleLabel(['inspector'])).toBe('專案查核人員')
    expect(highestRoleLabel(['viewer', 'manager'])).toBe(
      '專案經理（工地經理）',
    )
    expect(highestRoleLabel([])).toBeNull()
    expect(highestRoleLabel(undefined)).toBeNull()
  })
})
