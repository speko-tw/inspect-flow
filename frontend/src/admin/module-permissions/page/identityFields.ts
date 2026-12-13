import { ManagementApiError } from '../../api'

/** 新增帳號精靈第一步的欄位名稱（對應後端 user 欄位）。 */
export type IdentityField =
  | 'username'
  | 'name'
  | 'email'
  | 'employee_no'
  | 'name_en'
  | 'department'
  | 'location'
  | 'company_id'

/** 各欄位目前的錯誤訊息；沒有錯誤的欄位不出現。 */
export type IdentityErrors = Partial<Record<IdentityField, string>>

// 欄位標籤與 id；id 固定，錯誤摘要才能跳到欄位。
export const IDENTITY_FIELDS: Record<
  IdentityField,
  { label: string; id: string }
> = {
  username: { label: '帳號名稱', id: 'wizard-username' },
  name: { label: '姓名', id: 'wizard-name' },
  email: { label: '電子郵件', id: 'wizard-email' },
  employee_no: { label: '工號', id: 'wizard-employee-no' },
  name_en: { label: '英文姓名', id: 'wizard-name-en' },
  department: { label: '部門', id: 'wizard-department' },
  location: { label: '地點', id: 'wizard-location' },
  company_id: { label: '公司', id: 'wizard-company' },
}

/**
 * 把建立帳號的 API 錯誤對應回第一步的欄位：帳號、電子郵件、工號衝突
 * 與欄位驗證失敗都指到欄位；對不到任何欄位時回傳空物件，由呼叫端
 * 改顯示一般錯誤。
 */
export function identityErrorsFromApiError(
  caught: unknown,
  errorMessage: string,
): IdentityErrors {
  const fields: IdentityErrors = {}
  if (caught instanceof ManagementApiError) {
    const conflictField: Record<string, IdentityField> = {
      'user.username_conflict': 'username',
      'user.email_conflict': 'email',
      'user.employee_no_conflict': 'employee_no',
    }
    const field = conflictField[caught.code ?? '']
    if (field) fields[field] = errorMessage
    if (caught.code === 'request.validation_failed') {
      for (const item of caught.fields ?? []) {
        const apiField = item.path.replace(/^\/(?:body\/)?/, '')
        const field = apiField === 'name_zh' ? 'name' : apiField
        if (field in IDENTITY_FIELDS)
          fields[field as IdentityField] = errorMessage
      }
      // 舊後端若沒有欄位路徑，仍回到第一步提供可聚焦的修正入口。
      if (Object.keys(fields).length === 0) fields.username = errorMessage
    }
  }
  return fields
}
