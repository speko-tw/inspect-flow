import { afterEach, describe, expect, it } from 'vitest'

import {
  markSignedOut,
  rememberUser,
  resetSessionMemory,
} from '../../auth/sessionMemory'
import {
  clearTaskDraftHandoff,
  peekTaskDraftHandoff,
  setTaskDraftHandoff,
  takeTaskDraftHandoff,
} from './taskDraftHandoff'

afterEach(() => {
  clearTaskDraftHandoff()
  resetSessionMemory()
})

describe('任務草稿預選（#1267）', () => {
  it('同一位使用者可以取得預選，取出後即清掉', () => {
    rememberUser('user-1')
    setTaskDraftHandoff('project-1', ['item-1'])

    expect(peekTaskDraftHandoff('project-1')).toEqual(['item-1'])
    expect(takeTaskDraftHandoff('project-1')).toEqual(['item-1'])
    expect(peekTaskDraftHandoff('project-1')).toEqual([])
  })

  it('主動登出後預選與提示都消失', () => {
    rememberUser('user-1')
    setTaskDraftHandoff('project-1', ['item-1'])

    markSignedOut()
    rememberUser('user-2')

    expect(peekTaskDraftHandoff('project-1')).toEqual([])
    expect(takeTaskDraftHandoff('project-1')).toEqual([])
  })

  it('登入逾時後換人登入，不使用前一位的預選', () => {
    rememberUser('user-1')
    setTaskDraftHandoff('project-1', ['item-1'])

    // 逾時不會觸發登出，只會用另一個帳號重新驗證成功。
    rememberUser('user-2')

    expect(peekTaskDraftHandoff('project-1')).toEqual([])
  })

  it('逾時後同一人重新登入，預選仍在', () => {
    rememberUser('user-1')
    setTaskDraftHandoff('project-1', ['item-1'])

    rememberUser('user-1')

    expect(peekTaskDraftHandoff('project-1')).toEqual(['item-1'])
  })
})
