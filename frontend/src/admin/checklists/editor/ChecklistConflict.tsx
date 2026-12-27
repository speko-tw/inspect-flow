import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '../../../components'
import { Notice } from '../../../ui/Notice'
import { revealElement } from '../../../ui/reveal'
import {
  diffForms,
  mergeForms,
  type Choice,
  type ConflictItem,
  type FormState,
} from './conflict'

const WHO: Record<ConflictItem['changedBy'], string> = {
  theirs: '只有對方改',
  mine: '只有你改',
  both: '兩邊都改了',
}

/**
 * 別人先改過這張檢查表：我填的內容全部留著，並排列出兩份不一樣的地方，
 * 每一項（或整張）選「用對方的」或「保留我的」；選完才合成，不會靜默覆寫。
 * 版面與文案沿用現場填寫的版本衝突（兩份不一樣，請選一份）。
 */
export function ChecklistConflict({
  base,
  mine,
  theirs,
  theirName,
  disabled,
  onResolve,
}: {
  base: FormState
  mine: FormState
  theirs: FormState
  theirName: string
  disabled?: boolean
  onResolve: (merged: FormState) => void
}) {
  const { items, same } = useMemo(
    () => diffForms(base, mine, theirs),
    [base, mine, theirs],
  )
  // 只有一邊改的先帶入合理的選擇（仍看得到）；兩邊都改的一定要自己選。
  const [choices, setChoices] = useState<Record<string, Choice>>(
    () =>
      Object.fromEntries(
        items
          .filter((item) => item.changedBy !== 'both')
          .map((item) => [
            item.key,
            item.changedBy === 'theirs' ? 'theirs' : 'mine',
          ]),
      ) as Record<string, Choice>,
  )
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    revealElement(panel.current, 'start')
    panel.current?.focus({ preventScroll: true })
  }, [])
  const missing = items.filter((item) => !choices[item.key]).length
  const all = (choice: Choice) =>
    onResolve(
      mergeForms(
        mine,
        theirs,
        Object.fromEntries(items.map((item) => [item.key, choice])),
      ),
    )
  return (
    <div
      ref={panel}
      tabIndex={-1}
      className="checklist-conflict"
      data-testid="checklist-conflict"
    >
      <Notice variant="warning" autoReveal={false}>
        <h2 className="checklist-conflict-heading">
          {theirName}剛才改過這張檢查表
        </h2>
        <p>
          {missing > 0
            ? '兩份不一樣，請逐項選一份，或整張選一份。你填的內容都還在。'
            : '照下面的選擇合成後，內容還不會存；確認過再按「儲存檢查表」。'}
        </p>
        <div
          aria-label="兩份檢查表內容"
          className="checklist-conflict-grid"
          role="group"
        >
          <span aria-hidden="true" />
          <h3>{theirName}改的</h3>
          <h3>你剛才填的（還沒存）</h3>
          <h3>要用哪一份</h3>
          {items.map((item) => (
            <div className="checklist-conflict-row" key={item.key}>
              <span className="checklist-conflict-label">
                {item.label}
                <small>{WHO[item.changedBy]}</small>
              </span>
              <strong>{item.theirs}</strong>
              <strong>{item.mine}</strong>
              <fieldset
                aria-label={`${item.label}要用哪一份`}
                className="checklist-conflict-choice"
              >
                {(
                  [
                    ['theirs', '用對方的'],
                    ['mine', '保留我的'],
                  ] as const
                ).map(([value, text]) => (
                  <label key={value}>
                    <input
                      type="radio"
                      name={item.key}
                      checked={choices[item.key] === value}
                      disabled={disabled}
                      onChange={() =>
                        setChoices((current) => ({
                          ...current,
                          [item.key]: value,
                        }))
                      }
                    />
                    {text}
                  </label>
                ))}
              </fieldset>
            </div>
          ))}
        </div>
        {same.length > 0 && (
          <p className="checklist-conflict-common">
            其他都一樣：{same.join('、')}
          </p>
        )}
        <div className="checklist-conflict-actions">
          <Button disabled={disabled} onClick={() => all('theirs')}>
            整張用對方的
          </Button>
          <Button disabled={disabled} onClick={() => all('mine')}>
            整張保留我的
          </Button>
          <Button
            variant="primary"
            disabled={disabled || missing > 0}
            onClick={() => onResolve(mergeForms(mine, theirs, choices))}
          >
            {missing > 0 ? `還有 ${missing} 項沒選` : '照上面的選擇合成'}
          </Button>
        </div>
      </Notice>
    </div>
  )
}
