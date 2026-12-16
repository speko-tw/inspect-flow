import { useEffect } from 'react'

import { Button } from '../components/Button'
import './maintenance.css'
import {
  checkHealth,
  dismissRecovered,
  useMaintenance,
} from './maintenanceState'

/** 「約 N 秒／分鐘」；不做逐秒倒數，避免輔助科技反覆播報。 */
export function waitText(seconds: number): string {
  if (seconds < 60) return `${seconds} 秒`
  return `${Math.ceil(seconds / 60)} 分鐘`
}

/**
 * 全站維護橫幅（UDS-R40）：反向代理維護或連不上 app 時顯示在頁面最上方，
 * 依 `Retry-After` 輪詢健康檢查，恢復後換成「已恢復」提示，由使用者
 * 關閉。恢復只會續傳待上傳的照片，不會自動重送其他寫入。
 */
export function MaintenanceBanner() {
  const maintenance = useMaintenance()
  const { active, generation, retryAfterSeconds } = maintenance

  useEffect(() => {
    if (!active) return
    const timer = setTimeout(
      () => void checkHealth(),
      retryAfterSeconds * 1000,
    )
    // 回到前景或網路恢復時馬上檢查，不必等完整間隔。
    const recheck = () => {
      if (document.visibilityState !== 'hidden') void checkHealth()
    }
    window.addEventListener('online', recheck)
    document.addEventListener('visibilitychange', recheck)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('online', recheck)
      document.removeEventListener('visibilitychange', recheck)
    }
  }, [active, generation, retryAfterSeconds])

  if (!active && !maintenance.recovered) return null
  return (
    <div className="maintenance-banner">
      {active ? (
        <div
          className="notice notice-warning maintenance-notice"
          data-kind={maintenance.kind ?? undefined}
          role="status"
        >
          <p>
            {maintenance.kind === 'upstream'
              ? `系統暫時無法連線，約 ${waitText(retryAfterSeconds)}後自動重試。`
              : `系統維護中，約 ${waitText(retryAfterSeconds)}後恢復。`}
            已儲存的資料不會遺失；待上傳的照片會留在畫面，恢復後自動繼續上傳。
            {maintenance.kind === 'upstream' ? '連線恢復前' : '維護期間'}
            送出的變更可能沒有儲存，請依畫面提示再操作一次。
          </p>
          <Button
            loading={maintenance.checking}
            loadingText="重試中…"
            onClick={() => void checkHealth()}
            type="button"
          >
            現在重試
          </Button>
        </div>
      ) : (
        <div
          className="notice notice-success maintenance-notice"
          role="status"
        >
          <p>
            系統已恢復，待上傳的照片會自動繼續上傳。期間沒有完成的操作請再做一次。
          </p>
          <Button onClick={dismissRecovered} type="button">
            知道了
          </Button>
        </div>
      )}
    </div>
  )
}
