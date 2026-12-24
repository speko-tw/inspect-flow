import { useState } from 'react'

import { HttpError } from '../../http'
import { Form, FormSubmitButton } from '../../ui/Form'
import { Notice } from '../../ui/Notice'
import {
  UnsavedLeaveBox,
  useUnsavedNavigationGuard,
} from '../../ui/navigation'
import * as api from './ReportTemplateApi'

/** #908：父樣板文字可改，報告已保存的名稱與版次仍由快照呈現。 */
export function ReportTemplateMetadata({
  template,
  templates,
  onSaved,
  onReload,
}: {
  template: api.ReportTemplate
  templates: api.ReportTemplate[]
  onSaved: () => Promise<void>
  /** 別人先改過時，重新讀取最新名稱與說明。 */
  onReload: () => Promise<void>
}) {
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(template.name)
  const [description, setDescription] = useState(template.description ?? '')
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const dirty =
    editing &&
    (name !== template.name || description !== (template.description ?? ''))
  const guard = useUnsavedNavigationGuard(dirty)
  const duplicate = templates.some(
    (row) => row.id !== template.id && row.name.trim() === name.trim(),
  )

  async function save() {
    setError('')
    setConflict(false)
    try {
      await api.updateTemplate(
        template.id,
        name.trim(),
        description.trim(),
        template.metadata_revision ?? 1,
      )
      await onSaved()
      setEditing(false)
    } catch (caught) {
      setConflict(
        caught instanceof HttpError &&
          (caught.details as { code?: string } | undefined)?.code ===
            'TEMPLATE_METADATA_CHANGED',
      )
      setError(api.templateError(caught))
    }
  }

  return (
    <section className="report-template-metadata">
      <UnsavedLeaveBox guard={guard} />
      {editing ? (
        <Form onSubmit={save} error={error}>
          <label htmlFor="edit-template-name">樣板名稱（必填）</label>
          <input
            id="edit-template-name"
            required
            maxLength={200}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <label htmlFor="edit-template-description">說明</label>
          <textarea
            id="edit-template-description"
            maxLength={2000}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
          {duplicate && (
            <Notice variant="info" autoReveal={false}>
              已有同名樣板，請換個容易辨認的名稱。
            </Notice>
          )}
          <p>改名與說明只影響之後的選擇，不會改動已核發報告的紀錄。</p>
          <div className="report-template-actions">
            <FormSubmitButton
              className="btn-primary"
              disabled={!name.trim() || duplicate}
            >
              儲存名稱與說明
            </FormSubmitButton>
            {conflict && (
              <button
                type="button"
                onClick={() =>
                  void onReload().catch((caught) =>
                    setError(api.templateError(caught)),
                  )
                }
              >
                載入最新內容
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setError('')
                setConflict(false)
                setName(template.name)
                setDescription(template.description ?? '')
                setEditing(false)
              }}
            >
              取消編輯
            </button>
          </div>
        </Form>
      ) : (
        <button type="button" onClick={() => setEditing(true)}>
          修改名稱與說明
        </button>
      )}
    </section>
  )
}
