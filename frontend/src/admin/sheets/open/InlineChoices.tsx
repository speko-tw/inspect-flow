import { useEffect, useState } from 'react'
import { Button, Field, Input } from '../../../components'
import { OpenDialog } from './OpenDialog'
import { OPEN_TYPES } from './OpenSharedFields'
import { Notice } from '../../../ui/Notice'
import {
  checklistsApi,
  zonesApi,
  type ChecklistOut,
  type InspectionType,
  type TemplateOption,
  type ZoneItem,
} from '../../../sheets'
import { ChoiceName } from './OpenFields'
import { allChecklists } from './useOpenSheet'
import styles from './open.module.css'

/** 新增位置只改目前專案，成功後立即選上，不必離開開單頁。 */
export function NewZone({
  projectId,
  onAdded,
  onCancel,
  onDirtyChange,
}: {
  projectId: string
  onAdded: (zone: ZoneItem) => void
  onCancel: () => void
  /** 回報「已填名稱或樓層但還沒送出」，讓離頁保護涵蓋就地輸入。 */
  onDirtyChange: (dirty: boolean) => void
}) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [floor, setFloor] = useState('')
  const [error, setError] = useState('')
  const dirty = Boolean(name.trim() || floor.trim())
  useEffect(() => {
    onDirtyChange(dirty)
  }, [dirty, onDirtyChange])
  // 成功新增、取消或離開時對話框卸載，輸入隨之消失，旗標必須清掉。
  useEffect(() => () => onDirtyChange(false), [onDirtyChange])
  useEffect(() => {
    if (error && !busy) document.getElementById('new-zone-name')?.focus()
  }, [error, busy])
  return (
    <OpenDialog
      title="新增位置"
      successFocusId="open-locations"
      role="dialog"
      asForm
      noValidate
      confirmLabel="新增位置"
      busy={busy}
      onCancel={onCancel}
      onConfirm={async () => {
        if (!name.trim()) {
          setError('請填位置名稱。')
          return
        }
        setBusy(true)
        try {
          onAdded(
            await zonesApi.create(projectId, {
              name: name.trim(),
              floor: floor.trim() || null,
            }),
          )
        } catch {
          setError('位置未新增，請檢查名稱後再試一次。')
        } finally {
          setBusy(false)
        }
      }}
    >
      <div className={styles.stack}>
        <Field id="new-zone-name" label="位置名稱" required error={error}>
          <Input
            disabled={busy}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field id="new-zone-floor" label="樓層（選填）">
          <Input
            disabled={busy}
            value={floor}
            onChange={(e) => setFloor(e.target.value)}
          />
        </Field>
      </div>
    </OpenDialog>
  )
}

/** 範本就地套用，重新讀檢查表清單後自動選好新增的檢查表。 */
export function PickTemplate({
  projectId,
  type,
  onAdded,
  onCancel,
}: {
  projectId: string
  type: InspectionType
  onAdded: (items: ChecklistOut[], selected: string) => void
  onCancel: () => void
}) {
  const [items, setItems] = useState<TemplateOption[]>([])
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<string>(type)
  const [selected, setSelected] = useState('')
  const [appliedId, setAppliedId] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    async function load() {
      const items: TemplateOption[] = []
      let cursor: string | null = null
      do {
        const page = await checklistsApi.templates(projectId, {
          cursor,
        })
        items.push(...page.items.filter((item) => item.point_count > 0))
        cursor = page.next_cursor
      } while (cursor)
      if (active) setItems(items)
    }
    load()
      .catch(() => {
        if (active) setError('無法載入範本。')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [projectId, type, retry])
  return (
    <OpenDialog
      title="從檢查表範本挑一份"
      returnFocusId="open-checklist-change"
      role="dialog"
      confirmLabel={appliedId ? '重新載入並選用' : '用這份'}
      cancelLabel="關閉"
      busy={applying}
      confirmDisabled={!selected || loading}
      confirmDisabledReason="請先選一份檢查表範本。"
      onCancel={onCancel}
      onConfirm={async () => {
        let added = appliedId
        setApplying(true)
        try {
          if (!added) {
            const result = await checklistsApi.applyTemplate(projectId, {
              template_id: selected,
            })
            added = result[0].id
            setAppliedId(added)
          }
          const tables = await allChecklists(projectId)
          onAdded(tables.items, added)
        } catch {
          setError(
            added
              ? '檢查表已加入，清單暫時無法載入；請按「重新載入並選用」。'
              : '範本未加入，請檢查後再試一次。',
          )
        } finally {
          setApplying(false)
        }
      }}
    >
      {loading ? (
        <Notice variant="info" autoReveal={false}>
          載入範本中…
        </Notice>
      ) : null}
      {error ? (
        <Notice variant="error">
          {error}
          {!appliedId && (
            <Button
              onClick={() => {
                setLoading(true)
                setError('')
                setRetry((value) => value + 1)
              }}
            >
              重新載入範本
            </Button>
          )}
        </Notice>
      ) : null}
      {!loading && !items.length ? <p>目前沒有可用的檢查表範本。</p> : null}
      <div className={styles.stack}>
        <Field id="template-search" label="搜尋範本">
          <Input
            value={search}
            disabled={applying || !!appliedId}
            onChange={(event) => {
              setSearch(event.target.value)
              setSelected('')
            }}
          />
        </Field>
        <Field id="template-type" label="範本類型">
          <select
            value={filter}
            disabled={applying || !!appliedId}
            onChange={(event) => {
              setFilter(event.target.value)
              setSelected('')
            }}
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
              (!filter ||
                !item.inspection_type ||
                item.inspection_type === filter) &&
              item.name
                .toLocaleLowerCase()
                .includes(search.trim().toLocaleLowerCase()),
          )
          .map((item) => (
            <label className="tpl-radio-option" key={item.id}>
              <input
                type="radio"
                disabled={applying || !!appliedId}
                name="template"
                value={item.id}
                checked={selected === item.id}
                onChange={() => setSelected(item.id)}
              />
              <span className="tpl-option-mark" aria-hidden="true">
                ✓
              </span>
              <span className={styles.optionText}>
                <ChoiceName className="card-name">{item.name}</ChoiceName>
                <span className="meta-data">
                  {item.point_count} 個檢查項目
                </span>
              </span>
            </label>
          ))}
      </div>
    </OpenDialog>
  )
}
