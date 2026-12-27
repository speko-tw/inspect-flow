import type { RefObject } from 'react'

import { BottomBar } from '../../components/BottomBar'
import { Button } from '../../components/Button'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { Notice } from '../../ui/Notice'
import type {
  FieldCompletionCheck,
  FieldInspectorCandidate,
  FieldResultTable,
} from '../api'
import type { CaptureTarget } from '../evidence/CoverageList'
import type { CaptureSource, Coverage } from '../evidence/types'
import { CompletionProblems } from './CompletionProblems'
import { CompletionReadyList } from './CompletionReadyList'
import { ProxyInspector } from './ProxyInspector'
import type { fieldAttributesFor } from './fieldErrorText'
import { resultCopy } from './resultCopy'
import type { CheckProblem, Point, ResultScreen } from './resultTypes'

/**
 * 完成前檢查：預檢結果（都齊了或缺項清單）、代登、二次確認，
 * 以及底部的返回與「檢查並完成」。
 */
export function CompletionCheck({
  check,
  table,
  points,
  coverage,
  shownProblems,
  saving,
  confirming,
  setConfirming,
  proxy,
  setProxy,
  inspectorChoice,
  setInspectorChoice,
  actualInspector,
  setActualInspector,
  candidates,
  candidatesFailed,
  photoFlowActive,
  screenHeadingRef,
  onCapture,
  beginAnswer,
  openCompletionCheck,
  loadCandidates,
  requestFinish,
  finish,
  fieldAttributes,
  fieldError,
  setFieldErrors,
  setError,
  setScreen,
}: {
  check: FieldCompletionCheck | null
  table: FieldResultTable | null
  points: Point[]
  coverage: Coverage | null | undefined
  shownProblems: CheckProblem[]
  saving: boolean
  confirming: boolean
  setConfirming: (value: boolean) => void
  proxy: boolean
  setProxy: (value: boolean) => void
  inspectorChoice: string
  setInspectorChoice: (value: string) => void
  actualInspector: string
  setActualInspector: (value: string) => void
  candidates: FieldInspectorCandidate[]
  candidatesFailed: boolean
  photoFlowActive: boolean
  screenHeadingRef: RefObject<HTMLHeadingElement | null>
  onCapture?: (target: CaptureTarget, source: CaptureSource) => void
  beginAnswer: (index: number, focusPath?: string, fromCheck?: boolean) => void
  openCompletionCheck: () => Promise<void>
  loadCandidates: () => Promise<void>
  requestFinish: () => Promise<void>
  finish: () => Promise<void>
  fieldAttributes: (path: string) => ReturnType<typeof fieldAttributesFor>
  fieldError: (key: string) => string
  setFieldErrors: (errors: Record<string, string>) => void
  setError: (message: string) => void
  setScreen: (screen: ResultScreen) => void
}) {
  return (
    <>
      <h2 ref={screenHeadingRef} tabIndex={-1}>
        完成前檢查
      </h2>
      {!check ? (
        <Button variant="secondary" onClick={() => void openCompletionCheck()}>
          重新載入完成前檢查
        </Button>
      ) : check.ready ? (
        <>
          <Notice>
            都齊了，按下方「檢查並完成」，再確認完成查驗。
            <br />
            {check.summary.answered_count} 項已填，其中不符合{' '}
            {check.summary.fail_count} 項，不適用 {check.summary.na_count} 項。
          </Notice>
          <CompletionReadyList points={points} coverage={coverage} />
        </>
      ) : (
        <CompletionProblems
          shownProblems={shownProblems}
          table={table}
          points={points}
          onCapture={onCapture}
          beginAnswer={beginAnswer}
        />
      )}
      <ProxyInspector
        check={check}
        proxy={proxy}
        setProxy={setProxy}
        inspectorChoice={inspectorChoice}
        setInspectorChoice={setInspectorChoice}
        actualInspector={actualInspector}
        setActualInspector={setActualInspector}
        candidates={candidates}
        candidatesFailed={candidatesFailed}
        setFieldErrors={setFieldErrors}
        setError={setError}
        loadCandidates={loadCandidates}
        fieldAttributes={fieldAttributes}
        fieldError={fieldError}
      />
      {confirming && (
        <ConfirmBox
          title="確認完成這張查驗單？"
          confirmLabel="確認完成查驗"
          cancelLabel="取消"
          onCancel={() => setConfirming(false)}
          onConfirm={finish}
          busy={saving}
        >
          <p>{resultCopy.confirmation}</p>
          {check?.summary.fail_count ? (
            <p>
              這張查驗單有 {check.summary.fail_count}{' '}
              項不符合，完成後會標示「有缺失」。
            </p>
          ) : null}
        </ConfirmBox>
      )}
      {/* UDS-R27：停用原因放在底部列上方，以 aria-describedby 關聯。 */}
      {confirming ? (
        <p className="field-result-reason" id="field-finish-reason">
          請先回答上方的確認
        </p>
      ) : (
        check &&
        !check.ready && (
          <p className="field-result-reason" id="field-finish-reason">
            還有項目沒完成，請先處理上方的缺項。
          </p>
        )
      )}
      <BottomBar
        aria-label="完成操作"
        className="field-result-actions"
        hidden={photoFlowActive}
        desktopSticky
      >
        <Button
          variant="secondary"
          disabled={confirming}
          onClick={() => setScreen('list')}
        >
          返回檢查項目清單
        </Button>
        <Button
          variant="primary"
          aria-describedby={
            confirming || (check && !check.ready)
              ? 'field-finish-reason'
              : undefined
          }
          disabled={!check?.ready || saving || confirming}
          onClick={() => void requestFinish()}
        >
          檢查並完成
        </Button>
      </BottomBar>
    </>
  )
}
