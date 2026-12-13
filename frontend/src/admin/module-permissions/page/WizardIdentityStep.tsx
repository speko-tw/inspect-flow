import {
  FormErrorSummary,
  FormField,
  FormGroup,
  Input,
} from '../../../components'
import type { Company } from '../../api'
import {
  IDENTITY_FIELDS,
  type IdentityErrors,
  type IdentityField,
} from './identityFields'

/**
 * 新增帳號精靈第一步：帳號名稱、姓名、電子郵件三個必填欄位，
 * 其餘選填資料收在「更多資料」。帳號建立後欄位鎖定（locked），
 * 避免重試時改到已建立的資料。
 */
export function WizardIdentityStep({
  values,
  errors,
  focusRequest,
  companies,
  locked,
  moreOpen,
  onMoreToggle,
  onChange,
}: {
  values: Record<IdentityField, string>
  errors: IdentityErrors
  focusRequest: number
  companies: Company[]
  locked: boolean
  moreOpen: boolean
  onMoreToggle: (open: boolean) => void
  onChange: (field: IdentityField, value: string) => void
}) {
  return (
    <>
      <FormErrorSummary
        errors={(Object.keys(IDENTITY_FIELDS) as IdentityField[])
          .filter((field) => errors[field])
          .map((field) => ({
            fieldId: IDENTITY_FIELDS[field].id,
            fieldLabel: IDENTITY_FIELDS[field].label,
            message: errors[field] ?? '',
          }))}
        focusRequest={focusRequest}
      />
      <FormGroup title="帳號資料" description="設定登入帳號與基本資料。">
        <FormField
          error={errors.username}
          id={IDENTITY_FIELDS.username.id}
          label="帳號名稱"
          required
        >
          {(control) => (
            <Input
              {...control}
              aria-required="true"
              required
              aria-describedby={[
                control['aria-describedby'],
                'wizard-username-hint',
              ]
                .filter(Boolean)
                .join(' ')}
              value={values.username}
              disabled={locked}
              onChange={(event) => onChange('username', event.target.value)}
            />
          )}
        </FormField>
        <p className="field-hint" id="wizard-username-hint">
          3–32 字，英文字母開頭，可用英文、數字、. _ -；不分大小寫。
        </p>
        <FormField
          error={errors.name}
          id={IDENTITY_FIELDS.name.id}
          label="姓名"
          required
        >
          {(control) => (
            <Input
              {...control}
              aria-required="true"
              required
              value={values.name}
              disabled={locked}
              onChange={(event) => onChange('name', event.target.value)}
            />
          )}
        </FormField>
        <FormField
          error={errors.email}
          id={IDENTITY_FIELDS.email.id}
          label="電子郵件"
          required
        >
          {(control) => (
            <Input
              {...control}
              aria-required="true"
              required
              type="email"
              value={values.email}
              disabled={locked}
              onChange={(event) => onChange('email', event.target.value)}
            />
          )}
        </FormField>
        <details
          className="wizard-more-details"
          open={moreOpen}
          onToggle={(event) => onMoreToggle(event.currentTarget.open)}
        >
          <summary>更多資料（選填）</summary>
          <FormField
            label="英文姓名"
            id={IDENTITY_FIELDS.name_en.id}
            error={errors.name_en}
          >
            {(control) => (
              <Input
                {...control}
                value={values.name_en}
                disabled={locked}
                onChange={(event) => onChange('name_en', event.target.value)}
              />
            )}
          </FormField>
          <FormField
            label="部門"
            id={IDENTITY_FIELDS.department.id}
            error={errors.department}
          >
            {(control) => (
              <Input
                {...control}
                value={values.department}
                disabled={locked}
                onChange={(event) =>
                  onChange('department', event.target.value)
                }
              />
            )}
          </FormField>
          <FormField
            label="地點"
            id={IDENTITY_FIELDS.location.id}
            error={errors.location}
          >
            {(control) => (
              <Input
                {...control}
                value={values.location}
                disabled={locked}
                onChange={(event) => onChange('location', event.target.value)}
              />
            )}
          </FormField>
          <FormField
            label="工號"
            id={IDENTITY_FIELDS.employee_no.id}
            error={errors.employee_no}
          >
            {(control) => (
              <Input
                {...control}
                value={values.employee_no}
                disabled={locked}
                onChange={(event) =>
                  onChange('employee_no', event.target.value)
                }
              />
            )}
          </FormField>
        </details>
        <FormField
          label="公司"
          id={IDENTITY_FIELDS.company_id.id}
          error={errors.company_id}
        >
          {(control) => (
            <select
              {...control}
              disabled={locked}
              value={values.company_id}
              onChange={(event) => onChange('company_id', event.target.value)}
            >
              <option value="">未連結公司</option>
              {companies.map((company) => (
                <option key={company.id} value={company.id}>
                  {company.name}
                </option>
              ))}
            </select>
          )}
        </FormField>
      </FormGroup>
    </>
  )
}
