import { newIdempotencyKey } from '../../field/uploadQueue/idempotencyKey'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'

import { BottomBar, Button, Card, FormField, Input } from '../../components'
import { PageHeader } from '../../components/PageHeader'
import { BackLink } from '../../layout/BackLink'
import { HttpTimeoutError } from '../../http'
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
  const [uncertain, setUncertain] = useState(false)
  const [checkingResult, setCheckingResult] = useState(false)
  const [verification, setVerification] = useState('')
  const [verificationVariant, setVerificationVariant] = useState<
    'info' | 'success' | 'error'
  >('info')
  const [canReconfirm, setCanReconfirm] = useState(false)
  const [reviewId, setReviewId] = useState<string | null>(null)
  const [writeReceipt, setWriteReceipt] = useState<{
    templateId: string
    versionId: string
    version: number
  } | null>(null)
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
  function fail(caught: unknown, checking = false) {
    if (caught instanceof HttpTimeoutError) {
      if (checking) {
        setError('檢查逾時，尚未送出儲存。請重新檢查。')
      } else {
        setUncertain(true)
        setError('還不確定這個版本是否已儲存，請勿重送。')
      }
      return
    }
    const found = api.templateIssues(caught)
    setIssues(found)
    if (found.length > 0) setChecked(null)
    else setError(api.templateError(caught))
  }

  const duplicate =
    !templateId && templates.some((row) => row.name.trim() === name.trim())

  function changeUploadContent() {
    setUploadRequestId(newIdempotencyKey())
    setSaved(false)
    setWriteReceipt(null)
    setReviewId(null)
    setVerification('')
    setCanReconfirm(false)
  }

  async function check() {
    if (uncertain) return
    setError('')
    setVerification('')
    setCanReconfirm(false)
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
      fail(caught, true)
    }
  }

  async function save() {
    if (!checked || !file || uncertain) return
    setError('')
    let imported = false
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
      imported = true
      setSaved(true)
      setReviewId(result.template_id)
      setWriteReceipt({
        templateId: result.template_id,
        versionId: result.version_id,
        version: result.version,
      })
      await onSaved()
      if (!alive.current) return
      leave.allowNavigation(() =>
        navigate(`/templates/report/${result.template_id}`, {
          state: {
            templateNotice: `v${result.version} 已上傳，確認預覽後再啟用。`,
          },
        }),
      )
    } catch (caught) {
      if (imported) {
        setUncertain(true)
        setError('版本已儲存，但尚未讀回最新清單。請重新確認，不要再次送出。')
      } else fail(caught)
    }
  }

  async function confirmResult() {
    if (checkingResult) return
    setCheckingResult(true)
    try {
      const { items } = await api.listTemplates(
        undefined,
        api.TEMPLATE_TIMEOUT_MS,
      )
      const targetId = writeReceipt?.templateId ?? templateId
      const current = items.find((row) =>
        targetId ? row.id === targetId : row.name.trim() === name.trim(),
      )
      if (!current) {
        setUncertain(false)
        setReviewId(null)
        if (writeReceipt) {
          setSaved(true)
          setError('')
          setCanReconfirm(true)
          setVerificationVariant('info')
          setVerification(
            `v${writeReceipt.version} 已收到儲存成功回覆，但目前清單尚未讀回。` +
              '請稍後重新確認。',
          )
        } else if (templateId) {
          setError('')
          setCanReconfirm(false)
          setVerification('這份樣板已不存在，請返回報告樣板清單。')
        } else {
          setError('')
          setVerificationVariant('info')
          setCanReconfirm(true)
          setVerification(
            '目前尚未讀回這份樣板，無法確認剛才是否儲存；' +
              '可重新確認或手動重試。',
          )
        }
        return
      }
      const { items: versions } = await api.listVersions(
        current.id,
        undefined,
        api.TEMPLATE_TIMEOUT_MS,
      )
      if (!alive.current) return
      setReviewId(current.id)
      setUncertain(false)
      setError('')
      const receiptVersion = writeReceipt
        ? versions.find((version) => version.id === writeReceipt.versionId)
        : undefined
      if (receiptVersion && writeReceipt) {
        setSaved(true)
        setCanReconfirm(false)
        setVerificationVariant('success')
        setVerification(`v${writeReceipt.version} 已上傳，確認預覽後再啟用。`)
      } else if (writeReceipt) {
        setSaved(true)
        setCanReconfirm(true)
        setVerificationVariant('info')
        setVerification(
          `已收到 v${writeReceipt.version} 儲存成功回覆，但目前版本清單尚未讀回該版。` +
            '請稍後重新確認。',
        )
      } else {
        setCanReconfirm(true)
        setVerificationVariant('info')
        setVerification(
          '已讀回目前版本，無法確認是否為剛才儲存；' + '可查看後手動重試。',
        )
      }
    } catch (caught) {
      if (alive.current) {
        setVerificationVariant('error')
        setCanReconfirm(false)
        setVerification(api.templateError(caught))
      }
    } finally {
      if (alive.current) setCheckingResult(false)
    }
  }

  return (
    <section className="report-template-upload">
      <UnsavedLeaveBox guard={leave} />
      <BackLink
        to={
          templateId ? `/templates/report/${templateId}` : '/templates/report'
        }
      >
        返回{templateId ? '樣板詳情' : '報告樣板'}
      </BackLink>
      <PageHeader
        title={template ? `上傳「${template.name}」的新版本` : '上傳新樣板'}
        description="使用 Word .docx，最大 10 MB。只放版面與標記，不放真實報告資料。"
      />
      <p className="text-note">
        必要標記：<code>{'{{工程名稱}}'}</code>、<code>{'{{文件編號}}'}</code>
        。簽名欄請保留空白。
      </p>
      <Card data-report-template-card>
        <Form
          onSubmit={async () => {
            if (uncertain) return
            setWorking(true)
            try {
              await (checked ? save() : check())
            } finally {
              if (alive.current) setWorking(false)
            }
          }}
          error={error}
        >
          {(uncertain || canReconfirm) && (
            <Button
              type="button"
              variant="primary"
              disabled={checkingResult}
              onClick={() => void confirmResult()}
            >
              重新確認
            </Button>
          )}
          {verification && (
            <Notice variant={verificationVariant}>{verification}</Notice>
          )}
          <fieldset
            disabled={working || uncertain}
            className="report-template-upload-fields"
          >
            {!templateId && (
              <>
                <FormField label="樣板名稱（必填）" id="report-template-name">
                  {(control) => (
                    <Input
                      {...control}
                      value={name}
                      required
                      maxLength={200}
                      onChange={(event) => {
                        changeUploadContent()
                        setName(event.target.value)
                      }}
                    />
                  )}
                </FormField>
                {duplicate && (
                  <Notice variant="info" autoReveal={false}>
                    已有同名樣板，請換個容易辨認的名稱。
                  </Notice>
                )}
                <FormField label="說明" id="report-template-description">
                  {(control) => (
                    <textarea
                      {...control}
                      value={description}
                      maxLength={2000}
                      onChange={(event) => {
                        changeUploadContent()
                        setDescription(event.target.value)
                      }}
                    />
                  )}
                </FormField>
              </>
            )}
            <FormField label="Word 檔（必填）" id="report-template-file">
              {(control) => (
                <input
                  {...control}
                  type="file"
                  ref={fileRef}
                  accept=".docx"
                  required
                  onChange={(event) => {
                    changeUploadContent()
                    setFile(event.target.files?.[0] ?? null)
                    setChecked(null)
                    setIssues([])
                    setError('')
                  }}
                />
              )}
            </FormField>
            {templateId && (
              <>
                <FormField
                  label="這版改了什麼（選填）"
                  id="report-template-note"
                  description="例如「簽名欄改成三格」。會顯示在版本清單，之後要換回舊版時方便辨認。"
                >
                  {(control) => (
                    <textarea
                      {...control}
                      value={changeNote}
                      maxLength={500}
                      onChange={(event) => {
                        changeUploadContent()
                        setChangeNote(event.target.value)
                      }}
                    />
                  )}
                </FormField>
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
            <BottomBar desktopSticky className="report-template-form-actions">
              {checked && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setChecked(null)}
                >
                  重新檢查
                </Button>
              )}
              <FormSubmitButton
                className={uncertain ? 'btn-secondary' : 'btn-primary'}
                disabled={
                  uncertain ||
                  (saved && writeReceipt !== null) ||
                  (!templateId && (!name.trim() || duplicate))
                }
              >
                {checked ? '儲存這個版本' : '上傳並檢查'}
              </FormSubmitButton>
            </BottomBar>
          </fieldset>

          {reviewId && (uncertain || verification) && (
            <Link
              className="btn btn-secondary"
              to={`/templates/report/${reviewId}`}
            >
              查看目前版本
            </Link>
          )}
        </Form>
      </Card>
    </section>
  )
}
