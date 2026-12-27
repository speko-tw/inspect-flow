import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'

import { HttpError } from '../../http'
import { Notice } from '../../ui/Notice'
import {
  useUnsavedNavigationGuard,
  UnsavedLeaveBox,
} from '../../ui/navigation'
import { blockImeEnter, useSubmitGuard } from '../../ui/submitGuard'
import * as api from './api'
import { GenerationFailureNotice } from './GenerationFailureNotice'
import { describeReportError } from './errors'
import { hasSpotCheckItems, SPOT_CHECK_LAYOUT_NOTE } from './format'
import { describeGenerationError, type GenerationFailure } from './generation'
import { OmittedNonconforming } from './OmittedNonconforming'
import { NumberingComposer } from './NumberingComposer'
import { ReportFieldInput } from './ReportFieldInputs'
import { ReportCoverage } from './ReportCoverage'
import { ReportSteps } from './ReportSteps'
import {
  changedRoles,
  CompanyRolesCard,
  initialRoleEdits,
  OptionalPagesCard,
  TemplateCard,
  type RoleEdits,
} from './ReportConfirmCards'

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
  onBack,
  onSelect,
  onSaved,
  onReload,
  onCoverageSaved,
}: {
  detail: api.ReportDetail
  projectId: string
  onBack: () => void
  onSelect: (detail: api.ReportDetail) => void
  onSaved: (detail: api.ReportDetail, generateAfter: boolean) => void
  /** 別的分頁已改過報告時，重新載入最新內容。 */
  onReload: () => void
  /** 「本報告收錄」存好後，換成最新的報告資料（表單版次已前進）。 */
  onCoverageSaved: (detail: api.ReportDetail) => void
}) {
  const [name, setName] = useState(detail.name ?? detail.default_name ?? '')
  const [number, setNumber] = useState(detail.document_number)
  const [fields, setFields] = useState(detail.text_fields)
  const [pages, setPages] = useState<string[]>(detail.optional_pages ?? [])
  const [savedPages, setSavedPages] = useState<string[]>(
    detail.optional_pages ?? [],
  )
  const [roles, setRoles] = useState<RoleEdits>(() =>
    initialRoleEdits(detail.company_roles),
  )
  const [savedRoles, setSavedRoles] = useState<RoleEdits>(() =>
    initialRoleEdits(detail.company_roles),
  )
  // 預設樣板失效改用內建時，建立報告的頁面會把提示帶過來。
  const location = useLocation()
  const templateFallback = Boolean(
    (location.state as { templateFallback?: boolean } | null)
      ?.templateFallback,
  )
  const [revision, setRevision] = useState(detail.form_revision)
  const [savedNumber, setSavedNumber] = useState(detail.document_number)
  const [savedForm, setSavedForm] = useState(JSON.stringify([name, fields]))
  // 新預設名稱的提示來自詳情；選「保留」已存進報告，這裡只管這個畫面。
  const [keptName, setKeptName] = useState(false)
  const [keepError, setKeepError] = useState('')
  const [busy, setBusy] = useState(false)
  // 「本報告收錄」還有沒存的改動時，先存那邊，才不會被這邊的儲存蓋掉。
  const [coverageDirty, setCoverageDirty] = useState(false)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const [failure, setFailure] = useState<GenerationFailure | null>(null)
  const [fieldError, setFieldError] = useState('')
  // RPT-R10：和別份結尾的代碼、類型、流水號相同；只提醒，不擋儲存。
  const [sameSerial, setSameSerial] = useState('')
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
    savedForm !== JSON.stringify([name, fields]) ||
    number !== savedNumber ||
    JSON.stringify(pages) !== JSON.stringify(savedPages) ||
    changedRoles(savedRoles, roles).length > 0
  const leave = useUnsavedNavigationGuard(dirty)
  const value = (key: string) => fields[key] ?? detail.defaults[key] ?? ''
  const trailing = Number(number.normalize('NFKC').match(/(\d+)$/)?.[1])
  // RPT-R10：和已儲存的編號比，只在使用者自己改大時提醒；系統接續
  // 較大的起始號碼（例如 150 後配到 151）不是打錯，不提示。
  const savedTrailing = Number(savedNumber.match(/(\d+)$/)?.[1])
  const highNumber =
    Number.isSafeInteger(trailing) && trailing > savedTrailing + 100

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
        const roleChanges = changedRoles(savedRoles, roles)
        const pagesChanged =
          JSON.stringify(pages) !== JSON.stringify(savedPages)
        // 都沒改就不帶這兩個欄位，舊後端也不會因此拒絕。
        const extras =
          pagesChanged || roleChanges.length > 0
            ? {
                ...(pagesChanged ? { optional_pages: pages } : {}),
                ...(roleChanges.length > 0
                  ? { company_roles: roleChanges }
                  : {}),
              }
            : undefined
        const response = await api.saveReportForm(
          projectId,
          detail.id,
          currentRevision,
          name,
          cleanFields(fields),
          ...(extras ? [extras] : []),
        )
        setRevision(response.form_revision)
        setSavedForm(JSON.stringify([name, fields]))
        setSavedPages(pages)
        setSavedRoles(roles)
        stage = 'generate'
        if (generateAfter) await api.regenerateReport(projectId, detail.id)
        const updated = await api.getReport(projectId, detail.id)
        if (!active.current) return
        leave.allowNavigation(() =>
          goSelect ? onSelect(updated) : onSaved(updated, generateAfter),
        )
      } catch (caught: unknown) {
        if (stage === 'generate') {
          setFailure(describeGenerationError(caught))
        } else if (
          caught instanceof HttpError &&
          caught.code === 'report.document_number_conflict'
        ) {
          setFieldError(
            '這個專案已經用了這個文件編號。全半形與大小寫視為相同，請換一個。',
          )
        } else if (
          caught instanceof HttpError &&
          caught.code === 'report.document_number_too_long'
        ) {
          setFieldError(describeReportError(caught, 'save').message)
        } else {
          // 依後端專用錯誤碼說明原因與下一步，不再只看狀態碼。
          const view = describeReportError(caught, 'save')
          setError(view.message)
          setConflict(view.reload)
        }
      } finally {
        setBusy(false)
      }
    })
  }

  const suggested = detail.name_proposal
  const showProposal =
    Boolean(suggested) && !keptName && name !== suggested && !busy

  /** 選「保留」：先存進報告，之後重新整理或接續都不會再問。 */
  async function keepName() {
    setKeepError('')
    try {
      await api.keepDefaultName(projectId, detail.id, revision)
      setKeptName(true)
    } catch (caught: unknown) {
      const view = describeReportError(caught, 'keep')
      setKeepError(view.message)
      setConflict(view.reload)
    }
  }

  return (
    <section className="report-workspace">
      <ReportSteps step={2} />
      <header className="report-titlebar">
        <div>
          <h2>確認資料</h2>
          <p>
            已選 {detail.coverage.length}{' '}
            張，名稱與編號已自動帶好；按「產生報告」，要改再改。預設值來自專案與挑選範圍，改動只影響這份報告。
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => (dirty ? void save(false, true) : onSelect(detail))}
        >
          ← 返回上一步
        </button>
      </header>
      {templateFallback && (
        <Notice variant="info" autoReveal={false}>
          專案預設的報告樣板已停用或失效，這份改用系統內建樣板；
          要換回，請到「報告設定」重新選預設樣板。
        </Notice>
      )}
      {hasSpotCheckItems(detail.coverage) && (
        <Notice variant="info" autoReveal={false}>
          {SPOT_CHECK_LAYOUT_NOTE}
        </Notice>
      )}
      <div className="report-confirm-layout">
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
            {showProposal && (
              <Notice variant="info" autoReveal={false}>
                <p>挑選範圍已改，新預設名稱是「{suggested}」，要套用嗎？</p>
                <div className="report-actions">
                  <button type="button" onClick={() => setName(suggested!)}>
                    套用新預設
                  </button>
                  <button type="button" onClick={() => void keepName()}>
                    保留目前填寫
                  </button>
                </div>
              </Notice>
            )}
            {keepError && (
              <Notice variant="error" autoReveal={false}>
                <p>{keepError}</p>
                {conflict && (
                  <button type="button" onClick={onReload}>
                    載入最新內容
                  </button>
                )}
              </Notice>
            )}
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
                    documentNumberKey(number) ===
                    documentNumberKey(savedNumber)
                  )
                    return
                  void api
                    .checkDocumentNumber(projectId, detail.id, number)
                    .then((result) => {
                      if (version !== numberProbe.current) return
                      if (result.conflict) {
                        setFieldError(
                          `這個專案已用了「${result.document_number}」，請換一個編號。`,
                        )
                      }
                      setSameSerial(result.same_serial_number ?? '')
                    })
                    .catch(() => {
                      /* 儲存仍由伺服器完整覆核。 */
                    })
                }}
                onChange={(event) => {
                  setNumber(event.target.value)
                  numberProbe.current += 1
                  setFieldError('')
                  setSameSerial('')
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
            {sameSerial && (
              <Notice variant="info">
                {`流水號和「${sameSerial}」相同，請確認沒有重號。` +
                  '確定要用可以直接儲存。'}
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
                onReload={onReload}
                onApplied={(result) => {
                  setRevision(result.form_revision)
                  setNumber(result.document_number)
                  setSavedNumber(result.document_number)
                  setSameSerial('')
                }}
              />
            )}
            <p>
              版次 <strong>{detail.revision_label}</strong>
              （由系統決定，不能改）
            </p>
          </fieldset>
          <CompanyRolesCard
            projectId={projectId}
            roles={detail.company_roles ?? []}
            edits={roles}
            onChange={setRoles}
            disabled={busy}
          />
          <OptionalPagesCard
            value={pages}
            onChange={setPages}
            customTemplate={
              Boolean(detail.template_name) && !detail.template_is_builtin
            }
            disabled={busy}
          />
          <TemplateCard
            name={detail.template_name}
            version={detail.template_version}
            builtin={Boolean(detail.template_is_builtin)}
          />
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
            <OmittedNonconforming issues={detail.selection_issues} />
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
                className="btn-primary"
                type="submit"
                disabled={busy || coverageDirty}
                aria-busy={busy}
                aria-describedby={
                  coverageDirty ? 'report-coverage-note' : undefined
                }
              >
                {busy ? '處理中…' : '產生報告'}
              </button>
              <button
                type="button"
                disabled={busy}
                aria-busy={busy}
                onClick={() => void save(false)}
              >
                儲存草稿
              </button>
              <button type="button" disabled={busy} onClick={onBack}>
                取消
              </button>
            </div>
          </div>
        </form>
        <ReportCoverage
          projectId={projectId}
          detail={detail}
          blockedReason={
            dirty
              ? '表單有還沒存的修改，請先按「儲存草稿」再調整收錄內容。'
              : undefined
          }
          onDirtyChange={setCoverageDirty}
          onReload={onReload}
          onSaved={onCoverageSaved}
        />
      </div>
      <UnsavedLeaveBox guard={leave} />
    </section>
  )
}
