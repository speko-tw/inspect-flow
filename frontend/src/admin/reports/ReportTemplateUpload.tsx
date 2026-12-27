import { newIdempotencyKey } from '../../field/uploadQueue/idempotencyKey'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'

import { Form, FormSubmitButton } from '../../ui/Form'
import { Notice } from '../../ui/Notice'
import {
  UnsavedLeaveBox,
  useUnsavedNavigationGuard,
} from '../../ui/navigation'
import * as api from './ReportTemplateApi'
import { ReportTemplateFields } from './ReportTemplateFields'
import { ReportTemplateIssues } from './ReportTemplateIssues'

/** RPT-AC06：檢查與匯入分兩步，不把未確認的上傳直接設成使用中。 */
export function ReportTemplateUpload({
  templates,
  templateId,
  onSaved,
}: {
  templates: api.ReportTemplate[]
  templateId?: string
  onSaved: () => Promise<void>
}) {
  const template = templates.find((row) => row.id === templateId)
  const navigate = useNavigate()
  const [name, setName] = useState(template?.name ?? '')
  const [description, setDescription] = useState(template?.description ?? '')
  const [file, setFile] = useState<File | null>(null)
  const [checked, setChecked] = useState<api.TemplateMapping | null>(null)
  const [changeNote, setChangeNote] = useState('')
  const [issues, setIssues] = useState<api.TemplateIssue[]>([])
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [working, setWorking] = useState(false)
  const [uploadRequestId, setUploadRequestId] = useState(() =>
    newIdempotencyKey(),
  )
  const alive = useRef(true)
  const request = useRef<AbortController | null>(null)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      request.current?.abort()
    }
  }, [])

  const fileRef = useRef<HTMLInputElement>(null)
  const leave = useUnsavedNavigationGuard(
    !saved &&
      Boolean(
        file ||
        changeNote ||
        name !== (template?.name ?? '') ||
        description !== (template?.description ?? ''),
      ),
  )
  /** 檢查與儲存共用：有逐項問題就列清單，否則說明單一原因。 */
  function fail(caught: unknown) {
    const found = api.templateIssues(caught)
    setIssues(found)
    if (found.length > 0) setChecked(null)
    else setError(api.templateError(caught))
  }

  const duplicate =
    !templateId && templates.some((row) => row.name.trim() === name.trim())

  async function check() {
    setError('')
    setIssues([])
    if (!file) {
      setError('請先選擇 Word 的 .docx 檔。')
      fileRef.current?.focus()
      return
    }
    if (!file.name.toLowerCase().endsWith('.docx')) {
      setError('請在 Word 另存成 .docx；不能使用 .doc、PDF 或圖片。')
      return
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('檔案超過 10 MB，請壓縮圖片或移除不必要內容後再上傳。')
      return
    }
    request.current = new AbortController()
    try {
      const result = await api.checkTemplate(file, request.current.signal)
      if (alive.current) setChecked(result.mapping)
    } catch (caught) {
      fail(caught)
    }
  }

  async function save() {
    if (!checked || !file) return
    setError('')
    request.current = new AbortController()
    try {
      const result = await api.importTemplate(
        file,
        name.trim(),
        description.trim(),
        templateId,
        uploadRequestId,
        request.current.signal,
        changeNote.trim(),
      )
      if (!alive.current) return
      await onSaved()
      if (!alive.current) return
      setSaved(true)
      leave.allowNavigation(() =>
        navigate(`/templates/report/${result.template_id}`, {
          state: {
            templateNotice: `v${result.version} 已上傳，確認預覽後再啟用。`,
          },
        }),
      )
    } catch (caught) {
      fail(caught)
    }
  }

  return (
    <section>
      <UnsavedLeaveBox guard={leave} />
      <Link
        to={
          templateId ? `/templates/report/${templateId}` : '/templates/report'
        }
      >
        返回{templateId ? '樣板詳情' : '報告樣板'}
      </Link>
      <h1>{template ? `上傳「${template.name}」的新版本` : '上傳新樣板'}</h1>
      <p>使用 Word .docx，最大 10 MB。只放版面與標記，不放真實報告資料。</p>
      <p>
        必要標記：<code>{'{{工程名稱}}'}</code>、<code>{'{{文件編號}}'}</code>
        。簽名欄請保留空白。
      </p>
      <Form
        onSubmit={async () => {
          setWorking(true)
          try {
            await (checked ? save() : check())
          } finally {
            if (alive.current) setWorking(false)
          }
        }}
        error={error}
      >
        <fieldset disabled={working} className="report-template-upload-fields">
          {!templateId && (
            <>
              <label htmlFor="report-template-name">樣板名稱（必填）</label>
              <input
                id="report-template-name"
                value={name}
                required
                maxLength={200}
                onChange={(event) => setName(event.target.value)}
              />
              {duplicate && (
                <Notice variant="info" autoReveal={false}>
                  已有同名樣板，請換個容易辨認的名稱。
                </Notice>
              )}
              <label htmlFor="report-template-description">說明</label>
              <textarea
                id="report-template-description"
                value={description}
                maxLength={2000}
                onChange={(event) => setDescription(event.target.value)}
              />
            </>
          )}
          <label htmlFor="report-template-file">Word 檔（必填）</label>
          <input
            id="report-template-file"
            type="file"
            ref={fileRef}
            accept=".docx"
            required
            onChange={(event) => {
              setUploadRequestId(newIdempotencyKey())
              setFile(event.target.files?.[0] ?? null)
              setChecked(null)
              setIssues([])
              setError('')
            }}
          />
          {templateId && (
            <>
              <label htmlFor="report-template-note">
                這版改了什麼（選填）
              </label>
              <textarea
                id="report-template-note"
                value={changeNote}
                maxLength={500}
                aria-describedby="report-template-note-help"
                onChange={(event) => setChangeNote(event.target.value)}
              />
              <p className="field-hint" id="report-template-note-help">
                例如「簽名欄改成三格」。會顯示在版本清單，之後要換回舊版時方便辨認。
              </p>
            </>
          )}
          {issues.length > 0 && <ReportTemplateIssues issues={issues} />}
          {checked && (
            <>
              <Notice>
                檢查通過。儲存後可用合成資料預覽，再決定是否啟用。
              </Notice>
              <ReportTemplateFields mapping={checked} />
            </>
          )}
          <div className="report-template-actions">
            <FormSubmitButton
              className="btn-primary"
              disabled={!templateId && (!name.trim() || duplicate)}
            >
              {checked ? '儲存這個版本' : '上傳並檢查'}
            </FormSubmitButton>
            {checked && (
              <button type="button" onClick={() => setChecked(null)}>
                重新檢查
              </button>
            )}
          </div>
        </fieldset>
      </Form>
    </section>
  )
}
