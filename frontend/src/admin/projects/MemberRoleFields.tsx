import { useId, type Ref } from 'react'

import { TERMS } from '../../terms'
import { RequiredMark } from '../../ui/Form'
import type { Role } from './api'
import RoleCapabilityBadge from './RoleCapabilityBadge'

// ADM-R34：能力描述由 API 提供；適合誰以固定角色補上操作情境。
const ROLE_AUDIENCES = new Map([
  ['viewer', '適合業主代表，只需要查看專案。'],
  ['inspector', '適合現場人員，拍照、填寫查核結果。'],
  ['engineer', `適合內業人員，${TERMS.open}、派出、產生報告。`],
  ['manager', '適合專案經理，加入成員、核發報告、結案封存。'],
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
              {role.description}{' '}
              <RoleCapabilityBadge roleKey={role.role_key} />{' '}
              {ROLE_AUDIENCES.get(role.role_key)}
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
