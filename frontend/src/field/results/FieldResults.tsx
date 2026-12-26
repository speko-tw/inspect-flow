import { Button } from '../../components/Button'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { Notice } from '../../ui/Notice'
import { fetchFieldResults } from '../api'
import { AnswerScreen } from './AnswerScreen'
import { CompletionCheck } from './CompletionCheck'
import { ConflictNotice } from './ConflictNotice'
import { PhotoOverview } from './PhotoOverview'
import { ResultDetail } from './ResultDetail'
import { ResultLeaveGuard } from './ResultLeaveGuard'
import { ResultList } from './ResultList'
import { ResultNotices } from './ResultNotices'
import { createAnswerActions } from './answerActions'
import { createCompletionActions } from './completionActions'
import { createCorrectionActions } from './correctionActions'
import { createFailureActions } from './failureActions'
import { fieldAttributesFor, fieldErrorText } from './fieldErrorText'
import { resultCopy } from './resultCopy'
import { sameDraft } from './resultDraft'
import { hasResult, type FieldResultsProps } from './resultTypes'
import { useResultsDerived } from './useResultsDerived'
import { useResultsLifecycle } from './useResultsLifecycle'
import { useResultsScreenEffects } from './useResultsScreenEffects'
import { useResultsState } from './useResultsState'

/**
 * CMV-R18：提供逐項作答、完成前檢查與完成後唯讀／更正
 * 入口。
 *
 * 狀態集中在 `useResultsState`；這裡只把狀態、衍生值與各流程的
 * 動作接起來，再交給各畫面元件呈現。hook 的呼叫順序即 effect 的
 * 執行順序，調整前先確認不會改變。
 */
export default function FieldResults({
  task,
  tableSource = fetchFieldResults,
  onCompleted,
  onUnsavedChange,
  coverage,
  photos = [],
  taskId,
  photoFlowActive = false,
  onCapture,
  onScreenChange,
  onPhotoScopeChange,
  onPhotoHostChange,
  onPhotoCorrected,
  photoNotice,
}: FieldResultsProps) {
  const s = useResultsState(task, onPhotoHostChange)
  const dirty = useResultsLifecycle(task, s, {
    onScreenChange,
    onUnsavedChange,
    tableSource,
  })
  const d = useResultsDerived({ task, s, photos, coverage, photoNotice })
  const loadCorrections = useResultsScreenEffects({
    taskId: task.id,
    s,
    current: d.current,
    coverage,
    photoNotice,
    onPhotoScopeChange,
  })
  const {
    table,
    setTable,
    loading,
    setLoading,
    loadError,
    setLoadError,
    screen,
    setScreen,
    overviewItemId,
    setOverviewItemId,
    selected,
    answerFromCheck,
    draft,
    savedDraft,
    check,
    proxy,
    setProxy,
    inspectorChoice,
    setInspectorChoice,
    actualInspector,
    setActualInspector,
    candidates,
    candidatesFailed,
    canReadCorrections,
    canGenerateReport,
    confirming,
    setConfirming,
    sort,
    setSort,
    overviewOpen,
    setOverviewOpen,
    discardAction,
    setDiscardAction,
    notice,
    completionSource,
    error,
    setError,
    fieldErrors,
    setFieldErrors,
    conflictResult,
    saving,
    editing,
    corrections,
    correctionsError,
    correctionReason,
    captionDrafts,
    photoCorrectionDirty,
    replacementPhoto,
    setReplacementPhoto,
    replacementDraft,
    setReplacementDraft,
    setPendingReplacement,
    errorRef,
    screenHeadingRef,
    replacementEditorRef,
    photoHostRef,
    rootRef,
  } = s
  const {
    points,
    current,
    completed,
    projectReadonly,
    canCorrectResults,
    correctionPhotos,
    correctionReasonRequired,
    correctionChanged,
    correctionTextPath,
    currentCoverage,
    currentPhotoCount,
    currentPhotoMinimum,
    photoOrigin,
    photoNoticeText,
    shownProblems,
    answered,
    missingAnswers,
    missingPhotos,
    orderedPoints,
  } = d

  async function refresh() {
    setLoading(true)
    try {
      const result = await tableSource(task.id)
      setTable(result)
      setLoadError('')
    } catch {
      setLoadError(
        table
          ? '無法更新結果清單，請重新載入；已儲存的答案不受影響。'
          : resultCopy.loadError,
      )
    } finally {
      setLoading(false)
    }
  }

  const failure = createFailureActions(s, d, { taskId: task.id, tableSource })
  const completion = createCompletionActions(s, {
    taskId: task.id,
    onCompleted,
    showFieldErrors: failure.showFieldErrors,
  })
  const answer = createAnswerActions(s, d, {
    taskId: task.id,
    refresh,
    openCompletionCheck: completion.openCompletionCheck,
    showFieldErrors: failure.showFieldErrors,
    showLatestConflict: failure.showLatestConflict,
  })
  const correction = createCorrectionActions(s, d, {
    taskId: task.id,
    dirty,
    loadCorrections,
    onPhotoCorrected,
    showFieldErrors: failure.showFieldErrors,
    showLatestConflict: failure.showLatestConflict,
  })
  const { cancelCorrection, leaveDetail } = correction

  // 重讀失敗仍保留畫面，避免已儲存答案後的預檢被整頁錯誤蓋住。
  if (loading && !table) return <p role="status">正在載入查核結果…</p>
  if (loadError && !table)
    return (
      <div className="field-result-area">
        <Notice variant="error">{loadError}</Notice>
        <Button variant="secondary" onClick={() => void refresh()}>
          重新載入
        </Button>
      </div>
    )
  if (completed && !points.some((point) => point.result)) {
    return <p>{resultCopy.oldTask}</p>
  }
  if (!table || !points.length) return <p>目前沒有檢查項目。</p>

  const fieldError = (key: string) => fieldErrorText(fieldErrors, key)
  const fieldAttributes = (path: string) =>
    fieldAttributesFor(fieldErrors, path)

  // 有尚未儲存的更正時，離開或取消都要先經過頁內確認。
  const correctionDirty =
    editing &&
    (!sameDraft(draft, savedDraft) ||
      correctionReason !== '' ||
      photoCorrectionDirty ||
      Boolean(replacementPhoto))
  // 照片替換編修中，更正底列與停用原因一起收起。
  const correctionBarHidden =
    photoFlowActive || (Boolean(replacementPhoto) && !replacementDraft)
  const discardBox = discardAction && (
    <ConfirmBox
      title="捨棄這些更正？"
      variant="danger"
      cancelLabel="繼續編輯"
      confirmLabel="捨棄變更"
      onCancel={() => setDiscardAction(null)}
      onConfirm={() =>
        discardAction === 'cancel' ? cancelCorrection(true) : leaveDetail()
      }
    >
      <p>尚未儲存的更正會消失；已儲存的照片更正不受影響。</p>
    </ConfirmBox>
  )

  return (
    <section className="field-result-area" ref={rootRef}>
      {!onUnsavedChange && <ResultLeaveGuard active={dirty} />}
      <ResultNotices
        loadError={loadError}
        loading={loading}
        refresh={refresh}
        notice={notice}
        completionSource={completionSource}
        error={error}
        fieldErrors={fieldErrors}
        errorRef={errorRef}
      />
      {conflictResult &&
        current &&
        (screen === 'answer' || screen === 'detail') && (
          <ConflictNotice conflictResult={conflictResult} current={current} />
        )}
      {screen === 'list' && (
        <ResultList
          task={task}
          table={table}
          points={points}
          orderedPoints={orderedPoints}
          answered={answered}
          completed={completed}
          canGenerateReport={canGenerateReport}
          projectReadonly={projectReadonly}
          sort={sort}
          setSort={setSort}
          coverage={coverage}
          overviewOpen={overviewOpen}
          setOverviewOpen={setOverviewOpen}
          setOverviewItemId={setOverviewItemId}
          setScreen={setScreen}
          missingAnswers={missingAnswers}
          missingPhotos={missingPhotos}
          photoFlowActive={photoFlowActive}
          screenHeadingRef={screenHeadingRef}
          beginAnswer={answer.beginAnswer}
          openResult={correction.openResult}
          openCompletionCheck={completion.openCompletionCheck}
        />
      )}

      {screen === 'overview' && overviewItemId && (
        <PhotoOverview
          task={task}
          overviewItemId={overviewItemId}
          coverage={coverage}
          completed={completed}
          projectReadonly={projectReadonly}
          photoNotice={photoNotice}
          photoNoticeText={photoNoticeText}
          photoHostRef={photoHostRef}
          screenHeadingRef={screenHeadingRef}
          setScreen={setScreen}
          onCapture={onCapture}
        />
      )}

      {screen === 'answer' && current && (
        <AnswerScreen
          task={task}
          taskId={taskId}
          current={current}
          points={points}
          selected={selected}
          draft={draft}
          savedDraft={savedDraft}
          saving={saving}
          answerFromCheck={answerFromCheck}
          completed={completed}
          projectReadonly={projectReadonly}
          photoFlowActive={photoFlowActive}
          photos={photos}
          currentCoverage={currentCoverage}
          currentPhotoCount={currentPhotoCount}
          currentPhotoMinimum={currentPhotoMinimum}
          photoNotice={photoNotice}
          photoOrigin={photoOrigin}
          photoNoticeText={photoNoticeText}
          screenHeadingRef={screenHeadingRef}
          photoHostRef={photoHostRef}
          onPhotoHostChange={onPhotoHostChange}
          onCapture={onCapture}
          fieldAttributes={fieldAttributes}
          fieldError={fieldError}
          updateDraft={answer.updateDraft}
          saveAnswer={answer.saveAnswer}
          setScreen={setScreen}
          setError={setError}
        />
      )}

      {screen === 'check' && (
        <CompletionCheck
          check={check}
          table={table}
          points={points}
          coverage={coverage}
          shownProblems={shownProblems}
          saving={saving}
          confirming={confirming}
          setConfirming={setConfirming}
          proxy={proxy}
          setProxy={setProxy}
          inspectorChoice={inspectorChoice}
          setInspectorChoice={setInspectorChoice}
          actualInspector={actualInspector}
          setActualInspector={setActualInspector}
          candidates={candidates}
          candidatesFailed={candidatesFailed}
          photoFlowActive={photoFlowActive}
          screenHeadingRef={screenHeadingRef}
          onCapture={onCapture}
          beginAnswer={answer.beginAnswer}
          openCompletionCheck={completion.openCompletionCheck}
          loadCandidates={completion.loadCandidates}
          requestFinish={completion.requestFinish}
          finish={completion.finish}
          fieldAttributes={fieldAttributes}
          fieldError={fieldError}
          setFieldErrors={setFieldErrors}
          setError={setError}
          setScreen={setScreen}
        />
      )}

      {screen === 'detail' && current && hasResult(current) && (
        <ResultDetail
          taskId={task.id}
          current={current}
          points={points}
          draft={draft}
          saving={saving}
          editing={editing}
          notice={notice}
          canCorrectResults={canCorrectResults}
          canReadCorrections={canReadCorrections}
          correctionPhotos={correctionPhotos}
          captionDrafts={captionDrafts}
          replacementPhoto={replacementPhoto}
          replacementEditorRef={replacementEditorRef}
          correctionReason={correctionReason}
          correctionReasonRequired={correctionReasonRequired}
          correctionTextPath={correctionTextPath}
          correctionChanged={correctionChanged}
          correctionBarHidden={correctionBarHidden}
          correctionDirty={correctionDirty}
          discardAction={discardAction}
          discardBox={discardBox}
          corrections={corrections}
          correctionsError={correctionsError}
          photoHostRef={photoHostRef}
          screenHeadingRef={screenHeadingRef}
          fieldAttributes={fieldAttributes}
          fieldError={fieldError}
          updateDraft={answer.updateDraft}
          updateCaptionDraft={correction.updateCaptionDraft}
          updateCorrectionReason={correction.updateCorrectionReason}
          setDiscardAction={setDiscardAction}
          setReplacementPhoto={setReplacementPhoto}
          setReplacementDraft={setReplacementDraft}
          setPendingReplacement={setPendingReplacement}
          startCorrection={correction.startCorrection}
          cancelCorrection={cancelCorrection}
          saveCorrection={correction.saveCorrection}
          leaveDetail={leaveDetail}
          loadCorrections={loadCorrections}
        />
      )}
    </section>
  )
}
