import { useId, type Ref } from 'react'

import { TERMS } from '../../terms'
import { RequiredMark } from '../../ui/Form'
import type { Role } from './api'

// ADM-R34：用一句話說明固定角色的累進權限與適用情境。
const ROLE_AUDIENCES = new Map([
  ['viewer', '查看專案進度與目前有效資料，適合業主代表。'],
  ['inspector', '查看資料並執行查核、拍照與填寫結果，適合現場人員。'],
  [
    'engineer',
    `查看資料、執行查核，並${TERMS.open}與派出任務、產生報告，適合內業人員。`,
  ],
  [
    'manager',
    `查看、查核、${TERMS.open}、派出任務與產生報告，並管理成員及專案，適合專案經理。`,
  ],
])

/**
 * 固定角色單選（DOM-R19、ADM-R21）：每位成員在專案只有一個角色，四個
 * 角色逐層包含；每個角色名稱旁附白話說明，不顯示權限碼。錯誤顯示在
 * 這一欄的下方；`firstRef` 讓表單在錯誤時把焦點移到第一個選項。
 */
export default function MemberRoleFields({
  roles,
  selected,
  onChange,
  error,
  firstRef,
}: {
  roles: Role[]
  selected: string
  onChange: (next: string) => void
  error?: string
  firstRef?: Ref<HTMLInputElement>
}) {
  const baseId = useId()
  const errorId = `${baseId}-error`
  return (
    <fieldset
      aria-describedby={error ? errorId : undefined}
      className="member-roles"
    >
      <legend>
        專案角色
        <RequiredMark />
      </legend>
      {roles.map((role, index) => {
        const nameId = `${baseId}-name-${role.id}`
        const descId = `${baseId}-desc-${role.id}`
        return (
          <div className="member-role-choice" key={role.id}>
            <label className="member-role-option">
              <input
                aria-describedby={error ? `${descId} ${errorId}` : descId}
                aria-invalid={error ? true : undefined}
                aria-labelledby={nameId}
                aria-required="true"
                required
                checked={selected === role.id}
                name={`${baseId}-role`}
                onChange={() => onChange(role.id)}
                ref={index === 0 ? firstRef : undefined}
                type="radio"
                value={role.id}
              />
              <span className="member-role-name" id={nameId}>
                {role.name}
              </span>
            </label>
            <span className="member-role-description" id={descId}>
              {ROLE_AUDIENCES.get(role.role_key) ?? role.description}
            </span>
          </div>
        )
      })}
      <p className="field-hint">
        每個人在一個專案只有一個角色，角色決定這個人能做什麼；上一層包含下一層的能力。
      </p>
      {error && (
        <p className="field-error" id={errorId}>
          {error}
        </p>
      )}
    </fieldset>
  )
}
