import { useCallback, useRef, useState } from 'react'

import {
  generateReport,
  type GeneratedReport,
  type ReportPreviewItem,
} from './api'
import {
  buildSelections,
  describeGenerationError,
  MAX_SELECTIONS,
  photoLabels,
  type GenerationFailure,
} from './generation'

/** 這次操作（不是資料庫裡的紀錄）產生過的預覽。 */
export interface GeneratedPreview extends GeneratedReport {
  itemCount: number
}

export type GenerationRun =
  | { phase: 'idle' }
  | { phase: 'generating'; startedAt: number }
  | ({ phase: 'failed' } & GenerationFailure)

export interface ReportGeneration {
  run: GenerationRun
  /** 本次操作最近一次成功的預覽；沒有成功過為 null。 */
  latest: GeneratedPreview | null
  /** 產製所選項目；排除集合用於保留照片但不收錄其註記。 */
  generate: (
    items: ReportPreviewItem[],
    excludedCaptionIds?: ReadonlySet<string>,
  ) => Promise<void>
}

/**
 * 產生報告的操作狀態。目前沒有讀取既有報告的 API，所以只記得
 * 這個頁面這次操作的結果，重新整理後不會保留。
 */
export function useReportGeneration(projectId: string): ReportGeneration {
  const [run, setRun] = useState<GenerationRun>({ phase: 'idle' })
  const [latest, setLatest] = useState<GeneratedPreview | null>(null)
  // 同步擋重複送出；光靠 disabled 擋不住同一個事件迴圈內的第二次呼叫。
  const inFlight = useRef(false)

  const generate = useCallback(
    async (
      items: ReportPreviewItem[],
      excludedCaptionIds: ReadonlySet<string> = new Set(),
    ) => {
      if (inFlight.current || items.length === 0) return
      const selections = buildSelections(items, excludedCaptionIds)
      if (selections.length > MAX_SELECTIONS) {
        setRun({
          phase: 'failed',
          message:
            '一次勾選的內容太多，請分成幾份報告，或縮小篩選範圍後再產生。',
          photos: [],
        })
        return
      }
      inFlight.current = true
      setRun({ phase: 'generating', startedAt: Date.now() })
      try {
        const result = await generateReport(projectId, selections)
        setLatest({ ...result, itemCount: items.length })
        setRun({ phase: 'idle' })
      } catch (caught: unknown) {
        setRun({
          phase: 'failed',
          ...describeGenerationError(caught, photoLabels(items)),
        })
      } finally {
        inFlight.current = false
      }
    },
    [projectId],
  )

  return { run, latest, generate }
}
