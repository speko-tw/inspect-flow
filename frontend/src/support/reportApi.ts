import { withBasePath } from '../basePath'

/** SUP-R49：固定類型同時是畫面選項與後端契約。 */
export const REPORT_CATEGORIES = [
  ['upload', '照片或檔案傳不上去'],
  ['report', '報告產生失敗或下載不了'],
  ['page', '頁面打不開、一直轉圈、跳出錯誤'],
  ['data', '資料不見了或顯示不對'],
  ['other', '其他系統問題'],
  ['notsys', '其實是帳號、密碼、權限，或不知道怎麼操作'],
] as const

/** SUP-R49：與服務端的請求檔案段數上限一致。 */
export const IMAGE_COUNT_LIMIT = 20

const configuredImageBytes = Number(import.meta.env.VITE_SUPPORT_IMAGE_BYTES)
export const IMAGE_LIMIT =
  Number.isInteger(configuredImageBytes) &&
  configuredImageBytes > 0 &&
  configuredImageBytes <= 20 * 1024 * 1024
    ? configuredImageBytes
    : 15 * 1024 * 1024

/** 受理收據；只有 queued 可顯示「已收到」。 */
export interface ReportReceipt {
  number: string
  status: 'queued' | 'simulated'
  retry: string
}

/** 可安全展示的錯誤，不攜帶請求內容與伺服器內部資訊。 */
/** 限流等待以「約 N 分鐘／小時」告知；秒數對使用者沒有意義。 */
export function waitPhrase(seconds: number): string {
  const minutes = Math.max(1, Math.ceil(seconds / 60))
  return minutes < 60
    ? `約 ${minutes} 分鐘`
    : `約 ${Math.ceil(minutes / 60)} 小時`
}

export class ReportFailure extends Error {
  constructor(
    public status: number,
    public seconds?: number,
    public fields: string[] = [],
  ) {
    super('回報暫時無法送出')
  }
}

/** 公開端點不帶登入 Cookie，逾時仍保留呼叫端表單內容。 */
export async function sendReport(body: FormData): Promise<ReportReceipt> {
  const controller = new AbortController()
  const bytes = Array.from(body.values()).reduce(
    (total, value) => total + (value instanceof Blob ? value.size : 0),
    0,
  )
  // 小請求維持快速回應；附件預留慢速上傳時間，仍有明確的總期限。
  const timeout = 20000 + Math.ceil(bytes / (64 * 1024)) * 1000
  const timer = window.setTimeout(() => controller.abort(), timeout)
  try {
    const response = await fetch(withBasePath('/api/v1/support/reports'), {
      method: 'POST',
      body,
      credentials: 'omit',
      signal: controller.signal,
    })
    if (!response.ok) {
      const detail = await response.json().catch(() => null)
      const allowed = ['/category', '/description', '/email', '/name']
      const fields = Array.isArray(detail?.error?.fields)
        ? detail.error.fields
            .map((field: { path?: string }) => field.path)
            .filter(
              (path: unknown): path is string =>
                typeof path === 'string' && allowed.includes(path),
            )
        : []
      throw new ReportFailure(
        response.status,
        Number(response.headers.get('Retry-After')) || undefined,
        fields,
      )
    }
    const result: ReportReceipt = await response.json()
    if (!['queued', 'simulated'].includes(result.status)) {
      throw new ReportFailure(500)
    }
    return result
  } finally {
    window.clearTimeout(timer)
  }
}

/** 長邊縮到 1600；不取原檔名，服務端仍會重新驗證與編碼。 */
export async function shrinkScreenshot(file: File): Promise<Blob> {
  if (!['image/png', 'image/jpeg'].includes(file.type)) {
    throw new Error('只接受 PNG、JPEG 圖片。')
  }
  let image: ImageBitmap
  try {
    image = await createImageBitmap(file)
  } catch {
    throw new Error('這張圖片無法讀取，請換一張 PNG 或 JPEG 圖片。')
  }
  try {
    if (image.width * image.height > 20000000) {
      throw new Error('圖片像素太大，請先縮小再加入。')
    }
    const scale = Math.min(1, 1600 / Math.max(image.width, image.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('無法處理圖片，請換一張再試。')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('無法處理圖片。'))),
        'image/jpeg',
        0.85,
      )
    })
  } finally {
    image.close()
  }
}
