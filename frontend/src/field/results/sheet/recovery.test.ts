import { beforeEach, expect, it } from 'vitest'
import { answerFrom } from './answer'
import { point } from './testFixtures'
import {
  recoverDraftBaseRevisions,
  recoverEdits,
  rememberDraftBaseRevisions,
  rememberEdits,
} from './recovery'

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
})
it('同一分頁的不同帳號與查驗單不共用未存輸入', () => {
  const value = { ...answerFrom(point), comment: 'DEMO 未存輸入' }
  const edits = {
    'point-1': {
      value,
      baseline: answerFrom(point),
      generation: 1,
      resultRevision: null,
      draftVersion: null,
    },
  }
  expect(rememberEdits('sheet-1', 'person-1', edits)).toBe(true)
  expect(recoverEdits('sheet-1', 'person-1')).toEqual(edits)
  expect(recoverEdits('sheet-1', 'person-2')).toEqual({})
  expect(recoverEdits('sheet-2', 'person-1')).toEqual({})
  expect(rememberEdits('sheet-1', 'person-1', {})).toBe(true)
  expect(recoverEdits('sheet-1', 'person-1')).toEqual({})
})
it('損毀的分頁備份不會使填寫頁無法開啟', () => {
  sessionStorage.setItem('inspectflow.field.unsaved:person-1:sheet-1', '{')
  expect(recoverEdits('sheet-1', 'person-1')).toEqual({})
  sessionStorage.setItem(
    'inspectflow.field.unsaved:person-1:sheet-1',
    JSON.stringify({ 'point-1': { value: {}, generation: 'bad' } }),
  )
  expect(recoverEdits('sheet-1', 'person-1')).toEqual({})
})
it('草稿升格基準在頁面重建後仍保留，清空後不再殘留', () => {
  const bases = { 'point-1': 4, 'point-2': null }
  expect(rememberDraftBaseRevisions('sheet-1', 'person-1', bases)).toBe(true)
  expect(recoverDraftBaseRevisions('sheet-1', 'person-1')).toEqual(bases)
  expect(rememberDraftBaseRevisions('sheet-1', 'person-1', {})).toBe(true)
  expect(recoverDraftBaseRevisions('sheet-1', 'person-1')).toEqual({})
})
