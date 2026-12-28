import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { Button, EmptyState } from '../components'
import { deficienciesApi, type DeficiencyOut } from '../sheets'
import { Notice } from '../ui/Notice'
import { revealElement } from '../ui/reveal'
import { AddPlaceDialog } from './AddPlaceDialog'
import { DeficiencyCard } from './DeficiencyCard'
import { FollowUpDialog } from './FollowUpDialog'
import { STATE_LABELS, sortDeficiencies } from './copy'
import { bindDraftOwner, draftKey } from './drafts'
import type {
  DeficiencyPhoto,
  DeficiencyPhotoQueue,
  DeficiencySheet,
  InitialPhoto,
} from './types'
import { useDeficiencyPhotoQueue } from './usePhotoQueue'
import './deficiencies.css'

/** 現場 T33、內業 T23 使用同一元件；照片與上傳生命週期由單頁共用層負責。 */
export interface DeficienciesTabProps {
  sheet: DeficiencySheet
  userId: string
  initialPhotos?: readonly InitialPhoto[]
  /** 初查照片還沒載好（loading）或載入失敗（error）；有 initialPhotos 時不需要。 */
  initialPhotosStatus?: 'loading' | 'error'
  photoQueue?: DeficiencyPhotoQueue
  /** 登記成功後通知單頁更新缺失統計。 */
  onChanged?: () => void | Promise<void>
  /** 單頁成功重讀才更新；失敗不會提前清除處置警示。 */
  refreshVersion?: number
  /** 單頁想自己處理「新增另一處缺失」時才傳；沒傳就用共用的對話框（SHT-R74）。 */
  onAddPlace?: () => void
  /** 從頁首「處理缺失」進來：載入後捲到第一筆還沒改善的缺失。 */
  revealFirstOpen?: boolean
}

const FIRST_OPEN_ID = 'first-open-deficiency'

const NO_PHOTOS: readonly DeficiencyPhoto[] = []
const emptySnapshot = () => NO_PHOTOS
const noopSubscribe = () => () => {}

/** 以登入者與查驗單切開畫面狀態，載入競態不會露出上一張單的缺失。 */
export function DeficienciesTab(props: DeficienciesTabProps) {
  const queue = useDeficiencyPhotoQueue(props.userId, props.sheet.name)
  return (
    <TabContent
      key={`${props.userId}:${props.sheet.id}`}
      {...props}
      photoQueue={props.photoQueue ?? queue}
    />
  )
}

function TabContent({
  sheet,
  userId,
  initialPhotos,
  initialPhotosStatus,
  photoQueue,
  onChanged,
  refreshVersion = 0,
  onAddPlace,
  revealFirstOpen,
}: DeficienciesTabProps) {
  const [items, setItems] = useState<DeficiencyOut[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  const [selected, setSelected] = useState<string | null>(null)
  const [notice, setNoticeText] = useState('')
  const [noticeVariant, setNoticeVariant] = useState<
    'success' | 'info' | 'warning'
  >('success')
  function setNotice(
    text: string,
    variant: 'success' | 'info' | 'warning' = 'success',
  ) {
    setNoticeText(text)
    setNoticeVariant(variant)
  }
  // #1305：重讀成功後恢復已登記結果，不靠物件 identity 猜測成功。
  const savedRefreshWarning = useRef('')
  useEffect(() => {
    if (!savedRefreshWarning.current) return
    setNoticeText(savedRefreshWarning.current)
    setNoticeVariant('success')
    savedRefreshWarning.current = ''
  }, [refreshVersion])
  const [adding, setAdding] = useState(false)
  // 已寫入但回應讀不懂：重讀清單核對，讀完才把提示改成「已重新讀取」。
  const rereading = useRef(false)
  const photos = useSyncExternalStore(
    photoQueue?.subscribe ?? noopSubscribe,
    photoQueue?.getSnapshot ?? emptySnapshot,
  )
  useLayoutEffect(() => bindDraftOwner(userId), [userId])
  useEffect(() => {
    let active = true
    function failed() {
      if (!active) return
      active = false
      clearTimeout(timer)
      setLoading(false)
      setError(true)
      if (rereading.current) {
        setNotice('已登記，但最新缺失清單尚未讀到，請重新載入。', 'warning')
      }
    }
    const timer = setTimeout(failed, 15000)
    if (rereading.current) setNotice('已登記，正在重新讀取。', 'info')
    deficienciesApi.list(sheet.id).then((response) => {
      if (!active) return
      active = false
      clearTimeout(timer)
      setItems(response.items)
      setLoading(false)
      setError(false)
      if (rereading.current) {
        rereading.current = false
        setNotice('已登記，已重新讀取最新的缺失清單。')
      }
    }, failed)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [sheet.id, sheet.status, sheet.project_lifecycle_state, retry])

  const writable =
    !loading &&
    !error &&
    sheet.status === 'COMPLETED' &&
    sheet.project_lifecycle_state === 'ACTIVE'
  const orderedPoints = [...sheet.points].sort(
    (a, b) => a.sequence - b.sequence,
  )
  const sorted = sortDeficiencies(
    items,
    orderedPoints.map((point) => point.point_id),
  )
  // 頁首「處理缺失」進來時，載入完成就捲到第一筆還沒改善的缺失。
  const firstOpenId = sorted.find((item) => item.state !== 'IMPROVED')?.id
  useEffect(() => {
    if (!revealFirstOpen || loading || !firstOpenId) return
    revealElement(document.getElementById(FIRST_OPEN_ID), 'start')
  }, [revealFirstOpen, loading, firstOpenId])
  // 第一筆可處理的未改善缺失是本頁主要動作。
  const primaryId = sorted.find(
    (item) =>
      item.state !== 'IMPROVED' &&
      item.allowed_actions.some((action) =>
        ['register_improving', 'register_improved'].includes(action),
      ),
  )?.id
  const current = items.find((item) => item.id === selected)
  /** 寫入成功但回應讀不懂：不插入、不說失敗、不重送，只重讀清單。 */
  function reloadAfterUnreadable() {
    rereading.current = true
    setSelected(null)
    setAdding(false)
    setNotice('已登記，正在重新讀取。', 'info')
    setRetry((value) => value + 1)
    onChanged?.()
  }
  function title(item: DeficiencyOut) {
    const point = sheet.points.find(
      (point) => point.point_id === item.point_id,
    )
    const multiple =
      items.filter((other) => other.point_id === item.point_id).length > 1
    const place = multiple ? `（第 ${item.seq} 處）` : ''
    return `#${point?.sequence ?? '—'} ${point?.title || '檢查項目'}${place}`
  }
  // 不以結果數量推斷角色；新增入口同樣由 API 的 allowed_actions 控制。
  const canAdd =
    writable &&
    items.some((item) => item.allowed_actions.includes('add_place'))

  return (
    <section className="deficiencies-tab" aria-label="缺失與處置">
      <header className="deficiencies-heading">
        <h2>缺失與處置</h2>
        {canAdd && (
          <Button
            type="button"
            onClick={onAddPlace ?? (() => setAdding(true))}
          >
            新增另一處缺失
          </Button>
        )}
      </header>
      {notice && (
        <Notice variant={noticeVariant} focusResult requestKey={notice}>
          {notice}
        </Notice>
      )}
      {sheet.project_lifecycle_state !== 'ACTIVE' && (
        <Notice variant="info" autoReveal={false}>
          {sheet.project_lifecycle_state === 'CLOSED'
            ? '專案已結案，缺失與處置僅供查看，無法處理缺失。'
            : '專案已封存，缺失與處置僅供查看，無法處理缺失。'}
        </Notice>
      )}
      {loading ? (
        <EmptyState kind="loading" subject="缺失與處置" />
      ) : error ? (
        <EmptyState
          kind="error"
          subject="缺失與處置"
          description="請稍後再試一次；尚未送出的處置內容仍保留。"
          action={{
            label: '重新載入',
            onClick: () => {
              setLoading(true)
              setRetry((value) => value + 1)
            },
          }}
        />
      ) : sheet.status !== 'COMPLETED' ? (
        <EmptyState
          kind="empty"
          subject="缺失"
          title="完成查驗後，不符合的項目會在這裡處理缺失。"
        />
      ) : !sorted.length ? (
        <EmptyState kind="empty" subject="缺失" title="沒有缺失。" />
      ) : (
        <div className="deficiency-cards">
          {sorted.map((item) => (
            <DeficiencyCard
              key={item.id}
              sheetId={sheet.id}
              deficiency={item}
              title={title(item)}
              writable={writable}
              primary={item.id === primaryId}
              anchorId={item.id === firstOpenId ? FIRST_OPEN_ID : undefined}
              photos={initialPhotos?.filter((photo) =>
                photo.pointIds.includes(item.point_id),
              )}
              photosStatus={initialPhotosStatus}
              sharedPhotos={
                items.filter((other) => other.point_id === item.point_id)
                  .length > 1
              }
              onRegister={() => {
                savedRefreshWarning.current = ''
                setNotice('')
                setSelected(item.id)
              }}
            />
          ))}
        </div>
      )}
      {adding && writable && (
        <AddPlaceDialog
          userId={userId}
          sheetId={sheet.id}
          choices={orderedPoints
            .filter((point) =>
              items.some((item) => item.point_id === point.point_id),
            )
            .map((point) => ({
              pointId: point.point_id,
              label: `#${point.sequence} ${point.title || '檢查項目'}`,
            }))}
          onClose={() => setAdding(false)}
          onSavedUnreadable={reloadAfterUnreadable}
          onSaved={(created) => {
            setItems((before) => [...before, created])
            setAdding(false)
            setNotice(`已新增另一處缺失：${title(created)}`)
            onChanged?.()
          }}
        />
      )}
      {current && writable && (
        <FollowUpDialog
          key={current.id}
          sheetId={sheet.id}
          deficiency={current}
          title={title(current)}
          inspectionType={sheet.inspection_type}
          storageKey={draftKey(userId, sheet.id, current.id)}
          photos={photos.filter(
            (photo) =>
              photo.sheetId === sheet.id && photo.deficiencyId === current.id,
          )}
          queue={photoQueue}
          writable={writable}
          onClose={() => setSelected(null)}
          onSavedUnreadable={reloadAfterUnreadable}
          onSaved={async (record) => {
            setItems((before) =>
              before.map((item) =>
                item.id === current.id
                  ? {
                      ...item,
                      state: record.state,
                      follow_ups: [
                        record,
                        ...item.follow_ups.filter(
                          (existing) => existing.id !== record.id,
                        ),
                      ],
                    }
                  : item,
              ),
            )
            setSelected(null)
            setNotice('處理已登記，正在更新查驗單狀態…', 'info')
            try {
              await onChanged?.()
              setNotice(`已登記：${STATE_LABELS[record.state]}`)
            } catch {
              savedRefreshWarning.current = `已登記：${STATE_LABELS[record.state]}`
              setNotice(
                '處理已登記，但最新狀態尚未讀到，請重新載入。',
                'warning',
              )
            }
          }}
        />
      )}
    </section>
  )
}
