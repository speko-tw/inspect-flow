import { OptionalDateInput } from '../../../ui/OptionalDateInput'
import { useEffect, useState } from 'react'
import { RequiredMark } from '../../../ui/Form'
import {
  fetchFieldInspectorCandidates,
  type FieldInspectorCandidate,
} from '../../api'
import type { CompleteBody } from '../../../sheets'
import { fieldAttributesFor, fieldErrorText } from '../fieldErrorText'
import { EXTERNAL_CHOICE } from '../resultCopy'
import { taiwanToday } from './answer'

/** F34：檢視頁及既有最終確認共用同一份實際日期、檢查人輸入。 */
export function CompletionFields({
  sheetId,
  value,
  onChange,
  disabled,
  errors,
  inspectorName = '目前登入者',
}: {
  sheetId: string
  value: CompleteBody
  onChange: (value: CompleteBody) => void
  disabled: boolean
  errors: Record<string, string>
  inspectorName?: string
}) {
  const [candidates, setCandidates] = useState<FieldInspectorCandidate[]>([])
  const [candidateError, setCandidateError] = useState(false)
  const proxyEntry = Boolean(value.proxy_entry)
  // 內業代填帶 proxy=1 直接進來時，也要載入同一份實際檢查人名單。
  useEffect(() => {
    if (!proxyEntry) return
    let active = true
    void fetchFieldInspectorCandidates(sheetId).then(
      (next) => {
        if (active) {
          setCandidates(next)
          setCandidateError(false)
        }
      },
      () => {
        if (active) {
          setCandidates([])
          setCandidateError(true)
        }
      },
    )
    return () => {
      active = false
    }
  }, [proxyEntry, sheetId])
  const choice =
    value.actual_inspector_identity_type === 'EXTERNAL'
      ? EXTERNAL_CHOICE
      : (value.actual_inspector_project_member_id ?? '')
  function field(path: string) {
    return fieldAttributesFor(errors, path)
  }
  function message(path: string) {
    const text =
      path === '/inspection_date' && errors[path]
        ? '請填寫實際檢查日，不可晚於今天。'
        : fieldErrorText(errors, path)
    return text ? <small id={`${path}-error`}>{text}</small> : null
  }
  return (
    <section className="sheet-completion-fields card">
      <h3 className="section-title">完成資訊</h3>
      <p>請填現場實際檢查的日期；昨天查、今天登就填昨天。完成前仍可修改。</p>
      <p>
        檢查人：
        {proxyEntry
          ? choice === EXTERNAL_CHOICE
            ? value.actual_inspector || '尚未填姓名'
            : candidates.find((item) => item.project_member_id === choice)
                ?.name || '請選擇檢查人'
          : inspectorName}
        {proxyEntry ? '（代登）' : ''}
      </p>
      <fieldset disabled={disabled} className="sheet-completion-inputs">
        <legend className="visually-hidden">實際檢查日與代登</legend>
        <label className="field-result-input">
          <span>
            實際檢查日 <RequiredMark announce />
          </span>
          <OptionalDateInput
            type="date"
            max={taiwanToday()}
            {...field('/inspection_date')}
            value={value.inspection_date ?? ''}
            onChange={(event) =>
              onChange({ ...value, inspection_date: event.target.value })
            }
          />
          {message('/inspection_date')}
        </label>
        <label className="sheet-radio">
          <input
            type="checkbox"
            checked={value.proxy_entry ?? false}
            onChange={(event) => {
              onChange({
                inspection_date: value.inspection_date,
                proxy_entry: event.target.checked,
              })
              if (event.target.checked) {
                setCandidateError(false)
              }
            }}
          />
          我替別人登錄（代登）
        </label>
        {value.proxy_entry && (
          <>
            <label className="field-result-input">
              <span>
                實際檢查人 <RequiredMark announce />
              </span>
              <select
                {...field('/actual_inspector_project_member_id')}
                value={choice}
                onChange={(event) =>
                  onChange({
                    inspection_date: value.inspection_date,
                    proxy_entry: true,
                    actual_inspector_identity_type:
                      event.target.value === EXTERNAL_CHOICE
                        ? 'EXTERNAL'
                        : 'PROJECT_MEMBER',
                    actual_inspector_project_member_id:
                      event.target.value === EXTERNAL_CHOICE
                        ? null
                        : event.target.value,
                  })
                }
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
              {message('/actual_inspector_project_member_id')}
              {candidateError && (
                <small>無法取得成員名單，可改選外部人員。</small>
              )}
            </label>
            {choice === EXTERNAL_CHOICE && (
              <label className="field-result-input">
                <span>
                  外部人員姓名 <RequiredMark announce />
                </span>
                <input
                  {...field('/actual_inspector')}
                  value={value.actual_inspector ?? ''}
                  onChange={(event) =>
                    onChange({
                      ...value,
                      actual_inspector: event.target.value,
                    })
                  }
                />
                {message('/actual_inspector')}
              </label>
            )}
          </>
        )}
      </fieldset>
    </section>
  )
}
