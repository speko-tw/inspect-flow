import { expect, it } from 'vitest'
import { hasOneTimeState, pickOrigin } from './routeOrigin'

it('只挑出返回來源欄位，其餘一次性欄位丟掉', () => {
  expect(
    pickOrigin({
      returnTo: '/overview',
      consoleSearch: '?q=a',
      projectListReturnTo: '/projects/manage',
      returnQuery: 'x',
      zoneNotice: 1,
      highlightedItemIds: ['a'],
    }),
  ).toEqual({
    returnTo: '/overview',
    consoleSearch: '?q=a',
    projectListReturnTo: '/projects/manage',
    returnQuery: 'x',
  })
  expect(pickOrigin(null)).toEqual({})
  expect(pickOrigin('x')).toEqual({})
})

it('只有來源欄位時不算還有一次性狀態，避免清除迴圈', () => {
  expect(hasOneTimeState(null)).toBe(false)
  expect(hasOneTimeState({ returnTo: '/overview' })).toBe(false)
  expect(hasOneTimeState({ returnTo: '/overview', zoneNotice: 1 })).toBe(true)
})
