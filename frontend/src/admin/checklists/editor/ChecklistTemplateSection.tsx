import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { canManageTemplateLibrary } from '../../../auth/landing'
import { useCurrentUser } from '../../../auth/useCurrentUser'
import { Button, Card } from '../../../components'
import { type ChecklistOut } from '../../../sheets'
import { ConfirmBox } from '../../../ui/ConfirmBox'
import { Notice } from '../../../ui/Notice'
import * as projectShell from '../../projectHome/ProjectSectionShell'
import {
  saveProjectItemAsTemplate,
  templateErrorMessage,
} from '../../projects/projectTemplatesApi'
import {
  listTemplateCategories,
  listTemplateSystems,
  type TemplateCategory,
  type TemplateSystem,
} from '../../templates/api'
import {
  ProjectSuggestionLink,
  ProposeSuggestion,
} from '../../templates/suggestions'
import {
  listMySuggestions,
  type SuggestionSummary,
} from '../../templates/suggestions/api'
import { SuggestionStatusBadge } from '../../templates/suggestions/SuggestionStatusBadge'
import {
  suggestionPath,
  type SuggestionNavState,
} from '../../templates/suggestions/paths'

/**
 * 檢查表編輯頁的「放進範本庫」區塊（TPL-R09、TPL-R29、TPL-R36）。
 *
 * 有範本管理權的人直接「存成範本」；沒有的人（但可編輯本案檢查表）
 * 「建議加入範本庫」，交由範本管理者審核。兩者都只複製已儲存的內容，
 * 所以畫面上有未儲存的修改時先請使用者存檔。這張表過去提出過的建議
 * 一律列出狀態（審核中、已採用、被退回、已撤回），不必再回清單頁找。
 */
export function ChecklistTemplateSection({
  projectId,
  record,
  canEdit,
  dirty,
}: {
  projectId: string
  record: ChecklistOut
  /** 本人在本專案有「修改檢查表」權限。 */
  canEdit: boolean
  /** 畫面上有還沒儲存的修改。 */
  dirty: boolean
}) {
  const { user } = useCurrentUser()
  const lifecycle = projectShell.useProjectLifecycleState()
  const [refresh, setRefresh] = useState(0)
  const [mine, setMine] = useState<SuggestionSummary[]>([])
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState<SavedState | null>(null)
  const active = lifecycle === 'ACTIVE' && record.is_active
  // TPL-R09：存成範本只看範本管理權；提建議只看本案檢查表編輯權。
  const canSave = active && canManageTemplateLibrary(user)
  const canPropose = active && canEdit && !canSave

  useEffect(() => {
    let live = true
    listMySuggestions({ source_project_id: projectId, limit: 100 })
      .then((page) => {
        if (live)
          setMine(
            page.items.filter((item) => item.source_item_id === record.id),
          )
      })
      .catch(() => {
        // 讀不到狀態不擋操作，只是少列一段。
        if (live) setMine([])
      })
    return () => {
      live = false
    }
  }, [projectId, record.id, refresh])

  // 停用中的表也要讓有權的人看到「要先恢復」的說明，不是憑空少了按鈕。
  const eligible =
    lifecycle === 'ACTIVE' && (canManageTemplateLibrary(user) || canEdit)
  if (!eligible && mine.length === 0 && !saved) return null
  return (
    <section
      aria-labelledby="checklist-template-heading"
      className="checklist-template"
    >
      <Card className="checklist-block">
        <h2 id="checklist-template-heading">放進範本庫</h2>
        {canSave && (
          <p>把這張檢查表存成範本，其他專案就能直接從範本挑來用。</p>
        )}
        {canPropose && (
          <>
            <p>覺得這張表值得讓大家共用？</p>
            <p>送出建議，由範本管理者審核；審核前不會動到範本庫。</p>
          </>
        )}
        {(canSave || canPropose) && dirty && (
          <Notice variant="info">
            <p>畫面上有還沒儲存的修改。</p>
            <p>範本只存已儲存的內容，請先按「儲存檢查表」。</p>
          </Notice>
        )}
        {!record.is_active && lifecycle === 'ACTIVE' && (
          <p className="muted-text">停用的檢查表不能放進範本庫，請先恢復。</p>
        )}
        <div className="checklist-template-actions">
          {canSave &&
            (dirty ? (
              <Button disabled>存成範本</Button>
            ) : (
              <Button
                aria-label={`將「${record.title}」存成範本`}
                onClick={() => {
                  setSaved(null)
                  setSaving(true)
                }}
              >
                存成範本
              </Button>
            ))}
          {canPropose &&
            (dirty ? (
              <Button disabled>建議加入範本庫</Button>
            ) : (
              <ProposeSuggestion
                projectId={projectId}
                itemId={record.id}
                itemTitle={record.title}
                onProposed={() => setRefresh((n) => n + 1)}
              />
            ))}
        </div>
        {canPropose && (
          <p className="field-hint">
            要直接存進範本庫，需要「範本管理權」，請找系統管理員開通。
          </p>
        )}
        {saved && (
          <Notice requestKey={saved.templateId} variant="success">
            已將「{saved.name}」存入「{saved.where}」。{' '}
            <Link
              state={{
                savedTemplateId: saved.templateId,
                savedCategoryId: saved.categoryId,
                savedSystemId: saved.systemId,
              }}
              to="/templates"
            >
              到範本庫查看
            </Link>
          </Notice>
        )}
        {mine.length > 0 && (
          <div className="checklist-template-status">
            <h3>這張檢查表的範本建議</h3>
            <ul>
              {mine.map((item) => (
                <li key={item.id}>
                  <SuggestionStatusBadge status={item.status} />{' '}
                  <Link
                    state={{ origin: 'project' } satisfies SuggestionNavState}
                    to={suggestionPath('mine', item.id)}
                  >
                    {item.title || item.source_item_title}（第{' '}
                    {item.revision_no} 版）
                  </Link>
                  {item.status === 'RETURNED' && item.latest_return && (
                    <span className="muted-text">
                      {' '}
                      退回原因：{item.latest_return.reason}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        {(canSave || canPropose || mine.length > 0) && (
          <ProjectSuggestionLink projectId={projectId} refreshKey={refresh} />
        )}
        {saving && (
          <SaveAsTemplateDialog
            projectId={projectId}
            record={record}
            onCancel={() => setSaving(false)}
            onSaved={(result) => {
              setSaving(false)
              setSaved(result)
            }}
          />
        )}
      </Card>
    </section>
  )
}

type SavedState = {
  name: string
  where: string
  templateId: string
  categoryId: string
  systemId: string
}

/** 選分類、系統與範本名稱；名稱預設用檢查表名稱，同名由後端擋下。 */
function SaveAsTemplateDialog({
  projectId,
  record,
  onCancel,
  onSaved,
}: {
  projectId: string
  record: ChecklistOut
  onCancel: () => void
  onSaved: (result: SavedState) => void
}) {
  const [categories, setCategories] = useState<TemplateCategory[]>([])
  const [systems, setSystems] = useState<TemplateSystem[]>([])
  const [categoryId, setCategoryId] = useState('')
  const [systemId, setSystemId] = useState('')
  const [name, setName] = useState(record.title)
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    listTemplateCategories()
      .then((rows) => {
        if (!live) return
        setCategories(rows)
        setCategoryId(rows[0]?.id ?? '')
      })
      .catch(() => {
        if (live) setLoadError('讀不到範本庫的分類，請稍後再試。')
      })
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    if (!categoryId) return
    let live = true
    listTemplateSystems(categoryId)
      .then((rows) => {
        if (!live) return
        setSystems(rows)
        setSystemId(rows[0]?.id ?? '')
      })
      .catch(() => {
        if (live) setLoadError('讀不到這個分類的系統，請稍後再試。')
      })
    return () => {
      live = false
    }
  }, [categoryId])

  async function submit() {
    const trimmed = name.trim()
    if (!trimmed) {
      setError('請填範本名稱。')
      return
    }
    if (!systemId) {
      setError('請先選一個系統。')
      return
    }
    setBusy(true)
    setError('')
    try {
      const saved = await saveProjectItemAsTemplate(
        projectId,
        record.id,
        systemId,
        trimmed,
      )
      const category = categories.find((item) => item.id === categoryId)
      const system = systems.find((item) => item.id === systemId)
      onSaved({
        name: trimmed,
        where: `${category?.name ?? '範本庫'} / ${system?.name ?? '目標系統'}`,
        templateId: saved.id,
        categoryId,
        systemId,
      })
    } catch (caught) {
      setError(templateErrorMessage(caught, trimmed, 'save'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <ConfirmBox
      asForm
      busy={busy}
      confirmDisabled={!systemId}
      confirmLabel="存成範本"
      headingLevel={3}
      noValidate
      onCancel={onCancel}
      onConfirm={submit}
      title={`將「${record.title}」存成範本`}
    >
      <p>
        複製目前已儲存的檢查項目、標準、實測欄位與照片要求；
        不複製查核結果或照片，也不會改動這張檢查表。
      </p>
      {loadError && <Notice variant="error">{loadError}</Notice>}
      <label htmlFor="save-template-name">
        範本名稱
        <input
          id="save-template-name"
          maxLength={128}
          onChange={(event) => setName(event.target.value)}
          value={name}
        />
      </label>
      <label htmlFor="save-template-category">
        放進哪個分類
        <select
          id="save-template-category"
          onChange={(event) => setCategoryId(event.target.value)}
          value={categoryId}
        >
          {categories.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      <label htmlFor="save-template-system">
        放進哪個系統
        <select
          id="save-template-system"
          onChange={(event) => setSystemId(event.target.value)}
          value={systemId}
        >
          {systems.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      {error && (
        <Notice variant="error" className="field-error">
          {error}
        </Notice>
      )}
    </ConfirmBox>
  )
}
