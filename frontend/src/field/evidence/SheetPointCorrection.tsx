import { useEffect, useState } from 'react'
import { fieldApi, SheetsTimeoutError, type SheetPoint } from '../../sheets'
import { HttpError } from '../../http'
import { withFieldDeadline } from '../requestDeadline'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { SheetEditBoundary } from './SheetEditBoundary'
import { SheetCorrectionHelp } from './SheetCorrectionHelp'
import { Notice } from '../../ui/Notice'
import { correctFieldResult } from '../api'

/** SHT-R47：完成後只更正實測與說明，判定及嚴重度維持原值。 */
export function SheetPointCorrection({
  sheetId,
  point,
  onCancel,
  onSaved,
  sheetName,
  reportNumbers = [],
  loadSheet = fieldApi.get,
}: {
  sheetId: string
  sheetName?: string
  reportNumbers?: string[]
  /** 讀目前整張單（取最新版次與比對內容）；內業單頁改用專案版讀取。 */
  loadSheet?: (id: string) => Promise<{ points: SheetPoint[] }>
  point: SheetPoint
  onCancel: () => void
  onSaved: () => void
}) {
  const result = point.result!
  const isNa = result.outcome === 'NA'
  const [loadingRevision, setLoadingRevision] = useState(true)
  const [comparison, setComparison] = useState<SheetPoint['result']>(null)
  const [revision, setRevision] = useState(result.revision)
  const [refreshRequired, setRefreshRequired] = useState(false)
  async function refreshRevision() {
    const latest = await loadSheet(sheetId)
    const current = latest.points.find((p) => p.point_id === point.point_id)
    if (!current?.result) throw new HttpError(404)
    setComparison(current.result)
    setRevision(current.result.revision)
    setRefreshRequired(false)
    return current.result
  }
  function matchesCorrection(latest: NonNullable<SheetPoint['result']>) {
    return (
      latest.comment === (isNa ? naComment || null : text || null) &&
      (!isNa || latest.na_reason === (text || null)) &&
      result.measurements.every(
        (measurement) =>
          latest.measurements.find(
            (item) => item.field_id === measurement.field_id,
          )?.value === values[measurement.field_id],
      )
    )
  }
  const [text, setText] = useState(
    (isNa ? result.na_reason : result.comment) ?? '',
  )
  const [naComment, setNaComment] = useState(result.comment ?? '')
  const [values, setValues] = useState<Record<string, string>>(
    Object.fromEntries(result.measurements.map((m) => [m.field_id, m.value])),
  )
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  useEffect(() => {
    let active = true
    void loadSheet(sheetId)
      .then((latest) => {
        if (!active) return
        const current = latest.points.find(
          (p) => p.point_id === point.point_id,
        )
        if (!current?.result) {
          setRefreshRequired(true)
          setError('找不到這一項，請返回這張單確認；輸入仍保留。')
        } else {
          setRevision(current.result.revision)
          if (current.result.revision !== result.revision) {
            setComparison(current.result)
            setError('內容已變動，已讀取目前內容。請看過後再確認更正。')
          }
        }
      })
      .catch(() => {
        if (active) {
          setRefreshRequired(true)
          setError(
            '讀取目前內容失敗。請再按確認更正重新讀取；你填的內容還在。',
          )
        }
      })
      .finally(() => {
        if (active) setLoadingRevision(false)
      })
    return () => {
      active = false
    }
  }, [loadSheet, sheetId, point.point_id, result.revision])

  const dirty =
    text !== ((isNa ? result.na_reason : result.comment) ?? '') ||
    reason !== '' ||
    (isNa && naComment !== (result.comment ?? '')) ||
    result.measurements.some((m) => values[m.field_id] !== m.value)
  async function save() {
    if (busy || loadingRevision) return
    if (!reason.trim()) {
      setError('請填寫更正原因。')
      return
    }
    const changed =
      text !== ((isNa ? result.na_reason : result.comment) ?? '') ||
      result.measurements.some((m) => values[m.field_id] !== m.value) ||
      (isNa && naComment !== (result.comment ?? ''))
    if (!changed) {
      setError('內容沒有變動，不需要儲存。')
      return
    }
    setBusy(true)
    setError('')
    try {
      if (refreshRequired) {
        const latest = await refreshRevision()
        if (matchesCorrection(latest)) {
          onSaved()
          return
        }
        setError('已讀取目前內容，你填的內容還在。請看過後再確認更正。')
        return
      }
      await withFieldDeadline(
        correctFieldResult(sheetId, point.point_id, {
          expected_revision: revision,
          ...(isNa
            ? { na_reason: text || null, comment: naComment || null }
            : { comment: text || null }),
          measurements: result.measurements.map((m) => ({
            field_id: m.field_id,
            value: values[m.field_id],
          })),
          reason: reason.trim(),
        }),
        'PATCH',
      )
      onSaved()
    } catch (cause) {
      if (cause instanceof HttpError && cause.status === 409) {
        setRefreshRequired(true)
        try {
          await refreshRevision()
          setError(
            '內容已變動，已讀取目前內容。你填的內容還在，請看過後再確認更正。',
          )
        } catch {
          setError(
            '內容已變動，但目前內容讀取失敗。你填的內容還在，請再按確認更正重新讀取。',
          )
        }
      } else {
        if (cause instanceof SheetsTimeoutError) setRefreshRequired(true)
        setError(
          cause instanceof SheetsTimeoutError
            ? '還不確定有沒有存成功，請重新載入確認'
            : cause instanceof HttpError && cause.status === 403
              ? '你目前沒有權限更正這一項，輸入仍保留。'
              : cause instanceof HttpError && cause.status === 404
                ? '找不到這一項，可能已刪除或無法查看。輸入仍保留。'
                : cause instanceof HttpError && cause.status === 401
                  ? '登入已過期，輸入仍保留；請用新分頁登入原帳號。'
                  : cause instanceof HttpError && cause.status === 422
                    ? '更正內容不符合規則，請檢查實測值、日期時間與原因；輸入仍保留。'
                    : '無法儲存更正，輸入仍保留；請確認連線後再試。',
        )
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <SheetEditBoundary dirty={dirty}>
      <>
        <div hidden={discarding} inert={discarding || undefined}>
          <ConfirmBox
            modal
            role="dialog"
            asForm
            title="更正這一項"
            confirmLabel="確認更正"
            busy={busy || loadingRevision}
            onCancel={() => {
              if (dirty) setDiscarding(true)
              else onCancel()
            }}
            onConfirm={save}
          >
            {sheetName && (
              <p data-audit-name>
                <strong>{sheetName}</strong>
              </p>
            )}
            <p>
              {point.sequence}. {point.title}；判定：
              {{ PASS: '符合', FAIL: '不符合', NA: '不適用' }[result.outcome]}
              （不能改）
            </p>
            <SheetCorrectionHelp />
            {reportNumbers.length > 0 && (
              <Notice>
                這張單已收進報告 {reportNumbers.join('、')}；
                已核發的報告不會自動改，要改請專案經理按「更正這份報告」。
              </Notice>
            )}
            {error && <Notice variant="error">{error}</Notice>}
            {comparison && (
              <Notice autoReveal={false}>
                目前內容：
                {comparison.measurements
                  .map((m) => {
                    const name =
                      point.measurement_fields.find(
                        (field) => field.field_id === m.field_id,
                      )?.name ?? '實測值'
                    return `${name} ${m.value.replace('T', ' ')}${m.unit ?? ''}`
                  })
                  .join('、') || '沒有實測值'}
                ； 備註：{comparison.comment || '未填'}。
                你的輸入保留在下方，核對後再確認更正。
              </Notice>
            )}
            {result.measurements.map((m) => (
              <label key={m.field_id}>
                {point.measurement_fields.find(
                  (f) => f.field_id === m.field_id,
                )?.name ?? '實測值'}
                {m.unit ? `（${m.unit}）` : ''}
                <input
                  disabled={busy}
                  type={
                    point.measurement_fields.find(
                      (f) => f.field_id === m.field_id,
                    )?.field_type === 'datetime'
                      ? 'datetime-local'
                      : 'text'
                  }
                  inputMode="text"
                  value={values[m.field_id]}
                  onChange={(e) =>
                    setValues({ ...values, [m.field_id]: e.target.value })
                  }
                />
              </label>
            ))}
            <label>
              {isNa ? '不適用原因' : '備註（選填）'}
              <textarea
                disabled={busy}
                maxLength={500}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
            {isNa && (
              <label>
                備註（選填）
                <textarea
                  disabled={busy}
                  maxLength={500}
                  value={naComment}
                  onChange={(event) => setNaComment(event.target.value)}
                />
              </label>
            )}
            <label>
              更正原因（必填）
              <textarea
                disabled={busy}
                required
                maxLength={200}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          </ConfirmBox>
        </div>
        {discarding && (
          <ConfirmBox
            modal
            role="dialog"
            title="修改尚未儲存"
            cancelLabel="繼續編輯"
            confirmLabel="捨棄變更"
            variant="danger"
            onCancel={() => setDiscarding(false)}
            onConfirm={onCancel}
          >
            <p>這次的修改尚未儲存，要捨棄嗎？</p>
          </ConfirmBox>
        )}
      </>
    </SheetEditBoundary>
  )
}
