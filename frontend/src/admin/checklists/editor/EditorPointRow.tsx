import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
} from 'react'
import { Button } from '../../../components'
import { controlId, PointRowView } from '../../templates/PointRowView'
import { MeasurementFields } from './MeasurementFields'
import { newField, type EditorRow } from './model'

type Props = ComponentProps<typeof PointRowView> & {
  errors: Record<string, string>
  onChange: (row: EditorRow) => void
  onMove: (direction: number) => void
  canMoveDown: boolean
}

/** SHT-R09：記錄方式控制實測欄；標準獨立保留，不能把型別當成判定。 */
export function EditorPointRow({
  row: source,
  index,
  card,
  tail,
  blocked,
  atLimit,
  limitHintId,
  actions,
  rowErrors,
  errors,
  onChange,
  onMove,
  canMoveDown,
}: Props) {
  const row = source as EditorRow
  const [pending, setPending] = useState<{
    kind: 'record' | 'standard'
    value: string
  } | null>(null)
  function standardMode(value: string, confirmed = false) {
    if (row.standard.trim() && !confirmed) {
      setPending({ kind: 'standard', value })
      return
    }
    onChange({
      ...row,
      judgment: value as EditorRow['judgment'],
      standard: '',
    })
  }
  const confirmation = pending && (
    <div
      className="checklist-switch-confirm"
      role="group"
      aria-label="確認切換設定"
    >
      <p>
        切換會清除原設定中的實測欄、標準、單位或起訖用途。
        原設定仍保留，確認後才清除。
      </p>
      <Button type="button" onClick={() => setPending(null)}>
        保留原設定
      </Button>
      <Button
        type="button"
        onClick={() => {
          if (pending.kind === 'record') recordMode(pending.value, true)
          else standardMode(pending.value, true)
          setPending(null)
        }}
      >
        確認切換並清除
      </Button>
    </div>
  )
  const [manuallyExpanded, setExpanded] = useState(false)
  const menuRef = useRef<HTMLDetailsElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  useEffect(() => {
    if (!menuOpen) return
    const close = (restoreFocus = false) => {
      if (menuRef.current) menuRef.current.open = false
      if (restoreFocus) menuRef.current?.querySelector('summary')?.focus()
      setMenuOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        menuRef.current?.contains(event.target as Node)
      )
        close(true)
    }
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) close()
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [menuOpen])
  const expanded =
    manuallyExpanded ||
    Object.keys(errors).some((key) => key.startsWith(`${row.id}:field-`))
  const position = tail ? '新檢查項目' : `第 ${index + 1} 項`
  const first = row.fields[0]
  const mode = first?.field_type ?? 'judge'
  const detailsId = `details-${row.id}`
  function recordMode(value: string, confirmed = false) {
    const clears =
      value === 'judge'
        ? row.fields.length > 0
        : !!first &&
          first.field_type !== value &&
          (!!first.unit || !!first.time_role)
    if (clears && !confirmed) {
      setPending({ kind: 'record', value })
      return
    }
    if (value === 'judge') {
      onChange({ ...row, unit: '', fields: [] })
    } else {
      const field = first ?? newField(row.title)
      onChange({
        ...row,
        unit: value === 'number' ? (first?.unit ?? row.unit) : '',
        fields: [
          {
            ...field,
            field_type: value as 'text' | 'number' | 'datetime',
            unit: value === 'number' ? field.unit : null,
            time_role: value === 'datetime' ? field.time_role : null,
          },
          ...row.fields.slice(1),
        ],
      })
    }
  }
  const labels = {
    title: '檢查項目',
    judgment: '怎麼記錄',
    standard: '標準',
    unit: '單位',
    photos: '至少照片數',
    instruction: '說明（選填）',
  }
  const cells = (Object.keys(labels) as (keyof typeof labels)[]).map((key) => {
    const id = controlId(row.id, key)
    const common = {
      id,
      'aria-label': `${labels[key]} ${position}`,
      'data-point-row': row.id,
      'data-point-field': key,
      disabled:
        blocked ||
        (key === 'unit' &&
          row.judgment !== 'numeric' &&
          first?.field_type !== 'number'),
      'aria-invalid': Boolean(rowErrors[key]),
      'aria-required': key === 'title' || undefined,
      'aria-describedby': rowErrors[key] ? `${id}-error` : undefined,
      onKeyDown: (e: Parameters<typeof actions.enter>[0]) =>
        actions.enter(e, row.id, key),
      onCompositionStart: actions.compositionStart,
      onCompositionEnd: actions.compositionEnd,
    }
    const content =
      key === 'judgment' ? (
        <select
          {...common}
          value={mode}
          disabled={blocked || row.fields.length > 1 || !!row.boundField}
          aria-describedby={
            row.fields.length > 1 || row.boundField ? `${id}-hint` : undefined
          }
          onChange={(e) => recordMode(e.target.value)}
        >
          <option value="judge">只判符合／不符合</option>
          <option value="text">填文字</option>
          <option value="number">填數值</option>
          <option value="datetime">填日期時間</option>
        </select>
      ) : key === 'standard' ? (
        <div className="checklist-standard">
          <select
            id={`${id}-kind`}
            data-point-row={row.id}
            data-point-field="standard"
            onKeyDown={(event) => actions.enter(event, row.id, 'standard')}
            aria-label={`標準方式 ${position}`}
            value={row.judgment || 'none'}
            disabled={blocked}
            onChange={(e) => standardMode(e.target.value)}
          >
            <option value="none">不設標準</option>
            <option value="text">文字標準</option>
            <option value="numeric">數值標準</option>
          </select>
          {row.judgment !== 'none' && row.judgment && (
            <input
              {...common}
              value={row.standard}
              placeholder={
                row.judgment === 'numeric' ? '例：≥ 0.5' : '輸入標準'
              }
              onChange={(e) => actions.update(row.id, key, e.target.value)}
            />
          )}
        </div>
      ) : key === 'instruction' ? (
        <textarea
          {...common}
          rows={1}
          value={row.instruction}
          onChange={(e) => actions.update(row.id, key, e.target.value)}
        />
      ) : (
        <input
          {...common}
          value={
            key === 'unit' && !row.boundField && first?.field_type === 'number'
              ? (first.unit ?? '')
              : row[key]
          }
          type={key === 'photos' ? 'number' : 'text'}
          min={key === 'photos' ? 1 : undefined}
          max={key === 'photos' ? 20 : undefined}
          placeholder={key === 'title' && tail ? '輸入檢查項目' : undefined}
          onChange={(e) => {
            if (
              key === 'unit' &&
              row.fields.some((field) => field.field_type === 'number')
            ) {
              onChange({
                ...row,
                unit: e.target.value,
                fields: row.fields.map((f) =>
                  f.client_id === (row.boundField ?? first?.client_id)
                    ? { ...f, unit: e.target.value }
                    : f,
                ),
              })
            } else actions.update(row.id, key, e.target.value)
          }}
        />
      )
    return {
      key,
      id,
      content: (
        <>
          {content}
          {key === 'judgment' && (row.fields.length > 1 || row.boundField) && (
            <small id={`${id}-hint`}>
              按「實測 {row.fields.length} 欄」修改記錄方式
            </small>
          )}
          {rowErrors[key] && (
            <small id={`${id}-error`} className="point-grid__cell-error">
              {rowErrors[key]}
            </small>
          )}
        </>
      ),
    }
  })
  const controls = !tail && (
    <div className="checklist-inline-controls">
      <Button
        type="button"
        aria-expanded={expanded}
        aria-controls={detailsId}
        title="實測欄與項目說明"
        onClick={() => setExpanded((value) => !value)}
      >
        實測 {row.fields.length} 欄
      </Button>
      <details
        className="checklist-row-menu"
        ref={menuRef}
        onToggle={(event) => {
          const menu = event.currentTarget
          if (menu.open) {
            document
              .querySelectorAll<HTMLDetailsElement>('.checklist-row-menu')
              .forEach((other) => {
                if (other !== menu) other.open = false
              })
          }
          setMenuOpen(menu.open)
        }}
      >
        <summary>
          <span>更多操作</span>
          <span className="checklist-row-menu__arrow" aria-hidden="true">
            ▾
          </span>
        </summary>
        <div
          className="checklist-icon-actions"
          role="group"
          aria-label={`第 ${index + 1} 項操作`}
        >
          {/* 移動與「複製、移除」分成兩組：窄的時候整組換行，不會拆開，
            移除和別的按鈕之間也拉開，誤按移除比誤按移動代價高。 */}
          {(
            [
              [
                ['上移', '↑', index === 0, () => onMove(-1)],
                ['下移', '↓', !canMoveDown, () => onMove(1)],
              ],
              [
                ['複製', '複製', atLimit, () => actions.copy(row.id)],
                ['移除', '移除', false, () => actions.remove(row.id)],
              ],
            ] as const
          ).map((pair) => (
            <div className="checklist-action-pair" key={pair[0][0]}>
              {pair.map(([name, icon, disabled, click]) => (
                <Button
                  key={name}
                  type="button"
                  id={
                    name === '上移' || name === '下移'
                      ? `move-${row.id}-${name === '上移' ? 'up' : 'down'}`
                      : undefined
                  }
                  disabled={disabled}
                  data-labelled={
                    name === '複製' || name === '移除' ? '' : undefined
                  }
                  data-action={name}
                  title={name}
                  aria-label={`${name}第 ${index + 1} 項`}
                  aria-describedby={
                    name === '複製' && atLimit ? limitHintId : undefined
                  }
                  onClick={click}
                >
                  <span aria-hidden="true">{icon}</span>
                </Button>
              ))}
            </div>
          ))}
        </div>
      </details>
    </div>
  )
  const details = expanded && (
    <div id={detailsId} onFocusCapture={() => setExpanded(true)}>
      {!card && (
        <div className="checklist-row-instruction">
          <label htmlFor={controlId(row.id, 'instruction')}>
            說明（選填）
          </label>
          {cells.find((cell) => cell.key === 'instruction')?.content}
        </div>
      )}
      <MeasurementFields
        row={row}
        index={index}
        errors={errors}
        onChange={onChange}
      />
    </div>
  )
  if (card)
    return (
      <article className="point-grid__card">
        <header>第 {index + 1} 項</header>
        <div className="point-grid__card-fields">
          {cells.map(({ key, id, content }) => (
            <div key={key} className={`point-grid__field field-${key}`}>
              <label htmlFor={key === 'standard' ? `${id}-kind` : id}>
                {labels[key]}
                {key === 'title' && ' *'}
              </label>
              {key === 'instruction' ? (
                <details>
                  <summary>填寫說明</summary>
                  {content}
                </details>
              ) : (
                content
              )}
            </div>
          ))}
        </div>
        {controls}
        {confirmation}
        {details}
      </article>
    )
  return (
    <Fragment>
      <tr className={tail ? 'is-tail' : undefined}>
        <th scope="row">{tail ? '+' : index + 1}</th>
        {cells
          .filter((cell) => cell.key !== 'instruction')
          .map(({ key, content }) => (
            <td key={key}>{content}</td>
          ))}
        <td>{controls}</td>
      </tr>
      {confirmation && (
        <tr>
          <td colSpan={7}>{confirmation}</td>
        </tr>
      )}
      {expanded && (
        <tr className="checklist-detail-row">
          <td colSpan={7}>{details}</td>
        </tr>
      )}
    </Fragment>
  )
}
