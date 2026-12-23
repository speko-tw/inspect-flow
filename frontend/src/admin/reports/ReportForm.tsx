import { useEffect, useRef, useState } from 'react'

import { HttpError, httpErrorMessage } from '../../http'
import { Notice } from '../../ui/Notice'
import {
  useUnsavedNavigationGuard,
  UnsavedLeaveBox,
} from '../../ui/navigation'
import { blockImeEnter, useSubmitGuard } from '../../ui/submitGuard'
import * as api from './api'
import { describeGenerationError, photoLabels } from './generation'
import { ReportSteps } from './ReportWorkspace'

/** 文件編號以 NFKC、trim 與不分大小寫比較，後端仍負責全專案併發守門。 */
export function documentNumberKey(value: string) {
  return value.normalize('NFKC').trim().toLocaleLowerCase('und')
}

/** R3：本報告文字表單，查核位置、日期與結果保持唯讀。 */
export default function ReportForm({
  detail,
  projectId,
  proposed,
  onBack,
  onSelect,
  onSaved,
}: {
  detail: api.ReportDetail
  projectId: string
  proposed: Record<string, string>
  onBack: () => void
  onSelect: (detail: api.ReportDetail) => void
  onSaved: (detail: api.ReportDetail, generateAfter: boolean) => void
}) {
  const [name, setName] = useState(detail.name ?? detail.default_name ?? '')
  const [number, setNumber] = useState(detail.document_number)
  const [fields, setFields] = useState(detail.text_fields)
  const [revision, setRevision] = useState(detail.form_revision)
  const [savedNumber, setSavedNumber] = useState(detail.document_number)
  const [saved, setSaved] = useState(JSON.stringify([name, number, fields]))
  const [proposals, setProposals] = useState(proposed)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [numbering, setNumbering] = useState({
    prefix: detail.defaults['header.project.business_number'] ?? '',
    floor_range: '',
    system_code: '',
    document_type: 'FCV',
  })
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
  const dirty = saved !== JSON.stringify([name, number, fields])
  const leave = useUnsavedNavigationGuard(dirty)
  const value = (key: string) => fields[key] ?? detail.defaults[key] ?? ''
  const trailing = Number(number.normalize('NFKC').match(/(\d+)$/)?.[1])
  const original = Number(detail.document_number.match(/(\d+)$/)?.[1])
  const highNumber =
    Number.isSafeInteger(trailing) && trailing > original + 100

  function update(key: string, next: string) {
    setFields((current) => ({ ...current, [key]: next }))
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
      setFieldError('')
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
          {
            ...(detail.defaults['header.report.date']
              ? {
                  'header.report.date': value('header.report.date'),
                }
              : {}),
            ...fields,
          },
        )
        setRevision(response.form_revision)
        setSaved(JSON.stringify([name, number, fields]))
        if (generateAfter) await api.regenerateReport(projectId, detail.id)
        const updated = await api.getReport(projectId, detail.id)
        if (!active.current) return
        leave.allowNavigation(() =>
          goSelect ? onSelect(updated) : onSaved(updated, generateAfter),
        )
      } catch (caught: unknown) {
        if (
          caught instanceof HttpError &&
          caught.code === 'report.document_number_conflict'
        ) {
          setFieldError(
            '這個專案已經用了這個文件編號。全半形與大小寫視為相同，請換一個。',
          )
        } else if (caught instanceof HttpError && caught.status === 409) {
          setError(
            '表單或來源資料已被修改。你填的內容仍保留；請另開此報告比對最新資料後重新載入。',
          )
        } else if (generateAfter) {
          const failure = describeGenerationError(caught, photoLabels([]))
          setError([failure.message, ...failure.photos].join('；'))
        } else setError(httpErrorMessage(caught))
      } finally {
        setBusy(false)
      }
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
              if (key === 'name') setName(proposals[key])
              else update(key, proposals[key])
              setProposals((current) => {
                const next = { ...current }
                delete next[key]
                return next
              })
            }}
          >
            套用新預設
          </button>
          <button
            type="button"
            onClick={() =>
              setProposals((current) => {
                const next = { ...current }
                delete next[key]
                return next
              })
            }
          >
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
          <p id="report-number-help">
            單份報告可依業主收文習慣修改編號；同專案不能重複。
            核發後編號鎖定，捨棄不讓預設序號倒退。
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
            <details>
              <summary>調整這份報告的編號組成</summary>
              <p>
                空白段落整段省略；系統代碼與文件類型各自配號。套用會立即保存編號。
              </p>
              {(
                [
                  ['prefix', '前綴'],
                  ['floor_range', '樓層範圍'],
                  ['system_code', '系統代碼'],
                  ['document_type', '文件類型'],
                ] as const
              ).map(([key, label]) => (
                <label key={key}>
                  {label}
                  <input
                    value={numbering[key]}
                    maxLength={key === 'document_type' ? 20 : 40}
                    onChange={(event) =>
                      setNumbering((current) => ({
                        ...current,
                        [key]: event.target.value,
                      }))
                    }
                  />
                </label>
              ))}
              <button
                type="button"
                onClick={() =>
                  void guard.run(async () => {
                    setBusy(true)
                    setError('')
                    try {
                      const result = await api.applyDefaultNumber(
                        projectId,
                        detail.id,
                        revision,
                        numbering,
                      )
                      setRevision(result.form_revision)
                      setNumber(result.document_number)
                      setSavedNumber(result.document_number)
                    } catch (caught: unknown) {
                      setError(httpErrorMessage(caught))
                    } finally {
                      setBusy(false)
                    }
                  })
                }
              >
                套用編號組成
              </button>
            </details>
          )}
          <p>
            版次 <strong>{detail.revision_label}</strong>（由系統決定，不能改）
          </p>
        </fieldset>
        <fieldset className="report-panel" disabled={busy}>
          <legend>本報告的專案文字</legend>
          <p>這裡改的字不會改到專案或別份報告；要改專案資料請到「概況」。</p>
          {detail.editable_fields.map((field) => {
            const changed =
              field.key in fields &&
              fields[field.key] !== detail.defaults[field.key]
            return (
              <div className="report-field" key={field.key}>
                <label>
                  {field.label}
                  <input
                    type={field.key === 'header.report.date' ? 'date' : 'text'}
                    maxLength={2000}
                    value={value(field.key)}
                    aria-describedby={`help-${field.key}`}
                    onChange={(event) => update(field.key, event.target.value)}
                  />
                </label>
                {changed && (
                  <div className="report-field-source">
                    <span>已改・只影響這份報告</span>
                    <button
                      type="button"
                      onClick={() =>
                        setFields((current) => {
                          const next = { ...current }
                          delete next[field.key]
                          return next
                        })
                      }
                    >
                      還原{field.label}
                    </button>
                    <p>原本的值：{detail.defaults[field.key] || '未填'}</p>
                  </div>
                )}
                <p id={`help-${field.key}`}>{field.help}</p>
                {changed &&
                  ['header.project.name', 'header.company.client'].includes(
                    field.key,
                  ) && (
                    <p>每份報告都要這樣印的話，請專案管理者修改專案資料。</p>
                  )}
                {proposal(field.key, value(field.key))}
              </div>
            )
          })}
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
          {error && <Notice variant="error">{error}</Notice>}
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
