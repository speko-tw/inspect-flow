import { useEffect, useState } from 'react'

import './ReportConfirmCards.css'

import {
  getCompanyCandidates,
  type CompanyCandidate,
} from '../projects/projectCompaniesApi'
import type { ReportCompanyRole } from './api'

/** 選配頁的代碼、畫面字與輸出順序（RPT-R38；順序與後端白名單一致）。 */
export const OPTIONAL_PAGES = [
  { key: 'cover', label: '附上送審面單' },
  { key: 'owner_form', label: '附上業主查驗表（留白，印出來給業主寫）' },
  { key: 'application', label: '附上查驗申請單' },
] as const

/** 畫面上的排列順序（規格：送審面單、查驗申請單、業主查驗表）；送出與比較仍用上面的輸出順序。 */
const DISPLAY_ORDER = ['cover', 'application', 'owner_form'] as const

/** 內建版面才會依選項增頁；自訂樣板要明講。 */
export const CUSTOM_TEMPLATE_HINT = '目前的報告樣板不會因這些選項增頁'

/** 確認資料裡要印在抬頭的兩個公司角色，順序固定。 */
export const CONFIRM_ROLES = [
  { key: 'contractor', label: '承包廠商' },
  { key: 'supervisor', label: '監造單位' },
] as const

/** 逐欄覆寫的欄位；只改這份報告，不回寫公司資料（RPT-R44）。 */
export const OVERRIDE_FIELDS = [
  { key: 'name', label: '名稱' },
  { key: 'address', label: '地址' },
  { key: 'phone', label: '電話' },
] as const

/** 單一角色在這份報告的選擇與逐欄覆寫。 */
export interface RoleEdit {
  company_id: string | null
  field_overrides: Record<string, string | null>
}

export type RoleEdits = Record<string, RoleEdit>

export function initialRoleEdits(roles: ReportCompanyRole[] = []): RoleEdits {
  return Object.fromEntries(
    roles.map((role) => [
      role.role_key,
      {
        company_id: role.company_id,
        field_overrides: { ...role.field_overrides },
      },
    ]),
  )
}

/** 只送有變的角色；沒變就不碰後端。 */
export function changedRoles(
  initial: RoleEdits,
  current: RoleEdits,
): {
  role_key: string
  company_id: string | null
  field_overrides: Record<string, string | null>
}[] {
  return Object.entries(current)
    .filter(
      ([key, edit]) => JSON.stringify(edit) !== JSON.stringify(initial[key]),
    )
    .map(([role_key, edit]) => ({ role_key, ...edit }))
}

/** 「要附上的頁面（選填）」：預設沿用同專案上一份，改了只影響這份。 */
export function OptionalPagesCard({
  value,
  onChange,
  customTemplate,
  disabled,
}: {
  value: string[]
  onChange: (next: string[]) => void
  customTemplate: boolean
  disabled: boolean
}) {
  return (
    <fieldset
      className="report-panel"
      disabled={disabled}
      aria-label="要附上的頁面（選填）"
    >
      <h3>要附上的頁面（選填）</h3>
      <p>預設沿用同專案上一份；改了只影響這份報告。</p>
      {DISPLAY_ORDER.map((key) =>
        OPTIONAL_PAGES.find((page) => page.key === key)!,
      ).map((page) => (
        <label key={page.key} className="report-check">
          <input
            type="checkbox"
            checked={value.includes(page.key)}
            onChange={(event) => {
              const next = event.target.checked
                ? [...value, page.key]
                : value.filter((key) => key !== page.key)
              // 固定順序，才能和已存的比較有沒有改。
              onChange(
                OPTIONAL_PAGES.map((item) => item.key).filter((key) =>
                  next.includes(key),
                ),
              )
            }}
          />
          {page.label}
        </label>
      ))}
      {customTemplate && (
        <p className="report-help">{CUSTOM_TEMPLATE_HINT}。</p>
      )}
    </fieldset>
  )
}

/**
 * 「抬頭資料」的承包廠商與監造單位：預填自專案相關公司，可更換、可逐欄覆寫
 * （RPT-R44）。後端沒有帶 `company_roles` 的舊契約下整張卡不出現。
 */
export function CompanyRolesCard({
  projectId,
  roles,
  edits,
  onChange,
  disabled,
}: {
  projectId: string
  roles: ReportCompanyRole[]
  edits: RoleEdits
  onChange: (next: RoleEdits) => void
  disabled: boolean
}) {
  const [candidates, setCandidates] = useState<CompanyCandidate[]>([])
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    getCompanyCandidates(projectId)
      .then((rows) => {
        if (live) setCandidates(rows)
      })
      .catch(() => {
        if (live) setFailed(true)
      })
    return () => {
      live = false
    }
  }, [projectId])
  const shown = CONFIRM_ROLES.filter((role) =>
    roles.some((row) => row.role_key === role.key),
  )
  if (shown.length === 0) return null
  return (
    <fieldset
      className="report-panel"
      disabled={disabled}
      aria-label="抬頭資料：承包廠商與監造單位"
    >
      <h3>抬頭資料：承包廠商與監造單位</h3>
      <p>預填專案相關公司；只改這份報告，不改公司資料。空欄不印。</p>
      {failed && (
        <p className="report-help">公司清單讀不到，請在下方手動填寫資料。</p>
      )}
      {shown.map((role) => {
        const row = roles.find((item) => item.role_key === role.key)!
        const edit = edits[role.key]
        const names = new Map(candidates.map((item) => [item.id, item.name]))
        return (
          <div key={role.key} className="report-company-role">
            <label>
              {role.label}
              <select
                value={edit.company_id ?? ''}
                onChange={(event) =>
                  onChange({
                    ...edits,
                    [role.key]: {
                      ...edit,
                      company_id: event.target.value || null,
                    },
                  })
                }
              >
                <option value="">不印這個欄位</option>
                {edit.company_id && !names.has(edit.company_id) && (
                  <option value={edit.company_id}>
                    {row.company_name ?? '目前的公司'}
                  </option>
                )}
                {candidates.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <details>
              <summary>修改公司資料（只改這份報告）</summary>
              {OVERRIDE_FIELDS.map((field) => (
                <label key={field.key}>
                  {role.label}
                  {field.label}
                  <input
                    value={edit.field_overrides[field.key] ?? ''}
                    onChange={(event) => {
                      const next = { ...edit.field_overrides }
                      if (event.target.value === '') delete next[field.key]
                      else next[field.key] = event.target.value
                      onChange({
                        ...edits,
                        [role.key]: { ...edit, field_overrides: next },
                      })
                    }}
                  />
                </label>
              ))}
            </details>
          </div>
        )
      })}
    </fieldset>
  )
}

/** 「報告樣板」：目前樣板名稱與版次；更換的後端尚未提供，先明講。 */
export function TemplateCard({
  name,
  version,
  builtin,
}: {
  name: string | null | undefined
  version: number | null | undefined
  builtin: boolean
}) {
  if (!name) return null
  return (
    <section className="report-panel" aria-label="報告樣板">
      <h3>報告樣板</h3>
      <p>
        {name}
        {version ? `（版次 ${version}）` : ''}
        {builtin ? '，系統內建' : ''}
      </p>
    </section>
  )
}
