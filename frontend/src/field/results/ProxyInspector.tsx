import { RequiredMark } from '../../ui/Form'
import type { FieldCompletionCheck, FieldInspectorCandidate } from '../api'
import type { fieldAttributesFor } from './fieldErrorText'
import { EXTERNAL_CHOICE } from './resultCopy'

/**
 * 完成前的代登區塊：勾選後選擇實際檢查人（專案成員或外部人員），
 * 並顯示對應的欄位錯誤。
 */
export function ProxyInspector({
  check,
  proxy,
  setProxy,
  inspectorChoice,
  setInspectorChoice,
  actualInspector,
  setActualInspector,
  candidates,
  candidatesFailed,
  setFieldErrors,
  setError,
  loadCandidates,
  fieldAttributes,
  fieldError,
}: {
  check: FieldCompletionCheck | null
  proxy: boolean
  setProxy: (value: boolean) => void
  inspectorChoice: string
  setInspectorChoice: (value: string) => void
  actualInspector: string
  setActualInspector: (value: string) => void
  candidates: FieldInspectorCandidate[]
  candidatesFailed: boolean
  setFieldErrors: (errors: Record<string, string>) => void
  setError: (message: string) => void
  loadCandidates: () => Promise<void>
  fieldAttributes: (path: string) => ReturnType<typeof fieldAttributesFor>
  fieldError: (key: string) => string
}) {
  return (
    <>
      {check?.ready && (
        <div className="field-result-proxy">
          <label>
            <input
              type="checkbox"
              checked={proxy}
              onChange={(event) => {
                setProxy(event.target.checked)
                setInspectorChoice('')
                setActualInspector('')
                setFieldErrors({})
                setError('')
                if (event.target.checked) void loadCandidates()
              }}
            />{' '}
            我替別人登錄（代登）
          </label>
          <small>勾選後選擇實際檢查人，不在名單內請選「外部人員」</small>
        </div>
      )}
      {check?.ready && proxy && (
        <div className="field-result-input">
          <label htmlFor="actual-inspector">
            <span>
              實際檢查人 <RequiredMark announce />
            </span>
          </label>
          <select
            id="actual-inspector"
            {...fieldAttributes('/actual_inspector_project_member_id')}
            value={inspectorChoice}
            onChange={(event) => {
              setInspectorChoice(event.target.value)
              setFieldErrors({})
              setError('')
            }}
          >
            <option value="">請選擇</option>
            {candidates.map((candidate) => (
              <option
                key={candidate.project_member_id}
                value={candidate.project_member_id}
              >
                {candidate.name}
              </option>
            ))}
            <option value={EXTERNAL_CHOICE}>外部人員</option>
          </select>
          {candidatesFailed && (
            <small role="status">無法取得成員名單，可改選「外部人員」。</small>
          )}
        </div>
      )}
      {fieldError('/actual_inspector_project_member_id') && (
        <small id="/actual_inspector_project_member_id-error" role="alert">
          {fieldError('/actual_inspector_project_member_id')}
        </small>
      )}
      {check?.ready && proxy && inspectorChoice === EXTERNAL_CHOICE && (
        <div className="field-result-input">
          <label htmlFor="actual-inspector-name">
            <span>
              外部人員姓名 <RequiredMark announce />
            </span>
          </label>
          <input
            id="actual-inspector-name"
            {...fieldAttributes('/actual_inspector')}
            value={actualInspector}
            onChange={(event) => {
              setActualInspector(event.target.value)
              setFieldErrors({})
              setError('')
            }}
            placeholder="請輸入姓名"
          />
        </div>
      )}
      {fieldError('/actual_inspector') && (
        <small id="/actual_inspector-error" role="alert">
          {fieldError('/actual_inspector')}
        </small>
      )}
    </>
  )
}
