import type { RefObject } from 'react'

import { Button } from '../../components/Button'
import { Notice } from '../../ui/Notice'
import type { FieldTaskDetail } from '../api'
import type { CaptureTarget } from '../evidence/CoverageList'
import type { CaptureSource, Coverage } from '../evidence/types'
import type { PhotoNotice, ResultScreen } from './resultTypes'

/** 單一查核項目的總覽照片（選拍）：只負責拍照入口與上傳提示。 */
export function PhotoOverview({
  task,
  overviewItemId,
  coverage,
  completed,
  projectReadonly,
  photoNotice,
  photoNoticeText,
  photoHostRef,
  screenHeadingRef,
  setScreen,
  onCapture,
}: {
  task: FieldTaskDetail
  overviewItemId: string
  coverage: Coverage | null | undefined
  completed: boolean
  projectReadonly: boolean
  photoNotice: PhotoNotice | null | undefined
  photoNoticeText: string
  photoHostRef: (host: HTMLElement | null) => void
  screenHeadingRef: RefObject<HTMLHeadingElement | null>
  setScreen: (screen: ResultScreen) => void
  onCapture?: (target: CaptureTarget, source: CaptureSource) => void
}) {
  return (
    <>
      <Button onClick={() => setScreen('list')} type="button" variant="text">
        返回查核結果
      </Button>
      <section
        aria-label="總覽照片"
        className="field-result-photos"
        ref={photoHostRef}
        tabIndex={-1}
      >
        <h2 ref={screenHeadingRef} tabIndex={-1}>
          {coverage?.items.find((item) => item.item_id === overviewItemId)
            ?.title ?? '查核項目'}
          總覽照片
        </h2>
        {photoNotice?.originTarget?.overview && (
          <Notice preserveInputFocus>
            <p>{photoNoticeText}</p>
          </Notice>
        )}
        {!projectReadonly && !completed && task.status === 'IN_PROGRESS' && (
          <div className="evidence-actions evidence-capture-pair">
            <Button
              disabled={!onCapture}
              onClick={() =>
                onCapture?.(
                  {
                    itemId: overviewItemId,
                    pointIds: [],
                    overview: true,
                  },
                  'camera',
                )
              }
              type="button"
            >
              拍照
            </Button>
            <Button
              disabled={!onCapture}
              onClick={() =>
                onCapture?.(
                  {
                    itemId: overviewItemId,
                    pointIds: [],
                    overview: true,
                  },
                  'library',
                )
              }
              type="button"
            >
              從相簿選擇
            </Button>
          </div>
        )}
      </section>
    </>
  )
}
