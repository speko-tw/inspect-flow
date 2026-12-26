import { useEffect, useRef, useState } from 'react'
import { BottomBar, Button, Card, Field, Input } from '../../../components'
import { deliveryError, type DefaultTemplate, type ReportDefaults } from './types'
import './delivery.css'

/** F5：專案經理可設定新報告的預設值，不回收已配發號碼。 */
export function ReportDefaultsPanel({
  value, templates, highestAssigned, canManage, onSave, onDirtyChange,
}: {
  value: ReportDefaults
  templates: DefaultTemplate[]
  highestAssigned: number
  canManage: boolean
  onSave: (value: ReportDefaults) => Promise<void>
  onDirtyChange?: (dirty: boolean) => void
}) {
  const [template, setTemplate] = useState(value.default_template_id ?? '')
  const [start, setStart] = useState(String(value.report_number_start ?? ''))
  const [busy, setBusy] = useState(false)
  const guard = useRef(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const floor = Math.max(1, highestAssigned, value.report_number_start ?? 1)
  const dirty = template !== (value.default_template_id ?? '') ||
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
  const unavailable = template &&
    !templates.some(t => t.id === template && t.available)
  return <form className="report-delivery" noValidate
    onSubmit={async e => {
      e.preventDefault()
      if (!canManage || guard.current) return
      setMessage('')
      setError('')
      const number = start === '' ? null : Number(start)
      if ((number === null && floor > 1) || (number !== null &&
        (!Number.isSafeInteger(number) || number < floor))) {
        setError(`編號起始號至少為 ${floor}，只能往上調`)
        document.getElementById('report-start')?.focus()
        return
      }
      if (unavailable) {
        setError('請重新選擇可用的報告樣板，或選擇系統最新內建版面')
        return
      }
      guard.current = true
      setBusy(true)
      try {
        await onSave({ default_template_id: template || null,
          report_number_start: number })
        setMessage('報告設定已儲存')
      } catch (failure) { setError(deliveryError(failure)) }
      finally { guard.current = false; setBusy(false) }
    }}>
    <Card>
      <h2>新報告的預設值</h2>
      <p>新建報告時自動帶入，個別報告仍可更換樣板。</p>
      <fieldset disabled={!canManage || busy}>
        <label htmlFor="report-template">預設報告樣板（選填）</label>
        <select id="report-template" value={template}
          onChange={e => setTemplate(e.target.value)}>
          <option value="">系統最新內建版面</option>
          {unavailable && !templates.some(t => t.id === template) &&
            <option value={template}>原預設樣板已無法使用</option>}
          {templates.map(t => <option key={t.id} value={t.id}
            disabled={!t.available}>
            {t.name}{!t.available ? '（無使用中版本）' : ''}
          </option>)}
        </select>
        {unavailable && <p role="status">
          預設樣板已無法使用；新報告會退回系統最新內建版面，建立時會提醒。
        </p>}
        <Field id="report-start" label="編號起始號（選填）"
          hint={`已配發最高序號為 ${highestAssigned}；起始號至少為 ${floor}。
          只能往上調，不會回收已配發的號碼。`} error={error}>
          <Input type="number" min={floor} step="1" value={start}
            onChange={e => setStart(e.target.value)} />
        </Field>
      </fieldset>
      {!canManage && <p>只有專案經理可以修改報告設定。</p>}
    </Card>
    <BottomBar>
      <Button type="button" disabled={busy} onClick={() => {
        setTemplate(value.default_template_id ?? '')
        setStart(String(value.report_number_start ?? ''))
        setError(''); setMessage('')
      }}>還原</Button>
      <Button variant="primary" type="submit" loading={busy}
        disabled={!canManage}>儲存設定</Button>
    </BottomBar>
    {message && <p role="status">{message}</p>}
  </form>
}
