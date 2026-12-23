import { useEffect, useRef, useState } from 'react'

import { HttpError, httpErrorMessage } from '../../http'
import { Notice } from '../../ui/Notice'
import {
  useUnsavedNavigationGuard,
  UnsavedLeaveBox,
} from '../../ui/navigation'
import { blockImeEnter, useSubmitGuard } from '../../ui/submitGuard'
import * as api from './api'
import { GenerationFailureNotice } from './GenerationFailureNotice'
import { describeGenerationError, type GenerationFailure } from './generation'
import { NumberingComposer } from './NumberingComposer'
import { ReportFieldInput } from './ReportFieldInputs'
import { ReportSteps } from './ReportSteps'

/** 文件編號以 NFKC、trim 與不分大小寫比較，後端仍負責全專案併發守門。 */
export function documentNumberKey(value: string) {
  return value.normalize('NFKC').trim().toLocaleLowerCase('und')
}

/** 空白的日期等於「不覆寫」，送出前拿掉，後端才會用當天日期。 */
function cleanFields(fields: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(fields).filter(
      ([key, value]) => !(key.endsWith('.report.date') && value === ''),
    ),
  )
}

/** R3：本報告文字表單，查核位置、日期與結果保持唯讀。 */
export default function ReportForm({
  detail,
  projectId,
  proposed,
  onBack,
  onSelect,
  onSaved,
  onReload,
}: {
  detail: api.ReportDetail
  projectId: string
  proposed: Record<string, string>
  onBack: () => void
  onSelect: (detail: api.ReportDetail) => void
  onSaved: (detail: api.ReportDetail, generateAfter: boolean) => void
  /** 別的分頁已改過報告時，重新載入最新內容。 */
  onReload: () => void
}) {
  const [name, setName] = useState(detail.name ?? detail.default_name ?? '')
  const [number, setNumber] = useState(detail.document_number)
  const [fields, setFields] = useState(detail.text_fields)
  const [revision, setRevision] = useState(detail.form_revision)
  const [savedNumber, setSavedNumber] = useState(detail.document_number)
  const [savedForm, setSavedForm] = useState(JSON.stringify([name, fields]))
  const [proposals, setProposals] = useState(proposed)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const [failure, setFailure] = useState<GenerationFailure | null>(null)
  const [fieldError, setFieldError] = useState('')
  const guard = useSubmitGuard()
  const numberProbe = useRef(0)
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  // 套用編號組成已經存進資料庫，不算「未儲存」；只比較還沒存的欄位。
  const dirty =
    savedForm !== JSON.stringify([name, fields]) || number !== savedNumber
  const leave = useUnsavedNavigationGuard(dirty)
  const value = (key: string) => fields[key] ?? detail.defaults[key] ?? ''
  const trailing = Number(number.normalize('NFKC').match(/(\d+)$/)?.[1])
  const original = Number(detail.document_number.match(/(\d+)$/)?.[1])
  const highNumber =
    Number.isSafeInteger(trailing) && trailing > original + 100

  function update(key: string, next: string) {
    const optional = key.endsWith('.report.date') || key.includes('workflow')
    setFields((current) => {
      const copy = { ...current }
      if (optional && next === '') delete copy[key]
      else copy[key] = next
      return copy
    })
    setError('')
  }

  async function save(generateAfter: boolean, goSelect = false) {
    await guard.run(async () => {
      if (
        !name.trim() ||
        !number.trim() ||
        !value('header.project.name').trim()
      ) {
        setError('請填報告名稱、文件編號與工程名稱。')
        return
      }
      setBusy(true)
      setError('')
      setFailure(null)
      setConflict(false)
      setFieldError('')
      // 存表單與產生報告是兩件事，錯誤要分開說，不能互相冒充。
      let stage: 'save' | 'generate' = 'save'
      try {
        let currentRevision = revision
        if (number !== savedNumber) {
          const result = await api.saveDocumentNumber(
            projectId,
            detail.id,
            number,
            currentRevision,
          )
          setNumber(result.document_number)
          setSavedNumber(result.document_number)
          // 編號也是表單修訂的一部分，接續目前的已提交版次。
          currentRevision = result.form_revision
          setRevision(currentRevision)
        }
        const response = await api.saveReportForm(
          projectId,
          detail.id,
          currentRevision,
          name,
          cleanFields(fields),
        )
        setRevision(response.form_revision)
        setSavedForm(JSON.stringify([name, fields]))
        stage = 'generate'
        if (generateAfter) await api.regenerateReport(projectId, detail.id)
        const updated = await api.getReport(projectId, detail.id)
        if (!active.current) return
        leave.allowNavigation(() =>
          goSelect ? onSelect(updated) : onSaved(updated, generateAfter),
        )
      } catch (caught: unknown) {
        if (
          stage === 'save' &&
          caught instanceof HttpError &&
          caught.code === 'report.document_number_conflict'
        ) {
          setFieldError(
            '這個專案已經用了這個文件編號。全半形與大小寫視為相同，請換一個。',
          )
        } else if (
          stage === 'save' &&
          caught instanceof HttpError &&
          caught.status === 409
        ) {
          setConflict(true)
          setError(
            '別的分頁或同事剛改過這份報告，你的修改還沒有存進去。畫面上填的內容先保留，可以載入最新內容後再重填。',
          )
        } else if (stage === 'generate') {
          setFailure(describeGenerationError(caught))
        } else setError(httpErrorMessage(caught))
      } finally {
        setBusy(false)
      }
    })
  }

  function dropProposal(key: string) {
    setProposals((current) => {
      const next = { ...current }
      delete next[key]
      return next
    })
  }

  function proposal(key: string, current: string) {
    if (!(key in proposals) || proposals[key] === current) return null
    return (
      <Notice variant="info">
        挑選範圍已變，新預設是「{proposals[key]}」，要套用嗎？
        <div className="report-actions">
          <button
            type="button"
            onClick={() => {
              if (key === 'name') setName(proposals[key]!)
              else update(key, proposals[key]!)
              dropProposal(key)
            }}
          >
            套用新預設
          </button>
          <button type="button" onClick={() => dropProposal(key)}>
            保留目前填寫
          </button>
        </div>
      </Notice>
    )
  }

  return (
    <section className="report-workspace">
      <ReportSteps step={2} />
      <header className="report-titlebar">
        <div>
          <h2>填寫報告資料</h2>
          <p>預設值來自專案與挑選範圍，改動只影響這份報告。</p>
        </div>
        <button type="button" onClick={onBack}>
          回到報告列表
        </button>
      </header>
      <form
        className="report-form"
        onKeyDown={blockImeEnter}
        onSubmit={(event) => {
          event.preventDefault()
          void save(true)
        }}
      >
        <fieldset className="report-panel" disabled={busy}>
          <legend>文件編號與名稱</legend>
          <label>
            報告名稱
            <input
              required
              maxLength={200}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          {proposal('name', name)}
          <label>
            文件編號
            <input
              required
              maxLength={100}
              value={number}
              readOnly={detail.revision > 1}
              aria-invalid={Boolean(fieldError)}
              aria-describedby="report-number-help report-number-error"
              onBlur={() => {
                const version = ++numberProbe.current
                if (
                  documentNumberKey(number) === documentNumberKey(savedNumber)
                )
                  return
                void api
                  .checkDocumentNumber(projectId, detail.id, number)
                  .then((result) => {
                    if (version === numberProbe.current && result.conflict) {
                      setFieldError(
                        `這個專案已用了「${result.document_number}」，請換一個編號。`,
                      )
                    }
                  })
                  .catch(() => {
                    /* 儲存仍由伺服器完整覆核。 */
                  })
              }}
              onChange={(event) => {
                setNumber(event.target.value)
                numberProbe.current += 1
                setFieldError('')
              }}
            />
          </label>
          <p id="report-number-help" className="report-help">
            同一個專案不能重複；核發後編號就鎖定。
          </p>
          {fieldError && (
            <Notice variant="error" id="report-number-error">
              {fieldError}
            </Notice>
          )}
          {highNumber && (
            <Notice variant="info">
              這個號碼遠大於原本序號，請確認沒有多打一位數。
            </Notice>
          )}
          {detail.revision === 1 && (
            <NumberingComposer
              projectId={projectId}
              reportId={detail.id}
              revision={revision}
              initialPrefix={
                detail.defaults['header.project.business_number'] ?? ''
              }
              disabled={busy}
              guardRun={guard.run}
              onApplied={(result) => {
                setRevision(result.form_revision)
                setNumber(result.document_number)
                setSavedNumber(result.document_number)
              }}
            />
          )}
          <p>
            版次 <strong>{detail.revision_label}</strong>（由系統決定，不能改）
          </p>
        </fieldset>
        <fieldset className="report-panel" disabled={busy}>
          <legend>本報告的專案文字</legend>
          <p>這裡改的字不會改到專案或別份報告；要改專案資料請到「概況」。</p>
          {detail.editable_fields.map((field) => (
            <div key={field.key}>
              <ReportFieldInput
                field={field}
                value={value(field.key)}
                original={detail.defaults[field.key] ?? ''}
                changed={
                  field.key in fields &&
                  fields[field.key] !== (detail.defaults[field.key] ?? '')
                }
                onChange={(next) => update(field.key, next)}
                onRestore={() =>
                  setFields((current) => {
                    const next = { ...current }
                    delete next[field.key]
                    return next
                  })
                }
              />
              {proposal(field.key, value(field.key))}
            </div>
          ))}
        </fieldset>
        <section className="report-panel" aria-label="本報告涵蓋">
          <h3>本報告涵蓋</h3>
          <p>分項、檢查位置、檢查日期依查核紀錄逐筆帶出，不能在這裡修改。</p>
          <ul>
            {detail.coverage.map((item) => (
              <li key={item.id}>
                <strong>{item.title}</strong>：{item.task_name}；
                {[item.zone_name, item.location_text]
                  .filter(Boolean)
                  .join('、') || '未填位置'}
                ；
                {item.completed_at
                  ? new Date(item.completed_at).toLocaleDateString('zh-TW', {
                      timeZone: 'Asia/Taipei',
                    })
                  : '未填日期'}
              </li>
            ))}
          </ul>
          <p>查核結果、實測值、照片不能在報告上改。要修正請回到查核資料。</p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void save(false, true)}
          >
            回到挑選
          </button>
        </section>
        <div className="report-form-footer">
          {busy && (
            <Notice variant="info">
              正在處理報告，完成時間依內容而定。請保留此頁；
              若連線中斷，可從報告列表查看結果，未完成時再重試。
            </Notice>
          )}
          {failure && (
            <>
              <Notice variant="info">
                表單內容已存好，只是沒有產生預覽。
              </Notice>
              <GenerationFailureNotice
                failure={failure}
                onReselect={() => void save(false, true)}
              />
            </>
          )}
          {error && (
            <Notice variant="error">
              <p>{error}</p>
              {conflict && (
                <button type="button" onClick={onReload}>
                  載入最新內容
                </button>
              )}
            </Notice>
          )}
          <div className="report-actions">
            <button
              type="button"
              disabled={busy}
              aria-busy={busy}
              onClick={() => void save(false)}
            >
              儲存草稿
            </button>
            <button
              className="btn-primary"
              type="submit"
              disabled={busy}
              aria-busy={busy}
            >
              {busy ? '處理中…' : '儲存並產生報告'}
            </button>
          </div>
        </div>
      </form>
      <UnsavedLeaveBox guard={leave} />
    </section>
  )
}
