import { HttpError } from '../http'

/** 管理 API 錯誤，保留 API envelope 的 `error.code` 與狀態碼。 */
export class ManagementApiError extends HttpError {
  constructor(status: number, code?: string, details?: unknown) {
    super(status, code, details)
    this.name = 'ManagementApiError'
  }
}
