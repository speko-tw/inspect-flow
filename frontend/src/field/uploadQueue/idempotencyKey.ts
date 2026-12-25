// 冪等鍵（UUID v4，FEV-R07）。與 `evidence/imageEdit.ts` 的同名函式
// 行為一致，另放一份是因為佇列在整個應用程式之上，不能為了一個鍵去
// 載入整個影像處理模組。`crypto.randomUUID` 只在安全環境可用，其他
// 環境（區網 HTTP）用 `getRandomValues` 組出。

export function newIdempotencyKey(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID()
  }
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0'))
  return [
    hex.slice(0, 4).join(''),
    hex.slice(4, 6).join(''),
    hex.slice(6, 8).join(''),
    hex.slice(8, 10).join(''),
    hex.slice(10).join(''),
  ].join('-')
}
