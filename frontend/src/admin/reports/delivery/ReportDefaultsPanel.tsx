import { Notice } from '../../../ui/Notice'
import { deliveryDeadline } from './ReportDeliverySection'
import { useEffect, useRef, useState } from 'react'
import {
  BottomBar,
  Button,
  Card,
  Field,
  Input,
  NoBreak,
} from '../../../components'
import {
  deliveryError,
  deliveryWriteFailure,
  type DefaultTemplate,
  type ReportDefaults,
} from './types'
import './delivery.css'

/** F5：專案經理可設定新報告的預設值，不回收已配發號碼。 */
export function ReportDefaultsPanel({
  value,
  templates,
  highestAssigned,
  canManage,
  onSave,
  onDirtyChange,
}: {
  value: ReportDefaults
  templates: DefaultTemplate[]
  highestAssigned?: number
  canManage: boolean
  onSave: (value: Partial<ReportDefaults>) => Promise<void>
  onDirtyChange?: (dirty: boolean) => void
}) {
  const [template, setTemplate] = useState(value.default_template_id ?? '')
  const [start, setStart] = useState(String(value.report_number_start ?? ''))
  const [busy, setBusy] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const guard = useRef(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [numberError, setNumberError] = useState('')
  const [templateError, setTemplateError] = useState('')
  useEffect(() => {
    // 儲存期間 fieldset 停用，須等解除後再聚焦伺服器拒絕的欄位。
    if (busy) return
    const id = numberError
      ? 'report-start'
      : templateError
        ? 'report-template'
        : null
    if (id) document.getElementById(id)?.focus()
  }, [busy, numberError, templateError])
  const floor = Math.max(
    1,
    highestAssigned ?? 0,
    value.report_number_start ?? 1,
  )
  const enteredStart = start === '' ? 1 : Number(start)
  const nextNumber = Math.max((highestAssigned ?? 0) + 1, enteredStart)
  const exhausted = (highestAssigned ?? 0) >= 2_147_483_647
  const validNext =
    Number.isSafeInteger(enteredStart) &&
    enteredStart > 0 &&
    Number.isSafeInteger(nextNumber) &&
    nextNumber <= 2_147_483_647
  const dirty =
    busy ||
    template !== (value.default_template_id ?? '') ||
    start !== String(value.report_number_start ?? '')
  useEffect(() => {
    onDirtyChange?.(dirty)
    function beforeUnload(event: BeforeUnloadEvent) {
      if (!dirty) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [dirty, onDirtyChange])
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(''), 5000)
    return () => clearTimeout(timer)
  }, [message])
  const unavailable =
    template && !templates.some((t) => t.id === template && t.available)
  return (
    <form
      className="report-delivery"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault()
        if (!canManage || guard.current || blocked) return
        setMessage('')
        setError('')
        setNumberError('')
        setTemplateError('')
        const numberChanged = start !== String(value.report_number_start ?? '')
        const templateChanged = template !== (value.default_template_id ?? '')
        const number = start === '' ? null : Number(start)
        if (numberChanged && number !== null && number > 2_147_483_647) {
          setNumberError('編號起始號不可超過 2147483647')
          document.getElementById('report-start')?.focus()
          return
        }
        if (
          numberChanged &&
          (number === null || !Number.isSafeInteger(number) || number < floor)
        ) {
          setNumberError(`編號起始號至少為 ${floor}，只能往上調`)
          document.getElementById('report-start')?.focus()
          return
        }
        if (templateChanged && unavailable) {
          setTemplateError('請重新選擇可用的報告樣板，或選擇系統最新內建版面')
          document.getElementById('report-template')?.focus()
          return
        }
        guard.current = true
        setBusy(true)
        try {
          await deliveryDeadline(
            onSave({
              ...(templateChanged
                ? { default_template_id: template || null }
                : {}),
              ...(numberChanged ? { report_number_start: number } : {}),
            }),
          )
          setMessage('報告設定已儲存')
        } catch (error) {
          const failure = deliveryWriteFailure(error)
          const text = deliveryError(failure)
          if (
            failure instanceof Error &&
            /result_unknown|saved_read_failed/.test(failure.message)
          )
            setBlocked(true)
          if (
            failure instanceof Error &&
            failure.message.includes('template_unavailable')
          ) {
            setTemplateError(text)
            document.getElementById('report-template')?.focus()
          } else if (
            failure instanceof Error &&
            failure.message.includes('field.invalid')
          ) {
            setNumberError(text)
            document.getElementById('report-start')?.focus()
          } else {
            setError(text)
          }
        } finally {
          guard.current = false
          setBusy(false)
        }
      }}
    >
      <Card className="card-lines">
        <h2>新報告的預設值</h2>
        <p>新建報告時自動帶入，個別報告仍可更換樣板。</p>
        <fieldset disabled={!canManage || busy}>
          <label htmlFor="report-template">預設報告樣板（選填）</label>
          <select
            id="report-template"
            value={template}
            aria-invalid={!!templateError}
            aria-describedby={
              templateError ? 'report-template-error' : undefined
            }
            onChange={(e) => setTemplate(e.target.value)}
          >
            <option value="">系統最新內建版面</option>
            {unavailable && !templates.some((t) => t.id === template) && (
              <option value={template}>原預設樣板已無法使用</option>
            )}
            {templates.map((t) => (
              <option key={t.id} value={t.id} disabled={!t.available}>
                {t.name}
                {!t.available ? '（無使用中版本）' : ''}
              </option>
            ))}
          </select>
          {templateError && (
            <Notice id="report-template-error" variant="error">
              {templateError}
            </Notice>
          )}
          {unavailable && (
            <Notice variant="info" autoReveal={false}>
              原預設樣板無法使用。
              <span className="delivery-hint-line">
                新報告改用系統最新內建版面，建立時會提醒。
              </span>
            </Notice>
          )}
          <Field
            id="report-start"
            label="編號起始號（選填）"
            hint={
              <>
                {highestAssigned !== undefined && (
                  <span className="delivery-hint-line">
                    已配發最高序號：
                    <strong className="card-name">
                      <NoBreak>{highestAssigned}</NoBreak>
                    </strong>
                  </span>
                )}
                <span className="delivery-hint-line">
                  起始號至少{' '}
                  <strong className="card-name">
                    <NoBreak>{floor}</NoBreak>
                  </strong>
                  ，只能往上調。
                </span>
                <span className="delivery-hint-line">
                  不回收已配發的號碼。
                </span>
              </>
            }
            error={numberError}
          >
            <Input
              type="number"
              min={floor}
              step="1"
              max={2_147_483_647}
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </Field>
          {exhausted && (
            <p role="note">已配發的序號已達上限，無法再自動配號。</p>
          )}
          {highestAssigned !== undefined && validNext && (
            <p role="note">
              下一份會從第 <NoBreak>{nextNumber}</NoBreak> 號開始
            </p>
          )}
        </fieldset>
        {!canManage && <p>只有專案經理可以修改報告設定。</p>}
      </Card>
      {error && <Notice variant="error">{error}</Notice>}
      <BottomBar desktopSticky>
        <Button
          type="button"
          disabled={busy || blocked}
          onClick={() => {
            setTemplate(value.default_template_id ?? '')
            setStart(String(value.report_number_start ?? ''))
            setError('')
            setNumberError('')
            setTemplateError('')
            setMessage('')
          }}
        >
          取消
        </Button>
        <Button
          variant={!canManage || blocked || busy ? 'secondary' : 'primary'}
          type="submit"
          loading={busy}
          disabled={!canManage || blocked}
        >
          儲存設定
        </Button>
      </BottomBar>
      {message && <Notice>{message}</Notice>}
    </form>
  )
}
