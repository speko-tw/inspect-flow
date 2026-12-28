import { useEffect, useState } from 'react'

import { BottomBar, Button, Card, FormField, Input } from '../../components'
import { HttpError, HttpTimeoutError } from '../../http'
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
  writeBlocked = false,
  onEditingChange,
}: {
  template: api.ReportTemplate
  templates: api.ReportTemplate[]
  onSaved: () => Promise<void>
  /** 別人先改過或寫入結果未知時，重新讀取伺服器修訂。 */
  onReload: () => Promise<api.ReportTemplate[]>
  writeBlocked?: boolean
  onEditingChange?: (editing: boolean) => void
}) {
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(template.name)
  const [description, setDescription] = useState(template.description ?? '')
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [saving, setSaving] = useState(false)
  const [checking, setChecking] = useState(false)
  useEffect(() => {
    onEditingChange?.(editing)
    return () => onEditingChange?.(false)
  }, [editing, onEditingChange])
  const dirty =
    editing &&
    (name !== template.name || description !== (template.description ?? ''))
  const guard = useUnsavedNavigationGuard(dirty && !confirmed)
  const duplicate = templates.some(
    (row) => row.id !== template.id && row.name.trim() === name.trim(),
  )

  async function save() {
    if (saving || uncertain || writeBlocked) return
    setSaving(true)
    setError('')
    setConflict(false)
    let written = false
    try {
      await api.updateTemplate(
        template.id,
        name.trim(),
        description.trim(),
        template.metadata_revision ?? 1,
      )
      written = true
      setConfirmed(true)
      await onSaved()
      setEditing(false)
    } catch (caught) {
      if (written || caught instanceof HttpTimeoutError) {
        setUncertain(true)
        setError(
          written
            ? '名稱與說明已儲存，但尚未讀回最新內容。請重新確認。'
            : '還不確定名稱與說明是否已儲存，請勿再次送出。請重新確認。',
        )
      } else {
        setConflict(
          caught instanceof HttpError &&
            (caught.details as { code?: string } | undefined)?.code ===
              'TEMPLATE_METADATA_CHANGED',
        )
        setError(api.templateError(caught))
      }
    } finally {
      setSaving(false)
    }
  }

  async function reload() {
    if (checking) return
    setChecking(true)
    const wasUncertain = uncertain
    try {
      const items = await onReload()
      const latest = items.find((item) => item.id === template.id)
      if (!latest) {
        setUncertain(false)
        setConfirmed(false)
        setEditing(false)
        setError('這份樣板已不存在，請返回報告樣板清單。')
        return
      }
      if (!wasUncertain) {
        setName(latest.name)
        setDescription(latest.description ?? '')
        setConflict(false)
        setError('已載入最新內容。')
        return
      }
      setUncertain(false)
      if (
        latest.name === name.trim() &&
        (latest.description ?? '') === description.trim()
      ) {
        setConfirmed(true)
        setEditing(false)
        setError('')
        setFeedback('名稱與說明已儲存。')
      } else {
        setConfirmed(false)
        setFeedback('')
        setError('剛才沒有生效，可以再做一次。')
      }
    } catch (caught) {
      setError(api.templateError(caught))
    } finally {
      setChecking(false)
    }
  }

  function changeName(value: string) {
    setConfirmed(false)
    setName(value)
  }

  function changeDescription(value: string) {
    setConfirmed(false)
    setDescription(value)
  }

  return (
    <section className="report-template-metadata">
      <UnsavedLeaveBox guard={guard} />
      {feedback && <Notice>{feedback}</Notice>}
      {editing ? (
        <Card data-report-template-card>
          <Form onSubmit={save} error={error}>
            {(conflict || uncertain) && (
              <Button
                type="button"
                variant={uncertain ? 'primary' : 'secondary'}
                disabled={checking}
                onClick={() => void reload()}
              >
                {uncertain ? '重新確認' : '載入最新內容'}
              </Button>
            )}
            <FormField label="樣板名稱（必填）" id="edit-template-name">
              {(control) => (
                <Input
                  {...control}
                  required
                  maxLength={200}
                  disabled={saving || uncertain || writeBlocked}
                  value={name}
                  onChange={(event) => changeName(event.target.value)}
                />
              )}
            </FormField>
            <FormField label="說明" id="edit-template-description">
              {(control) => (
                <textarea
                  {...control}
                  maxLength={2000}
                  disabled={saving || uncertain || writeBlocked}
                  value={description}
                  onChange={(event) => changeDescription(event.target.value)}
                />
              )}
            </FormField>
            {duplicate && (
              <Notice variant="info" autoReveal={false}>
                已有同名樣板，請換個容易辨認的名稱。
              </Notice>
            )}
            <p className="text-note">
              改名與說明只影響之後的選擇，不會改動已核發報告的紀錄。
            </p>
            <BottomBar desktopSticky className="report-template-form-actions">
              <Button
                type="button"
                variant="secondary"
                disabled={saving || uncertain || writeBlocked}
                onClick={() => {
                  setError('')
                  setConflict(false)
                  setName(template.name)
                  setDescription(template.description ?? '')
                  setEditing(false)
                }}
              >
                取消編輯
              </Button>
              <FormSubmitButton
                className={
                  writeBlocked || uncertain ? 'btn-secondary' : 'btn-primary'
                }
                disabled={
                  !name.trim() || duplicate || uncertain || writeBlocked
                }
              >
                儲存名稱與說明
              </FormSubmitButton>
            </BottomBar>
          </Form>
        </Card>
      ) : (
        <Button
          type="button"
          variant="secondary"
          disabled={writeBlocked}
          onClick={() => {
            setConfirmed(false)
            setFeedback('')
            setEditing(true)
          }}
        >
          修改名稱與說明
        </Button>
      )}
    </section>
  )
}
