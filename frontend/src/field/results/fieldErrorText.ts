import { fieldErrorMessage } from '../../ui/fieldErrors'

/**
 * 欄位錯誤碼轉成畫面白話；`fieldErrors` 的 key 是後端 JSON Pointer。
 * 沒有專屬文案的錯誤碼交給共用的 `fieldErrorMessage`。
 */
export function fieldErrorText(
  fieldErrors: Record<string, string>,
  key: string,
): string {
  if (key === '/outcome' && fieldErrors[key] === 'field.required') {
    return '請選擇查核結果。'
  }
  if (key === '/severity' && fieldErrors[key] === 'field.required') {
    return '請選擇嚴重度。'
  }
  if (key === '/comment' && fieldErrors[key] === 'field.required') {
    return '請填寫不符合說明。'
  }
  if (key === '/na_reason' && fieldErrors[key] === 'field.required') {
    return '請填寫不適用原因。'
  }
  if (
    /^\/measurements\/\d+\/value$/.test(key) &&
    fieldErrors[key] === 'field.required'
  ) {
    return '請填寫實測值。'
  }
  if (
    /^\/measurements\/\d+\/value$/.test(key) &&
    fieldErrors[key] === 'field.invalid'
  ) {
    return '請輸入有效的實測數字。'
  }
  if (key === '/actual_inspector_project_member_id') {
    if (fieldErrors[key] === 'field.required') {
      return '請選擇實際檢查人。'
    }
    if (fieldErrors[key] === 'field.invalid') {
      return '這位成員目前無法代登，請重新選擇。'
    }
  }
  if (key === '/actual_inspector') {
    if (fieldErrors[key] === 'field.required') {
      return '請填寫實際檢查人姓名。'
    }
    if (fieldErrors[key] === 'field.too_long') {
      return '實際檢查人姓名最多 100 個字元。'
    }
  }
  return fieldErrors[key] ? fieldErrorMessage(fieldErrors[key]) : ''
}

/** 輸入框共用的錯誤對焦與無障礙屬性。 */
export function fieldAttributesFor(
  fieldErrors: Record<string, string>,
  path: string,
) {
  const message = fieldErrorText(fieldErrors, path)
  return {
    'data-error-path': path,
    'aria-invalid': Boolean(message),
    'aria-describedby': message ? `${path}-error` : undefined,
  }
}
