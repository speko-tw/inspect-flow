import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { Link } from 'react-router'

import { FormErrorSummary } from '../components'
import { Button } from '../components/Button'
import { EmptyState } from '../components/EmptyState'
import { Tag } from '../components/Tag'
import { ConfirmBox } from '../ui/ConfirmBox'
import { Notice } from '../ui/Notice'
import { useSubmitGuard } from '../ui/submitGuard'
import { managementErrorMessage } from './api'
import {
  listCompanyWorkCategories,
  listWorkCategories,
  replaceCompanyWorkCategories,
  type WorkCategory,
  type WorkCategoryRef,
} from './companyVendorApi'
import { useSectionEditing, type SectionProps } from './companySection'

/** DOM-R87、R90：公司的工項類別多選；清單來自 Admin 維護的工項類別。 */
export function CompanyWorkCategories({
  companyId,
  onDirty,
  onChanged,
  activeSection,
  onActiveSectionChange,
}: SectionProps & { companyId: string }) {
  const editing = useSectionEditing('categories', {
    activeSection,
    onActiveSectionChange,
  })
  const guard = useSubmitGuard()
  const [saved, setSaved] = useState<WorkCategoryRef[] | null>(null)
  const [all, setAll] = useState<WorkCategory[] | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [formError, setFormError] = useState('')
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [summaryFocus, setSummaryFocus] = useState(0)
  const sequence = useRef(0)

  const load = useCallback(() => {
    const current = ++sequence.current
    return Promise.all([
      listCompanyWorkCategories(companyId),
      listWorkCategories(),
    ])
      .then(([mine, everything]) => {
        if (current !== sequence.current) return
        setSaved(mine.items)
        setAll(everything)
      })
      .catch((caught: unknown) => {
        if (current === sequence.current)
          setLoadError(managementErrorMessage(caught))
      })
      .finally(() => {
        if (current === sequence.current) setLoading(false)
      })
  }, [companyId])

  useEffect(() => {
    void load()
    return () => {
      sequence.current += 1
    }
  }, [load])

  function retry() {
    setLoading(true)
    setLoadError('')
    void load()
  }

  const savedIds = (saved ?? []).map((item) => item.id).sort()
  const dirty =
    editing.active && [...selected].sort().join() !== savedIds.join()
  useEffect(() => {
    onDirty(dirty)
  }, [dirty, onDirty])

  function start() {
    if (editing.locked) return
    setSelected(savedIds)
    setFormError('')
    setNotice('')
    editing.start()
  }

  function discard() {
    setConfirmDiscard(false)
    setFormError('')
    editing.stop()
  }

  function toggle(id: string, checked: boolean) {
    setSelected((old) =>
      checked ? [...old, id] : old.filter((value) => value !== id),
    )
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!guard.enter()) return
    setNotice('')
    setFormError('')
    setSaving(true)
    try {
      const result = await replaceCompanyWorkCategories(companyId, selected)
      setSaved(result.items)
      editing.stop()
      setNotice('工項類別已儲存。')
      onChanged()
    } catch (caught) {
      setFormError(managementErrorMessage(caught))
      setSummaryFocus((value) => value + 1)
    } finally {
      setSaving(false)
      guard.leave()
    }
  }

  const noneDefined = all !== null && all.length === 0

  return (
    <section
      className="company-section"
      aria-labelledby="company-categories-heading"
    >
      <header className="company-section-header">
        <h2 id="company-categories-heading">工項類別</h2>
        {saved && all && !editing.active && saved.length > 0 && (
          <Button
            id="company-categories-edit"
            variant="secondary"
            onClick={start}
            disabled={editing.locked}
            aria-describedby={editing.locked ? 'company-edit-lock' : undefined}
          >
            修改工項類別
          </Button>
        )}
      </header>
      <p className="field-hint">
        可複選；清單由管理者在「
        <Link to="/work-categories">工項類別管理</Link>
        」維護。
      </p>
      {loading && (
        <EmptyState kind="loading" subject="工項類別" headingLevel={3} />
      )}
      {loadError && (
        <EmptyState
          kind="error"
          subject="工項類別"
          headingLevel={3}
          description={loadError}
          action={{ label: '重新載入', onClick: retry }}
        />
      )}
      {notice && !editing.active && (
        <Notice autoReveal={false}>{notice}</Notice>
      )}
      {noneDefined && !editing.active && (
        <EmptyState
          kind="empty"
          subject="工項類別"
          headingLevel={3}
          description="請先到工項類別管理新增，才能替公司選擇。"
        />
      )}
      {saved &&
        all &&
        !noneDefined &&
        !editing.active &&
        saved.length === 0 && (
          <EmptyState
            kind="empty"
            subject="這家公司的工項類別"
            headingLevel={3}
            description={
              editing.locked
                ? '請先儲存或取消正在修改的區塊，才能選擇工項類別。'
                : '加入專案作為廠商前，至少要選一個工項類別。'
            }
            action={
              editing.locked
                ? undefined
                : { label: '選擇工項類別', onClick: start }
            }
          />
        )}
      {saved && saved.length > 0 && !editing.active && (
        <ul className="company-tags" aria-label="工項類別">
          {saved.map((item) => (
            <li key={item.id}>
              <Tag>
                {item.name}（{item.code}）
              </Tag>
            </li>
          ))}
        </ul>
      )}
      {editing.active && all && (
        <form
          className="company-form"
          aria-label="修改工項類別"
          noValidate
          onSubmit={save}
        >
          <FormErrorSummary
            focusRequest={summaryFocus}
            errors={
              formError
                ? [
                    {
                      fieldId: 'company-categories-options',
                      fieldLabel: '工項類別',
                      message: formError,
                    },
                  ]
                : []
            }
          />
          <fieldset
            disabled={saving}
            className="company-category-options"
            id="company-categories-options"
            tabIndex={-1}
          >
            <legend>選擇這家公司的工項類別</legend>
            {all.map((category) => (
              <label key={category.id} className="company-category-option">
                <input
                  type="checkbox"
                  checked={selected.includes(category.id)}
                  onChange={(event) =>
                    toggle(category.id, event.target.checked)
                  }
                />
                <span>
                  {category.name}（{category.code}）
                </span>
              </label>
            ))}
          </fieldset>
          <div className="company-actions">
            <Button
              variant="secondary"
              type="button"
              disabled={saving}
              onClick={() => (dirty ? setConfirmDiscard(true) : discard())}
            >
              取消
            </Button>
            <Button
              variant="primary"
              type="submit"
              loading={saving}
              loadingText="正在儲存工項類別…"
            >
              儲存工項類別
            </Button>
          </div>
          {confirmDiscard && (
            <ConfirmBox
              title="捨棄工項類別的變更？"
              cancelLabel="繼續編輯"
              confirmLabel="捨棄變更"
              variant="danger"
              headingLevel={3}
              onCancel={() => setConfirmDiscard(false)}
              onConfirm={discard}
            >
              <p>尚未儲存的選擇會消失。</p>
            </ConfirmBox>
          )}
        </form>
      )}
    </section>
  )
}
