import { useCallback, useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router'

import { Card, EmptyState, FormField, Input, Badge } from '../../components'
import { PageHeader } from '../../components/PageHeader'
import { BackLink } from '../../layout/BackLink'
import { Notice } from '../../ui/Notice'
import * as api from './ReportTemplateApi'
import { ReportTemplateCatalog } from './ReportTemplateCatalog'
import { ReportTemplateDetail } from './ReportTemplateDetail'
import { ReportTemplateUpload } from './ReportTemplateUpload'
import './ReportTemplatesPage.css'

/** #908：範本頁內的報告樣板入口，不讓管理權取得任何專案報告。 */
export default function ReportTemplatesPage({
  canManage = false,
}: {
  canManage?: boolean
}) {
  const { pathname } = useLocation()
  const [templates, setTemplates] = useState<api.ReportTemplate[] | null>(null)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const reload = useCallback(async () => {
    const { items } = await api.listTemplates(
      undefined,
      api.TEMPLATE_TIMEOUT_MS,
    )
    setTemplates(items)
    setError('')
    return items
  }, [])
  useEffect(() => {
    let alive = true
    api
      .listTemplates(undefined, api.TEMPLATE_TIMEOUT_MS)
      .then(({ items }) => {
        if (alive) setTemplates(items)
      })
      .catch((caught) => {
        if (alive) setError(api.templateError(caught))
      })
    return () => {
      alive = false
    }
  }, [])
  const tail = pathname.replace(/^\/templates\/report\/?/, '').split('/')
  const template = templates?.find((row) => row.id === tail[0])
  const upload = tail[0] === 'new' || tail[1] === 'upload'
  return (
    <div className="report-templates-page">
      {!templates && !error && (
        <Notice variant="info" autoReveal={false}>
          載入報告樣板…
        </Notice>
      )}
      {error && (
        <Notice variant="error">
          {error}
          <button
            className="btn btn-secondary"
            type="button"
            onClick={() =>
              void reload().catch((caught) =>
                setError(api.templateError(caught)),
              )
            }
          >
            重新載入
          </button>
        </Notice>
      )}
      {templates &&
        (tail[0] && tail[0] !== 'new' && !template ? (
          <section>
            <h1>找不到這份樣板</h1>
            <BackLink to="/templates/report">返回報告樣板</BackLink>
          </section>
        ) : upload ? (
          canManage ? (
            <ReportTemplateUpload
              key={pathname}
              templates={templates}
              onSaved={async () => {
                await reload()
              }}
              templateId={tail[0] === 'new' ? undefined : tail[0]}
            />
          ) : (
            <Notice variant="info">
              上傳需要範本管理權，請找範本管理者協助。
            </Notice>
          )
        ) : tail[0] ? (
          template ? (
            <ReportTemplateDetail
              key={template.id}
              template={template}
              templates={templates}
              canManage={canManage}
              onChanged={reload}
            />
          ) : (
            <section>
              <h1>找不到這份樣板</h1>
              <BackLink to="/templates/report">返回報告樣板</BackLink>
            </section>
          )
        ) : (
          <section>
            <PageHeader
              title="報告樣板"
              description="建立報告時可選這裡啟用中的版本。"
              action={
                canManage ? (
                  <Link className="btn btn-primary" to="/templates/report/new">
                    上傳新樣板
                  </Link>
                ) : undefined
              }
            />
            {!canManage && (
              <Notice variant="info" autoReveal={false}>
                你可以查看；上傳、改名、啟用與移除需要範本管理權。
              </Notice>
            )}
            <div className="report-template-search">
              <FormField label="搜尋名稱或說明" id="template-search">
                {(control) => (
                  <Input
                    {...control}
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                )}
              </FormField>
            </div>
            <ul className="report-template-list">
              {templates
                .filter((row) =>
                  `${row.name} ${row.description}`
                    .toLocaleLowerCase()
                    .includes(search.trim().toLocaleLowerCase()),
                )
                .map((row) => (
                  <li key={row.id}>
                    <Card data-report-template-card>
                      <h2 className="card-name">
                        <Link
                          className="meta-data"
                          to={`/templates/report/${row.id}`}
                        >
                          <strong className="card-name">{row.name}</strong>
                        </Link>
                      </h2>
                      {row.is_builtin && (
                        <Badge variant="info">系統內建報告樣板</Badge>
                      )}
                      {row.description && (
                        <p className="text-note">{row.description}</p>
                      )}
                      <dl className="report-template-facts">
                        <div>
                          <dt className="text-note">使用中的版本</dt>
                          <dd>
                            <strong>
                              {row.active_version
                                ? `v${row.active_version}`
                                : '尚未啟用'}
                            </strong>
                          </dd>
                        </div>
                        {canManage &&
                          row.active_version &&
                          api.templateUsage(row) && (
                            <div>
                              <dt className="text-note">使用這版的報告</dt>
                              <dd>
                                <strong>{api.templateUsage(row)}</strong>
                              </dd>
                            </div>
                          )}
                        {row.updated_at && (
                          <div>
                            <dt className="text-note">最後更新</dt>
                            <dd>
                              <strong>
                                {api.templateDate(row.updated_at)}
                              </strong>
                            </dd>
                          </div>
                        )}
                      </dl>
                    </Card>
                  </li>
                ))}
            </ul>
            {templates.length === 0 && (
              <EmptyState
                kind="empty"
                subject="報告樣板"
                description={
                  canManage
                    ? '上傳 Word 檔開始建立。'
                    : '目前沒有可查看的報告樣板。'
                }
              />
            )}
            {templates.length > 0 &&
              !templates.some((row) =>
                `${row.name} ${row.description}`
                  .toLocaleLowerCase()
                  .includes(search.trim().toLocaleLowerCase()),
              ) && (
                <EmptyState
                  kind="filtered"
                  subject="樣板"
                  description="請換個名稱或清除搜尋。"
                  action={{ label: '清除搜尋', onClick: () => setSearch('') }}
                />
              )}
            <ReportTemplateCatalog />
          </section>
        ))}
    </div>
  )
}
