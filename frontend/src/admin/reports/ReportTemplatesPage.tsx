import { useCallback, useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router'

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
    const { items } = await api.listTemplates()
    setTemplates(items)
    setError('')
  }, [])
  useEffect(() => {
    let alive = true
    api
      .listTemplates()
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
            <Link to="/templates/report">返回報告樣板</Link>
          </section>
        ) : upload ? (
          canManage ? (
            <ReportTemplateUpload
              key={pathname}
              templates={templates}
              onSaved={reload}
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
              <Link to="/templates/report">返回報告樣板</Link>
            </section>
          )
        ) : (
          <section>
            <header className="report-template-heading">
              <div>
                <h1>報告樣板</h1>
                <p>建立報告時可選這裡啟用中的版本。</p>
              </div>
              {canManage && (
                <Link className="btn-primary" to="/templates/report/new">
                  上傳新樣板
                </Link>
              )}
            </header>
            {!canManage && (
              <Notice variant="info" autoReveal={false}>
                你可以查看；上傳、改名、啟用與移除需要範本管理權。
              </Notice>
            )}
            <label htmlFor="template-search">搜尋名稱或說明</label>
            <input
              id="template-search"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <ul className="report-template-list">
              {templates
                .filter((row) =>
                  `${row.name} ${row.description}`
                    .toLocaleLowerCase()
                    .includes(search.trim().toLocaleLowerCase()),
                )
                .map((row) => (
                  <li key={row.id}>
                    <h2>
                      <Link to={`/templates/report/${row.id}`}>
                        {row.name}
                      </Link>
                    </h2>
                    {row.is_builtin && <p>系統內建報告樣板</p>}
                    <p>{row.description || '尚未填寫說明'}</p>
                    <dl className="report-template-facts">
                      <div>
                        <dt>使用中的版本</dt>
                        <dd>
                          {row.active_version
                            ? `v${row.active_version}`
                            : '尚未啟用'}
                        </dd>
                      </div>
                      {row.active_version && api.templateUsage(row) && (
                        <div>
                          <dt>使用這版的報告</dt>
                          <dd>{api.templateUsage(row)}</dd>
                        </div>
                      )}
                      <div>
                        <dt>最後更新</dt>
                        <dd>{api.templateDate(row.updated_at)}</dd>
                      </div>
                    </dl>
                  </li>
                ))}
            </ul>
            {templates.length === 0 && (
              <p>還沒有報告樣板。上傳 Word 檔開始建立。</p>
            )}
            {templates.length > 0 &&
              !templates.some((row) =>
                `${row.name} ${row.description}`
                  .toLocaleLowerCase()
                  .includes(search.trim().toLocaleLowerCase()),
              ) && <p>找不到符合的樣板，請換個名稱或清除搜尋。</p>}
            <ReportTemplateCatalog />
          </section>
        ))}
    </div>
  )
}
