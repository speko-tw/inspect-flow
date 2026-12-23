import { HttpError } from '../../../http'
import contract from './report-errors-contract.json'

/** 契約檔裡的一筆後端實際回應（由後端測試逐字比對）。 */
type BackendEnvelope = {
  status: number
  code: string
  details?: unknown
  fields?: { path: string; code: string }[]
}

export type BackendErrorName = keyof typeof contract.errors

/**
 * 畫面測試用的錯誤：狀態碼、代碼、說明都取自後端實際回應，
 * 不自己編代碼，後端改了、契約檔更新後，這裡才會跟著變。
 */
export function backendError(name: BackendErrorName): HttpError {
  const envelope = contract.errors[name] as BackendEnvelope
  const error = new HttpError(envelope.status, envelope.code, envelope.details)
  if (envelope.fields) error.fields = envelope.fields
  return error
}
