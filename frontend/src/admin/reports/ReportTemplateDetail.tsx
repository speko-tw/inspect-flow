import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'

import { ConfirmBox } from '../../ui/ConfirmBox'
import { Notice } from '../../ui/Notice'
import { revealElement } from '../../ui/reveal'
import { HttpError } from '../../http'
import * as api from './ReportTemplateApi'
import { ReportTemplateFields } from './ReportTemplateFields'
import { ReportTemplateMetadata } from './ReportTemplateMetadata'
import { ReportTemplatePreview } from './ReportTemplatePreview'

type PendingAction = {
  kind: 'activate' | 'remove'
  version: api.TemplateVersion
  impact?: api.RemovalImpact
}

function actionText(action: PendingAction, confirm = false) {
  const verb = action.kind === 'remove' ? '移除' : '啟用'
  return `${confirm ? '確認' : ''}${verb} v${action.version.version}`
}

/** RPT-AC06／AC22：詳情先說明影響，再明確啟用或不可復原地移除版本。 */
export function ReportTemplateDetail({
  template,
  templates,
  canManage,
  onChanged,
}: {
  template: api.ReportTemplate
  templates: api.ReportTemplate[]
  canManage: boolean
  onChanged: () => Promise<void>
}) {
  const location = useLocation()
  const [versions, setVersions] = useState<api.TemplateVersion[] | null>(null)
  const [pending, setPending] = useState<PendingAction | null>(null)
  const [error, setError] = useState('')
  const [actionVersionId, setActionVersionId] = useState<string | null>(null)
  const [notice, setNotice] = useState(
    (location.state as { templateNotice?: string } | null)?.templateNotice ??
      '',
  )
  const [noticeVersionId, setNoticeVersionId] = useState<string | null>(null)
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [settledPreviewId, setSettledPreviewId] = useState<string | null>(null)
  const [loadingImpact, setLoadingImpact] = useState(false)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    api
      .listVersions(template.id, controller.signal)
      .then(({ items }) => {
        if (!controller.signal.aborted) setVersions(items)
      })
      .catch((caught) => {
        if (!controller.signal.aborted) setError(api.templateError(caught))
      })
    return () => controller.abort()
  }, [template.id, reload])

  async function remove(version: api.TemplateVersion) {
    if (loadingImpact) return
    setLoadingImpact(true)
    setActionVersionId(version.id)
    setError('')
    setNotice('')
    try {
      const impact = await api.getRemovalImpact(template.id, version.id)
      setPending({ kind: 'remove', version, impact })
    } catch (caught) {
      setError(api.templateError(caught))
    } finally {
      setLoadingImpact(false)
    }
  }

  async function confirm() {
    if (!pending) return
    setError('')
    try {
      if (pending.kind === 'remove') {
        await api.removeTemplateVersion(
          template.id,
          pending.version.id,
          pending.impact,
        )
        setNotice(`v${pending.version.version} 已移除。已核發報告不受影響。`)
        setPreviewId(null)
      } else {
        await api.activateTemplate(template.id, pending.version.id)
        setNotice(`v${pending.version.version} 已啟用，之後建立報告就能選用。`)
      }
      setNoticeVersionId(pending.version.id)
      setPending(null)
      setReload((value) => value + 1)
      await onChanged()
    } catch (caught) {
      if (
        caught instanceof HttpError &&
        (caught.details as { code?: string } | undefined)?.code ===
          'TEMPLATE_VERSION_IMPACT_CHANGED'
      ) {
        setPending(null)
        setReload((value) => value + 1)
        setError('影響範圍已改變，請再按一次「移除」重新確認。')
      } else setError(api.templateError(caught))
    }
  }

  // 內建樣板裡系統最後帶來的版面；選回它就恢復跟著系統更新。
  const latestSystem = versions
    ?.filter((version) => version.is_system && !version.removed_at)
    .at(-1)

  return (
    <section>
      <Link to="/templates/report">返回報告樣板</Link>
      <header className="report-template-heading">
        <div>
          <h1>{template.name}</h1>
          <p>{template.description || '尚未填寫說明'}</p>
        </div>
        {canManage && (
          <Link
            className="btn-primary"
            to={`/templates/report/${template.id}/upload`}
          >
            上傳新版本
          </Link>
        )}
      </header>
      {canManage ? (
        <ReportTemplateMetadata
          key={
            template.metadata_revision ?? template.name + template.description
          }
          template={template}
          templates={templates}
          onReload={onChanged}
          onSaved={async () => {
            await onChanged()
            setNoticeVersionId(null)
            setNotice('名稱與說明已儲存。')
          }}
        />
      ) : (
        <Notice variant="info" autoReveal={false}>
          你可以查看樣板；上傳、改名、啟用及移除需要範本管理權。
        </Notice>
      )}
      <p>每版上傳後內容固定。啟用別版只影響新報告，已做好的報告仍保留原版。</p>
      {template.is_builtin && (
        <p>
          {template.follows_system === false
            ? '目前固定用你們自己選的版本，系統更新內建版面時不會自動更換。' +
              (latestSystem
                ? `想恢復自動更換，請啟用 v${latestSystem.version}。`
                : '')
            : '目前跟著系統更新：系統帶來新的內建版面時，' +
              '之後新建立的報告會自動改用新版面。'}
        </p>
      )}
      {notice && !noticeVersionId && <Notice>{notice}</Notice>}
      {!pending && error && !actionVersionId && (
        <Notice variant="error">{error}</Notice>
      )}
      {!versions && !error && (
        <Notice variant="info" autoReveal={false}>
          載入版本中…
        </Notice>
      )}
      {versions && (
        <section aria-label="樣板版本" className="report-template-versions">
          <h2>版本</h2>
          {[...versions].reverse().map((version) => (
            <article key={version.id}>
              <h3>
                v{version.version}・
                {version.removed_at
                  ? '已移除'
                  : version.active
                    ? '使用中'
                    : '未使用'}
              </h3>
              <VersionFacts version={version} />
              {notice && noticeVersionId === version.id && (
                <Notice>{notice}</Notice>
              )}
              {!pending && error && actionVersionId === version.id && (
                <Notice variant="error">{error}</Notice>
              )}

              {version.removed_at ? (
                <p>保留版次紀錄，Word 檔已移除，不能復原。</p>
              ) : (
                <>
                  <div className="report-template-actions">
                    <button
                      type="button"
                      aria-expanded={previewId === version.id}
                      aria-busy={
                        previewId === version.id &&
                        settledPreviewId !== version.id
                      }
                      onClick={() => {
                        setSettledPreviewId(null)
                        setPreviewId((current) =>
                          current === version.id ? null : version.id,
                        )
                      }}
                    >
                      {previewId !== version.id
                        ? `預覽 v${version.version}`
                        : settledPreviewId === version.id
                          ? `收起 v${version.version} 預覽`
                          : `試印 v${version.version} 中…`}
                    </button>
                    <a
                      href={api.templateFileUrl(template.id, version.id)}
                      download={`${template.name}_v${version.version}.docx`}
                    >
                      下載 Word 檔 v{version.version}
                    </a>
                    {canManage && !version.active && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setError('')
                            setNotice('')
                            setPending({ kind: 'activate', version })
                          }}
                        >
                          啟用 v{version.version}
                        </button>
                        <button
                          type="button"
                          className="btn-danger-outline"
                          disabled={loadingImpact}
                          onClick={() => void remove(version)}
                        >
                          移除 v{version.version}
                        </button>
                      </>
                    )}
                  </div>
                  {version.active && canManage && (
                    <p className="muted-text">
                      使用中的版本不能移除；請先啟用別的版本。
                    </p>
                  )}
                </>
              )}
              {previewId === version.id && !version.removed_at && (
                <PreviewPanel
                  templateId={template.id}
                  version={version}
                  onSettled={setSettledPreviewId}
                />
              )}
              {pending?.version.id === version.id && (
                <ConfirmBox
                  title={`${actionText(pending)}？`}
                  confirmLabel={actionText(pending, true)}
                  onCancel={() => {
                    setPending(null)
                    setError('')
                  }}
                  onConfirm={confirm}
                  variant={pending.kind === 'remove' ? 'danger' : 'neutral'}
                >
                  {pending.kind === 'remove' ? (
                    <>
                      {(pending.impact?.pending_report_count ?? 0) > 0 ? (
                        <p>
                          還沒核發的 {pending.impact?.pending_report_count}{' '}
                          份報告會改用使用中的 v
                          {pending.impact?.replacement_version}
                          ，並需要重新產生。
                        </p>
                      ) : (
                        <p>沒有未核發報告需要換版。</p>
                      )}
                      <p>
                        已核發的正式檔與快照不受影響。之後更正報告時，採用當時使用中的樣板。
                      </p>
                      <p>
                        <strong>移除後不能復原，也不保留 Word 檔。</strong>
                      </p>
                      <a
                        href={api.templateFileUrl(
                          template.id,
                          pending.version.id,
                        )}
                        download={
                          `${template.name}_v` +
                          `${pending.version.version}.docx`
                        }
                      >
                        移除前先下載 Word 檔
                      </a>
                    </>
                  ) : (
                    <>
                      <p>之後新建立的報告會用這版；現有報告不會被改動。</p>
                      {template.is_builtin && (
                        <p>
                          {version.id === latestSystem?.id
                            ? '這是系統最新的內建版面。之後系統更新版面時，會自動改用新的。'
                            : '之後系統更新內建版面時，不會自動更換，會一直用這版。'}
                        </p>
                      )}
                    </>
                  )}
                  {error && <Notice variant="error">{error}</Notice>}
                </ConfirmBox>
              )}
            </article>
          ))}
        </section>
      )}
      {loadingImpact && (
        <Notice variant="info" autoReveal={false}>
          正在確認影響範圍…
        </Notice>
      )}
    </section>
  )
}

/** 誰在什麼時候上傳、改了什麼、有多少報告在用；移除前靠這些分辨版本。 */
function VersionFacts({ version }: { version: api.TemplateVersion }) {
  const usage = api.templateUsage(version)
  return (
    <dl className="report-template-facts">
      <div>
        <dt>{version.is_system ? '帶入' : '上傳'}</dt>
        <dd>
          {version.created_by_name ?? '—'}・
          {api.templateDate(version.created_at)}
        </dd>
      </div>
      <div>
        <dt>這版改了什麼</dt>
        <dd>
          {version.change_note ||
            (version.version === 1 ? '第一版' : '沒有填寫')}
        </dd>
      </div>
      {usage && (
        <div>
          <dt>使用這版的報告</dt>
          <dd>{usage}</dd>
        </div>
      )}
    </dl>
  )
}

/** 試印結果放在該版本的區塊內，打開時捲入視窗，不必到頁尾去找。 */
function PreviewPanel({
  templateId,
  version,
  onSettled,
}: {
  templateId: string
  version: api.TemplateVersion
  onSettled: (versionId: string) => void
}) {
  const panel = useRef<HTMLElement>(null)
  useEffect(() => revealElement(panel.current, 'start'), [])
  return (
    <section
      aria-label={`v${version.version} 預覽`}
      className="report-template-preview"
      ref={panel}
    >
      <h4>v{version.version} 預覽</h4>
      <p>這是合成示範資料，不是任何專案的報告。</p>
      <ReportTemplatePreview
        templateId={templateId}
        versionId={version.id}
        version={version.version}
        onSettled={onSettled}
      />
      <ReportTemplateFields mapping={version.mapping} />
    </section>
  )
}
