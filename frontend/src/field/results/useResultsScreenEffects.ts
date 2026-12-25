import { useCallback, useEffect } from 'react'

import { fetchFieldCompletionCheck, fetchFieldCorrections } from '../api'
import type { Coverage, PhotoManagementScope } from '../evidence/types'
import { revealElement } from '../../ui/reveal'
import { findErrorField, findFirstErrorField } from './errorFocus'
import type { PhotoNotice, Point } from './resultTypes'
import type { ResultsState } from './useResultsState'

/**
 * 切換畫面時的揭露與對焦、照片範圍回報、完成前預檢重讀、
 * 錯誤對焦、更正紀錄載入。effect 的宣告順序就是執行順序，
 * 不可與其他 hook 對調。回傳更正紀錄的載入函式。
 */
export function useResultsScreenEffects({
  taskId,
  s,
  current,
  coverage,
  photoNotice,
  onPhotoScopeChange,
}: {
  taskId: string
  s: ResultsState
  current: Point | undefined
  coverage: Coverage | null | undefined
  photoNotice: PhotoNotice | null | undefined
  onPhotoScopeChange?: (scope: PhotoManagementScope | null) => void
}) {
  const {
    screen,
    editing,
    overviewItemId,
    viewKey,
    previousViewKeyRef,
    savedCorrectionRevealRef,
    screenHeadingRef,
    photoContainerRef,
    setCheck,
    focusAfterOpenRef,
    selected,
    skipErrorFocusRef,
    fieldErrors,
    error,
    errorRequest,
    errorRef,
    replacementPhotoId,
    replacementReady,
    replacementEditorRef,
    canReadCorrections,
    setCorrections,
    setCorrectionsError,
  } = s

  useEffect(() => {
    if (
      (screen === 'answer' || screen === 'detail') &&
      current &&
      !(screen === 'detail' && editing)
    ) {
      onPhotoScopeChange?.({
        itemId: current.itemId,
        pointId: current.pointId,
      })
    } else if (screen === 'overview' && overviewItemId) {
      onPhotoScopeChange?.({ itemId: overviewItemId, pointId: null })
    } else {
      onPhotoScopeChange?.(null)
    }
    return () => onPhotoScopeChange?.(null)
  }, [current, editing, onPhotoScopeChange, overviewItemId, screen])

  useEffect(() => {
    if (previousViewKeyRef.current === viewKey) return
    previousViewKeyRef.current = viewKey
    // 成功提示已由 Notice 就地揭露，不再讓標題捲動把它移出視窗。
    if (savedCorrectionRevealRef.current) {
      savedCorrectionRevealRef.current = false
      return
    }
    const heading = screenHeadingRef.current
    revealElement(heading, 'start')
    heading?.focus({ preventScroll: true })
  }, [previousViewKeyRef, savedCorrectionRevealRef, screenHeadingRef, viewKey])

  useEffect(() => {
    const origin = photoNotice?.originTarget ?? photoNotice?.target
    if (!origin || (screen !== 'answer' && screen !== 'overview')) return
    const matchesAnswer =
      screen === 'answer' &&
      current?.itemId === origin.itemId &&
      origin.pointIds.includes(current.pointId)
    const matchesOverview =
      screen === 'overview' &&
      origin.overview &&
      overviewItemId === origin.itemId
    if (matchesAnswer || matchesOverview) {
      photoContainerRef.current?.scrollIntoView?.({ block: 'center' })
    }
  }, [current, overviewItemId, photoContainerRef, photoNotice, screen])

  useEffect(() => {
    if (screen !== 'check' || !coverage) return
    let active = true
    fetchFieldCompletionCheck(taskId)
      .then((latest) => {
        if (active) setCheck(latest)
      })
      .catch(() => {
        // 維持既有預檢內容；再次進入預檢會重新查詢。
      })
    return () => {
      active = false
    }
  }, [coverage, screen, setCheck, taskId])

  useEffect(() => {
    const path = focusAfterOpenRef.current
    if (screen !== 'answer' || !path) return
    const field = findErrorField(path)
    if (!field) return
    revealElement(field)
    field.focus({ preventScroll: true })
    focusAfterOpenRef.current = null
  }, [focusAfterOpenRef, screen, selected])

  useEffect(() => {
    if (skipErrorFocusRef.current) {
      skipErrorFocusRef.current = false
      return
    }
    const field = findFirstErrorField(Object.keys(fieldErrors))
    if (field) {
      revealElement(field)
      field.focus({ preventScroll: true })
    } else if (error) {
      revealElement(errorRef.current)
      errorRef.current?.focus({ preventScroll: true })
    }
  }, [error, errorRef, errorRequest, fieldErrors, skipErrorFocusRef])

  useEffect(() => {
    if (!replacementPhotoId) return
    const section = replacementEditorRef.current
    if (!section) return
    revealElement(section)
    section.focus({ preventScroll: true })
  }, [replacementEditorRef, replacementPhotoId, replacementReady])

  const loadCorrections = useCallback(async () => {
    if (!canReadCorrections) return
    try {
      const latest = await fetchFieldCorrections(taskId)
      setCorrections(latest)
      setCorrectionsError(false)
    } catch {
      setCorrections([])
      setCorrectionsError(true)
    }
  }, [canReadCorrections, setCorrections, setCorrectionsError, taskId])

  useEffect(() => {
    if (screen !== 'detail' || !canReadCorrections) return
    void Promise.resolve().then(loadCorrections)
  }, [screen, selected, canReadCorrections, loadCorrections])

  return loadCorrections
}
