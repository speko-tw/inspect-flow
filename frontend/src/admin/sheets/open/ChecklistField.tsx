import { useState } from 'react'
import { Link } from 'react-router'
import { Button, Card, Field, Input } from '../../../components'
import type { ChecklistOut } from '../../../sheets'
import { OpenDialog } from './OpenDialog'
import { ChoiceName } from './OpenFields'
import { OPEN_TYPES } from './OpenSharedFields'
import { checklistTypeHint, selectChecklist, type OpenForm } from './openForm'
import styles from './open.module.css'

/** F15：完整呈現目前選用；單張與多張共用同一選擇框及次要入口。 */
export function ChecklistField({
  form,
  items,
  projectId,
  error,
  change,
  onTemplate,
  canApplyTemplates,
  onSystemChange = () => {},
}: {
  form: OpenForm
  items: ChecklistOut[]
  projectId: string
  error?: string
  change: (next: Partial<OpenForm>) => void
  onTemplate: () => void
  canApplyTemplates: boolean
  onSystemChange?: () => void
}) {
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState(form.checklist_id)
  const [search, setSearch] = useState('')
  const [type, setType] = useState<string>(form.inspection_type)
  const current = items.find((item) => item.id === form.checklist_id)
  const hint = checklistTypeHint(form, items)
  return (
    <fieldset
      className={styles.group}
      id="open-checklist_id"
      aria-invalid={!!error || undefined}
      aria-describedby={error ? 'checklist-error' : undefined}
      tabIndex={-1}
    >
      <legend>檢查表（選一張，必填）</legend>
      <Card className={styles.selectedChecklist}>
        {current ? (
          <>
            <p className="field-hint">目前選用</p>
            <strong className="card-name">
              <ChoiceName>{current.title}</ChoiceName>
            </strong>
            <p className="meta-data">{current.point_count} 個檢查項目</p>
          </>
        ) : (
          <p>尚未選擇檢查表</p>
        )}
        {hint && <p className="field-hint">{hint}</p>}
        <Button
          id="open-checklist-change"
          onClick={() => {
            setSelected(form.checklist_id)
            setType(form.inspection_type)
            setSearch('')
            setOpen(true)
          }}
        >
          {current ? '換一張' : '選檢查表'}
        </Button>
      </Card>
      {error && (
        <p id="checklist-error" className={styles.error}>
          {error}
        </p>
      )}
      {open && (
        <OpenDialog
          title="選擇檢查表"
          confirmLabel="用這份"
          cancelLabel="關閉"
          confirmDisabled={!selected}
          confirmDisabledReason="請先選一張檢查表。"
          onCancel={() => setOpen(false)}
          onConfirm={() => {
            onSystemChange()
            change(
              selectChecklist(
                form,
                items.find((item) => item.id === selected),
              ),
            )
            setOpen(false)
          }}
        >
          <div className={styles.stack}>
            <Field id="checklist-search" label="搜尋檢查表">
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </Field>
            <Field id="checklist-filter" label="檢查表類型">
              <select
                value={type}
                onChange={(event) => setType(event.target.value)}
              >
                <option value="">所有類型</option>
                {OPEN_TYPES.map((entry) => (
                  <option key={entry.value} value={entry.value}>
                    {entry.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div
            className={`${styles.options} ${styles.pickerList} tpl-option-buttons`}
          >
            {items
              .filter(
                (item) =>
                  (!type ||
                    !item.inspection_type ||
                    item.inspection_type === type ||
                    item.id === selected) &&
                  item.title
                    .toLocaleLowerCase()
                    .includes(search.trim().toLocaleLowerCase()),
              )
              .map((item) => (
                <label className="tpl-radio-option" key={item.id}>
                  <input
                    type="radio"
                    name="checklist"
                    value={item.id}
                    checked={selected === item.id}
                    onChange={() => setSelected(item.id)}
                  />
                  <span className="tpl-option-mark" aria-hidden="true">
                    ✓
                  </span>
                  <span className={styles.optionText}>
                    <ChoiceName>{item.title}</ChoiceName>
                    <span className="meta-data">
                      {item.point_count} 個檢查項目
                    </span>
                  </span>
                </label>
              ))}
          </div>
          <div className={styles.choiceActions}>
            {canApplyTemplates && (
              <Button
                onClick={() => {
                  setOpen(false)
                  onTemplate()
                }}
              >
                從檢查表範本挑一份
              </Button>
            )}
            <Link
              className="btn btn-secondary"
              to={`/projects/${projectId}/checklists/new`}
            >
              自己建立新的檢查表
            </Link>
          </div>
        </OpenDialog>
      )}
    </fieldset>
  )
}
