import { useCallback, useEffect, useState } from 'react'

import { request } from '../../http'
import { templateError } from './ReportTemplateApi'

/** 專案可選用的樣板；`is_default` 是沒有另選時會用的那一份。 */
export type TemplateCandidate = {
  id: string
  name: string
  description: string
  is_builtin?: boolean
  is_default?: boolean
  active_version_id: string
  version: number
}

/** 挑選頁共用的樣板選擇；送出的一律是畫面上顯示的那個版本。 */
export interface TemplateChoice {
  items: TemplateCandidate[]
  /** 目前會採用的樣板；還沒有任何樣板或載入失敗時沒有值。 */
  selected?: TemplateCandidate
  /** 使用者改選了預設以外的樣板，離開前要提醒。 */
  changed: boolean
  error: string
  select: (templateId: string) => void
  reload: () => void
}

/**
 * RPT-R02：讀取專案可選用的樣板並記住選擇。
 * 記的是樣板而不是版本：重新載入後若剛換版，畫面會顯示新版本，
 * 使用者確認過才會再送出。
 */
export function useReportTemplateChoice(
  projectId: string,
  enabled: boolean,
): TemplateChoice {
  const [items, setItems] = useState<TemplateCandidate[]>([])
  const [templateId, setTemplateId] = useState('')
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    request<{ items: TemplateCandidate[] }>(
      `/projects/${projectId}/report-templates`,
      { signal: controller.signal },
    )
      .then(({ items }) => {
        if (controller.signal.aborted) return
        if (!Array.isArray(items)) throw new Error('INVALID_RESPONSE')
        setItems(items)
        setError('')
      })
      .catch((caught) => {
        if (!controller.signal.aborted) setError(templateError(caught))
      })
    return () => controller.abort()
  }, [enabled, projectId, version])
  const reload = useCallback(() => setVersion((value) => value + 1), [])
  const fallback = items.find((row) => row.is_default)
  const chosen = items.find((row) => row.id === templateId)
  return {
    items,
    selected: chosen ?? fallback,
    changed: chosen !== undefined && chosen !== fallback,
    error,
    select: setTemplateId,
    reload,
  }
}
