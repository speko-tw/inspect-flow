import {
  type ChangeEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'

import { useCurrentUser } from '../../auth/useCurrentUser'
import { BottomBar } from '../../components/BottomBar'
import { Button } from '../../components/Button'
import { Card } from '../../components/Card'
import { EmptyState } from '../../components/EmptyState'
import { SectionHeader } from '../../components/SectionHeader'
import { ResourceState } from '../../components/layout/LayoutPatterns'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { Notice } from '../../ui/Notice'
import { revealElement } from '../../ui/reveal'
import { AlbumSelection } from './AlbumSelection'
import { readCaptureTime } from './captureTime'
import { clearCameraIntent } from './cameraIntent'
import { type CaptureTarget, CoverageList, pointLabel } from './CoverageList'
import {
  deletePhoto,
  fetchCoverage,
  fetchFieldPhotos,
  photoImageUrl,
  PhotoMutationResponseError,
  updatePhoto,
} from './evidenceApi'
import {
  type ImageSource,
  canvasToJpeg,
  loadImageSource,
  newIdempotencyKey,
  renderFieldVersion,
  sha256Hex,
} from './imageEdit'
import { LeaveGuard } from './LeaveGuard'
import { uploaderLabelName } from './labelText'
import { mutationFailureMessage, shouldRefreshPhoto } from './messages'
import {
  type EditorState,
  INITIAL_EDITOR_STATE,
  PhotoEditor,
} from './PhotoEditor'
import { PhotoDeleteZone } from './PhotoDeleteZone'
import { type DeleteState, type PhotoFeedback, PhotoList } from './PhotoList'
import { TargetForm, type TargetValues } from './TargetForm'
import type {
  CaptureSource,
  Coverage,
  CoverageItem,
  FieldPhoto,
  LayerLabels,
  PhotoManagementScope,
} from './types'
import { UploadList } from './UploadList'
import { useUploadQueue } from './useUploadQueue'
import type { UploadEntry } from '../uploadQueue/types'
import './evidence.css'

/** 任務詳情已知的狀態；照片寫入只在進行中開放（FEV-R09）。 */
type TaskStatus = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED'

/** 編修中的照片：解碼後的來源、要對應的目標與目前的編修狀態。 */
interface Draft {
  source: ImageSource
  itemId: string
  pointIds: string[]
  overview: boolean
  captureSource: CaptureSource
  capturedAt: string | null
  edit: EditorState
  caption: string
}

/** 確認編修後壓縮好的現場版，只存在記憶體。 */
interface Processed {
  blob: Blob
  sha256: string
  previewUrl: string
}

type View =
  | { kind: 'home' }
  | { kind: 'opening' }
  | { kind: 'album'; files: File[]; target: CaptureTarget }
  | { kind: 'editor'; draft: Draft; busy: boolean; error: string }
  | { kind: 'target'; draft: Draft; processed: Processed }
  | { kind: 'modify'; photo: FieldPhoto; busy: boolean; error: string }

type Message = { variant: 'success' | 'error' | 'info'; text: string }

/** 釋放流程中持有的記憶體（解碼影像與預覽網址）。 */
function discard(view: View) {
  if (view.kind === 'editor') view.draft.source.release()
  if (view.kind === 'target') {
    view.draft.source.release()
    URL.revokeObjectURL(view.processed.previewUrl)
  }
}

/** 目前流程（編修、選檢查項目、修改）對應的檢查表識別。 */
function itemIdOf(view: Exclude<View, { kind: 'home' | 'opening' }>) {
  if (view.kind === 'album') return view.target.itemId
  return view.kind === 'modify' ? view.photo.item_id : view.draft.itemId
}

/** 分區與補充地點合成一行，缺值照規格顯示「未填寫」（FEV-R22）。 */
function locationText(location: {
  zone_name: string | null
  location_text: string | null
}): string {
  return (
    [location.zone_name, location.location_text].filter(Boolean).join('／') ||
    '未填寫'
  )
}

/**
 * 現場任務詳情的照片區（T7、FEV-R02、R05、R08、R15、R23）。
 *
 * 流程：每個檢查項目旁拍照（或從相簿選）→ 編修（旋轉、亮度、圖層）→
 * 選檢查項目與註記 → 上傳；失敗時照片留在畫面、自動重試三次後手動重送。
 * 待上傳照片只在記憶體，不寫任何持久儲存，也沒有離線佇列（FEV-R08）。
 * 照片進入現場層級的上傳佇列後與這個畫面脫鉤：站內離頁不問、上傳繼續，
 * 只有關閉分頁或重新整理才由佇列的 provider 提醒（SHT-R72）；拍完、
 * 還沒進佇列的流程（相簿、編修、選檢查項目）離頁仍會先提示。
 *
 * 任務未開始時不顯示拍照，計畫封存、完成或取消後唯讀（FEV-R09）；後端仍會覆核。
 */
export default function EvidenceSection({
  taskId,
  status,
  projectName,
  sheetName,
  location,
  planArchived = false,
  projectReadonly = false,
  onUnsavedChange,
  onCoverageChange,
  onCaptureReady,
  onFlowActiveChange,
  onPhotosChange,
  onPhotoDetail,
  photoRefreshKey = 0,
  photoScope,
  photoHost,
  presentation = 'full',
  compact = false,
  onUploadSuccess,
}: {
  taskId: string
  /** 任務頁統一管理結果與照片的離開提示。 */
  onUnsavedChange?: (kind: 'upload' | 'edit' | null) => void
  status: TaskStatus
  /** FEV-R09：計畫封存優先於任務的進行中狀態，照片只供查看。 */
  planArchived?: boolean
  /** DOM-R94：專案結案／封存時照片只供查看。 */
  projectReadonly?: boolean
  projectName: string
  /** FEV-R22：查驗單的分項名稱，工程標示「檢驗項目」欄的內容。 */
  sheetName: string
  location: { zone_name: string | null; location_text: string | null }
  onCoverageChange?: (coverage: Coverage) => void
  onCaptureReady?: (
    capture: ((target: CaptureTarget, source: CaptureSource) => void) | null,
  ) => void
  onFlowActiveChange?: (active: boolean) => void
  onPhotosChange?: (photos: FieldPhoto[]) => void
  onPhotoDetail?: (photo: FieldPhoto) => void
  /** 更正照片後重讀伺服器資料，避免唯讀清單保留舊快照。 */
  photoRefreshKey?: number
  photoScope?: PhotoManagementScope | null
  photoHost?: HTMLElement | null
  presentation?: 'full' | 'feedback' | 'workflow' | 'scoped'
  /** 單頁照片分頁先看相簿，拍照需求收合，避免重複整份項目清單。 */
  compact?: boolean
  onUploadSuccess?: (
    target: CaptureTarget,
    originTarget: CaptureTarget,
  ) => void
}) {
  const { user } = useCurrentUser()
  // 清單頁辨認「哪張單的照片傳不上去」用，不含識別碼。
  const taskLabel = `${projectName}・${locationText(location)}`
  const visible = status !== 'PENDING'
  const sectionRef = useRef<HTMLElement | null>(null)
  const photosHeading = useRef<HTMLHeadingElement | null>(null)
  // ref 同步鎖住操作，涵蓋送出與重讀，避免 state 尚未重繪時換卡片重送。
  const mutationInFlight = useRef(false)
  const [focusPhotos, setFocusPhotos] = useState(0)
  const cameraInput = useRef<HTMLInputElement | null>(null)
  useEffect(() => {
    const returned = () => {
      if (document.visibilityState === 'visible') clearCameraIntent(taskId)
    }
    window.addEventListener('focus', returned)
    document.addEventListener('visibilitychange', returned)
    return () => {
      window.removeEventListener('focus', returned)
      document.removeEventListener('visibilitychange', returned)
    }
  }, [taskId])
  const libraryInput = useRef<HTMLInputElement | null>(null)
  const pendingTarget = useRef<CaptureTarget | null>(null)
  const [coverage, setCoverage] = useState<Coverage | null>(null)
  const [photos, setPhotos] = useState<FieldPhoto[]>([])
  useEffect(() => {
    onPhotosChange?.(photos)
  }, [onPhotosChange, photos])
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  )
  const [reloadKey, setReloadKey] = useState(0)
  const photoRequestKey = [taskId, photoRefreshKey, reloadKey, visible].join(
    ':',
  )
  const [loadedPhotoRequestKey, setLoadedPhotoRequestKey] = useState<
    string | null
  >(null)
  const photoLoadState =
    loadedPhotoRequestKey === photoRequestKey ? loadState : 'loading'
  useEffect(() => {
    // 讀取完成後檔案欄位才掛載；原生 cancel 不在 React input props 裡。
    const input = cameraInput.current
    const cancelled = () => clearCameraIntent(taskId)
    input?.addEventListener('cancel', cancelled)
    return () => input?.removeEventListener('cancel', cancelled)
  }, [taskId, photoLoadState])
  // FEV-R04：初次載入與上傳後重讀共用序號，保留最新的覆蓋與照片。
  const photoReadSeq = useRef(0)
  const pendingPhotoRead = useRef<AbortController | null>(null)
  const retryPhotoRead = useCallback(() => {
    // 使用者重試時立刻放棄舊世代；來源忽略取消訊號也不能覆蓋新結果。
    photoReadSeq.current += 1
    pendingPhotoRead.current?.abort()
    setReloadKey((value) => value + 1)
  }, [])
  const currentTask = useRef<string | null>(null)
  useLayoutEffect(() => {
    currentTask.current = taskId
    return () => {
      // FEV-R04：舊任務的異動完成後，不得啟動過時重讀或污染新回饋。
      currentTask.current = null
      photoReadSeq.current += 1
    }
  }, [taskId])
  const [view, setView] = useState<View>({ kind: 'home' })
  useEffect(() => {
    onFlowActiveChange?.(view.kind !== 'home')
  }, [onFlowActiveChange, view.kind])
  const [message, setMessage] = useState<Message | null>(null)
  const [abandoning, setAbandoning] = useState(false)
  const [deleting, setDeleting] = useState<DeleteState | null>(null)
  const [photoFeedback, setPhotoFeedback] = useState<PhotoFeedback | null>(
    null,
  )
  const [focusHome, setFocusHome] = useState(0)
  const focusedHomeRequest = useRef(0)
  const latestView = useRef(view)
  useEffect(() => {
    latestView.current = view
  }, [view])
  useEffect(() => () => discard(latestView.current), [])

  // 任務離開進行中（例如剛按下確認完成）後，上一個拍照動作的成功提示
  // 已過期，須清掉；錯誤與提醒仍要保留，使用者還沒處理。依 React 建議，
  // 狀態變動在 render 期間調整，不放進 effect。
  const [seenStatus, setSeenStatus] = useState(status)
  if (seenStatus !== status) {
    setSeenStatus(status)
    if (status !== 'IN_PROGRESS' && message?.variant === 'success') {
      setMessage(null)
    }
  }

  const canCapture =
    status === 'IN_PROGRESS' && !planArchived && !projectReadonly

  const refresh = useCallback(async () => {
    if (currentTask.current !== taskId) return false
    const requestId = ++photoReadSeq.current
    try {
      const [nextCoverage, nextPhotos] = await Promise.all([
        fetchCoverage(taskId),
        fetchFieldPhotos(taskId),
      ])
      if (requestId !== photoReadSeq.current) return false
      setCoverage(nextCoverage)
      onCoverageChange?.(nextCoverage)
      setPhotos(nextPhotos)
      setLoadState('ready')
      return true
    } catch (error) {
      if (requestId !== photoReadSeq.current) return false
      console.error('Evidence refresh failed:', error)
      setMessage({
        variant: 'error',
        text: '照片資料暫時無法更新，畫面上的內容可能不是最新的。',
      })
      return false
    }
  }, [onCoverageChange, taskId])

  const queue = useUploadQueue(
    taskId,
    useCallback(
      (_localId: string, entry: UploadEntry) => {
        if (currentTask.current !== taskId) return
        setMessage({ variant: 'success', text: '照片已上傳。' })
        // 歸屬跟著佇列裡的那一筆，離開再回來也不會遺失或借用別張的。
        onUploadSuccess?.(entry.target, entry.origin)
        void refresh()
      },
      [onUploadSuccess, refresh, taskId],
    ),
  )

  // 已進佇列的照片不算：佇列屬現場層級，站內離頁不問、上傳繼續，只有
  // 關閉分頁或重新整理才由佇列的 provider 提醒（SHT-R72、FEV-R08）。
  // 這裡只管還沒進佇列的拍照流程與未儲存的修改。
  const dirtyKind =
    view.kind === 'album' ||
    view.kind === 'opening' ||
    view.kind === 'editor' ||
    view.kind === 'target'
      ? 'upload'
      : view.kind === 'modify'
        ? 'edit'
        : null
  useEffect(() => {
    onUnsavedChange?.(dirtyKind)
    return () => onUnsavedChange?.(null)
  }, [dirtyKind, onUnsavedChange])

  useEffect(() => {
    if (coverage || dirtyKind !== 'upload') return
    // 等待中的請求也可能已斷線；每次復線只發一次，不用計時器循環重試。
    window.addEventListener('online', retryPhotoRead)
    return () => window.removeEventListener('online', retryPhotoRead)
  }, [coverage, dirtyKind, retryPhotoRead])

  // FEV-R08、RG-M25：仍有失敗照片時，不能被其他照片的成功提示蓋掉。
  const failedUpload = queue.uploads.find(
    (entry) => entry.status === 'failed' || entry.status === 'rejected',
  )

  /** 使用者主動前往失敗列後，聚焦可執行的重送或放棄按鈕。 */
  function goToFailedUpload() {
    // #1006：更正頁的 host 不一定承載上傳列，兩個容器都要查找。
    const rows = [photoHost, sectionRef.current].flatMap((container) =>
      Array.from(
        container?.querySelectorAll<HTMLElement>('[data-upload-id]') ?? [],
      ),
    )
    const row = rows.find(
      (element) => element.dataset.uploadId === failedUpload?.localId,
    )
    revealElement(row ?? null)
    row?.querySelector('button')?.focus({ preventScroll: true })
  }

  useEffect(() => {
    if (!visible) return
    const requestId = ++photoReadSeq.current
    const controller = new AbortController()
    pendingPhotoRead.current = controller
    Promise.all([
      fetchCoverage(taskId, controller.signal),
      fetchFieldPhotos(taskId, controller.signal),
    ])
      .then(([nextCoverage, nextPhotos]) => {
        if (requestId !== photoReadSeq.current) return
        setCoverage(nextCoverage)
        onCoverageChange?.(nextCoverage)
        setPhotos(nextPhotos)
        setLoadState('ready')
        setLoadedPhotoRequestKey(photoRequestKey)
      })
      .catch((error: unknown) => {
        if (requestId !== photoReadSeq.current) return
        console.error('Evidence load failed:', error)
        setLoadState('error')
        setLoadedPhotoRequestKey(photoRequestKey)
      })
    return () => {
      photoReadSeq.current += 1
      controller.abort()
      if (pendingPhotoRead.current === controller)
        pendingPhotoRead.current = null
    }
  }, [
    onCoverageChange,
    photoRefreshKey,
    photoRequestKey,
    reloadKey,
    taskId,
    visible,
  ])

  // 回到清單後把焦點放回區塊，鍵盤與讀報器使用者不會迷路。
  useEffect(() => {
    if (
      focusHome === 0 ||
      focusHome <= focusedHomeRequest.current ||
      view.kind !== 'home'
    ) {
      return
    }
    if (presentation === 'workflow') return
    const target =
      presentation === 'scoped' && photoHost
        ? (photosHeading.current ?? photoHost)
        : sectionRef.current
    revealElement(target)
    target?.focus({ preventScroll: true })
    focusedHomeRequest.current = focusHome
  }, [focusHome, photoHost, photosHeading, presentation, view.kind])

  useEffect(() => {
    if (focusPhotos === 0) return
    revealElement(photosHeading.current)
    photosHeading.current?.focus({ preventScroll: true })
  }, [focusPhotos])

  const items = useMemo(() => coverage?.items ?? [], [coverage])
  const itemOf = (itemId: string) =>
    items.find((item) => item.item_id === itemId)

  const labelsFor = (item: CoverageItem, pointIds: string[]): LayerLabels => ({
    project_name: projectName,
    item_title: sheetName,
    points: item.points
      .filter((point) => pointIds.includes(point.id))
      .sort((a, b) => a.sequence - b.sequence)
      .map(({ sequence, title }) => ({ sequence, title })),
    location: locationText(location),
    uploader_name: uploaderLabelName(user),
    uploaded_at: null,
  })

  function goHome(next?: Message | null, restoreFocus = true) {
    discard(latestView.current)
    setView({ kind: 'home' })
    setAbandoning(false)
    if (next !== undefined) setMessage(next)
    if (restoreFocus) setFocusHome((value) => value + 1)
  }

  const startCapture = useCallback(
    (target: CaptureTarget, source: CaptureSource) => {
      if (!canCapture) return
      setMessage(null)
      pendingTarget.current = target
      const input = source === 'camera' ? cameraInput : libraryInput
      input.current?.click()
    },
    [canCapture],
  )

  useEffect(() => {
    onCaptureReady?.(canCapture ? startCapture : null)
  }, [canCapture, onCaptureReady, startCapture])

  async function onFile(
    event: ChangeEvent<HTMLInputElement>,
    captureSource: CaptureSource,
  ) {
    const files = Array.from(event.target.files ?? [])
    const file = files[0]
    if (captureSource === 'camera') clearCameraIntent(taskId)
    // 清掉選取，同一張照片之後才能再選一次。
    event.target.value = ''
    const target = pendingTarget.current
    if (!canCapture || !file || !target) return
    if (captureSource === 'library' && files.length > 1) {
      setView({ kind: 'album', files, target })
      return
    }
    setView({ kind: 'opening' })
    try {
      const [capturedAt, source] = await Promise.all([
        readCaptureTime(file),
        loadImageSource(file),
      ])
      setView({
        kind: 'editor',
        busy: false,
        error: '',
        draft: {
          source,
          itemId: target.itemId,
          pointIds: target.pointIds,
          overview: target.overview,
          captureSource,
          capturedAt,
          edit: INITIAL_EDITOR_STATE,
          caption: '',
        },
      })
    } catch (error) {
      console.error('Selected photo could not be opened:', error)
      goHome({
        variant: 'error',
        text: '無法開啟這張照片，請重新拍攝或改選其他照片。',
      })
    }
  }

  async function confirmEdit(draft: Draft) {
    if (!canCapture) return
    setView({ kind: 'editor', draft, busy: true, error: '' })
    try {
      // 旋轉與亮度在這裡直接烘進現場版再壓縮，不含圖層（FEV-R02）。
      const canvas = renderFieldVersion(draft.source, {
        rotation: draft.edit.rotation,
        brightness: draft.edit.brightness,
      })
      const blob = await canvasToJpeg(canvas)
      const sha256 = await sha256Hex(blob)
      // 保留解碼來源，讓第二步可以返回第一步繼續編修。
      setView({
        kind: 'target',
        draft,
        processed: { blob, sha256, previewUrl: URL.createObjectURL(blob) },
      })
    } catch (error) {
      console.error('Photo processing failed:', error)
      setView({
        kind: 'editor',
        draft,
        busy: false,
        error: '無法處理這張照片，請重新拍攝後再試。',
      })
    }
  }

  function submitTarget(values: TargetValues) {
    if (!canCapture || view.kind !== 'target') return
    const { draft, processed } = view
    const item = itemOf(draft.itemId)
    if (!item) return
    const targetText = values.overview
      ? '整體照片（選拍）'
      : item.points
          .filter((point) => values.pointIds.includes(point.id))
          .map(pointLabel)
          .join('、')
    const target = {
      itemId: draft.itemId,
      pointIds: values.overview ? [] : values.pointIds,
      overview: values.overview,
    }
    const origin = pendingTarget.current ?? target
    const uploadId = newIdempotencyKey()
    // 同一個請求物件（同鍵、同檔）會被送出所有嘗試與手動重送。
    queue.enqueue({
      taskLabel,
      itemTitle: item.title,
      targetText,
      previewUrl: processed.previewUrl,
      origin,
      request: {
        key: uploadId,
        file: processed.blob,
        sha256: processed.sha256,
        itemId: draft.itemId,
        isOverview: values.overview,
        pointIds: values.pointIds,
        caption: values.caption,
        capturedAt: draft.capturedAt,
        fieldEdit: {
          rotation: draft.edit.rotation,
          brightness: draft.edit.brightness,
        },
        layer: draft.edit.layer,
        captureSource: draft.captureSource,
      },
    })
    draft.source.release()
    // 預覽網址已交給上傳清單管理，這裡不能釋放。
    setView({ kind: 'home' })
    setFocusHome((value) => value + 1)
    setMessage({
      variant: 'info',
      text: '照片已加入上傳。完成前請留在這個頁面，不要關閉。',
    })
  }

  async function showStalePhoto(photo: FieldPhoto, error: unknown) {
    const updated = await refresh()
    if (currentTask.current !== taskId) return
    setPhotoFeedback({
      itemId: photo.item_id,
      photoId: null,
      variant: 'error',
      text:
        mutationFailureMessage(error) +
        (updated ? '' : '畫面可能不是最新，請重新整理。'),
    })
    // 原照片可能已消失；錯誤留在原項目，不再編修過時的照片。
    if (latestView.current.kind === 'modify') goHome(null, false)
  }

  async function saveModify(photo: FieldPhoto, values: TargetValues) {
    if (!canCapture || !photo.uploaded_by.is_me || mutationInFlight.current)
      return
    mutationInFlight.current = true
    setMessage(null)
    setView({ kind: 'modify', photo, busy: true, error: '' })
    try {
      let uncertainResponse = false
      try {
        await updatePhoto(taskId, photo.id, {
          caption: values.caption || null,
          ...(photo.is_overview ? {} : { point_ids: values.pointIds }),
        })
      } catch (error) {
        if (currentTask.current !== taskId) return
        if (!(error instanceof PhotoMutationResponseError)) throw error
        uncertainResponse = true
        setMessage({ variant: 'info', text: '已送出，正在重新整理。' })
      }
      const updated = await refresh()
      if (currentTask.current !== taskId) return
      setPhotoFeedback({
        itemId: photo.item_id,
        photoId: photo.id,
        variant: updated ? (uncertainResponse ? 'info' : 'success') : 'error',
        text: updated
          ? uncertainResponse
            ? '已重新整理照片，請確認更新結果。'
            : '已儲存照片說明與檢查項目。'
          : uncertainResponse
            ? '已送出，但畫面可能不是最新，請重新整理。'
            : '已儲存，但畫面可能不是最新，請重新整理。',
      })
      goHome(null, updated)
    } catch (error) {
      if (currentTask.current !== taskId) return
      if (shouldRefreshPhoto(error)) await showStalePhoto(photo, error)
      else
        setView({
          kind: 'modify',
          photo,
          busy: false,
          error: mutationFailureMessage(error),
        })
    } finally {
      mutationInFlight.current = false
    }
  }

  async function confirmDelete(photo: FieldPhoto) {
    if (!canCapture || !photo.uploaded_by.is_me || mutationInFlight.current)
      return
    mutationInFlight.current = true
    setDeleting({ photoId: photo.id, busy: true, error: '' })
    try {
      await deletePhoto(taskId, photo.id)
      const updated = await refresh()
      if (currentTask.current !== taskId) return
      setPhotoFeedback({
        itemId: photo.item_id,
        photoId: null,
        variant: updated ? 'success' : 'error',
        text: updated
          ? '已刪除照片。'
          : '已刪除，但畫面可能不是最新，請重新整理。',
      })
      // 保持修改頁鎖定直到重讀完成，避免已刪照片被再次送出。
      setDeleting(null)
      // 刪除入口在修改頁；成功後回到清單，結果訊息留在原項目。
      if (latestView.current.kind === 'modify') goHome(null, false)
      if (updated) setFocusPhotos((value) => value + 1)
      setMessage(null)
    } catch (error) {
      if (currentTask.current !== taskId) return
      if (shouldRefreshPhoto(error)) {
        await showStalePhoto(photo, error)
        if (currentTask.current !== taskId) return
        setDeleting(null)
      } else
        setDeleting({
          photoId: photo.id,
          busy: false,
          error: mutationFailureMessage(error),
        })
    } finally {
      mutationInFlight.current = false
    }
  }

  function body(): ReactNode {
    if (
      (presentation === 'feedback' && view.kind === 'home') ||
      (presentation === 'workflow' && view.kind === 'home')
    ) {
      return (
        <>
          {failedUpload && (
            <Notice autoReveal variant="error">
              <p>
                照片上傳失敗。
                {failedUpload.status === 'failed'
                  ? '請在下方按「手動重送」，照片仍留在這個頁面。'
                  : '請在下方查看原因，捨棄後重新拍攝或改選照片。'}
              </p>
              <Button onClick={goToFailedUpload} type="button">
                {failedUpload.status === 'failed'
                  ? '重新上傳'
                  : '查看失敗照片'}
              </Button>
            </Notice>
          )}
          {!failedUpload && message?.variant !== 'success' && message && (
            <Notice autoReveal variant={message.variant}>
              {message.text}
            </Notice>
          )}
          {queue.uploads.length > 0 && (
            <UploadList
              canResend={canCapture}
              onAbandon={(localId) => {
                queue.abandon(localId)
                setFocusHome((value) => value + 1)
              }}
              onResend={queue.resend}
              uploads={queue.uploads}
            />
          )}
        </>
      )
    }
    if (presentation === 'scoped' && view.kind === 'home') {
      const scopedPhotos = photos.filter((photo) => {
        if (!photoScope) return false
        return photoScope.pointId === null
          ? photo.item_id === photoScope.itemId && photo.is_overview
          : !photo.is_overview && photo.point_ids.includes(photoScope.pointId)
      })
      const scopedContent = (
        <div
          className={compact ? 'evidence-section evidence-scoped' : undefined}
          data-presentation="scoped"
          data-compact={compact || undefined}
        >
          {failedUpload && (
            <Notice autoReveal variant="error">
              <p>
                照片上傳失敗。
                {failedUpload.status === 'failed'
                  ? '請在下方按「手動重送」，照片仍留在這個頁面。'
                  : '請在下方查看原因，捨棄後重新拍攝或改選照片。'}
              </p>
              <Button onClick={goToFailedUpload} type="button">
                {failedUpload.status === 'failed'
                  ? '重新上傳'
                  : '查看失敗照片'}
              </Button>
            </Notice>
          )}
          {!failedUpload && message?.variant !== 'success' && message && (
            <Notice autoReveal variant={message.variant}>
              {message.text}
            </Notice>
          )}
          {photoLoadState === 'error' && (
            <ResourceState
              message="無法讀取照片。"
              actionLabel="重新載入"
              onAction={() => setReloadKey((value) => value + 1)}
              state="error"
              title="照片載入失敗"
            />
          )}
          {queue.uploads.length > 0 && (
            <UploadList
              canResend={canCapture}
              onAbandon={(localId) => {
                queue.abandon(localId)
                setFocusHome((value) => value + 1)
              }}
              onResend={queue.resend}
              uploads={queue.uploads}
            />
          )}
          {photoLoadState === 'ready' && coverage && photoScope && (
            <PhotoList
              onDetail={onPhotoDetail}
              headingRef={photosHeading}
              heading="本項照片"
              scopePointId={photoScope.pointId ?? undefined}
              compact={compact}
              hideGroupHeadings
              canChange={canCapture}
              coverage={coverage}
              feedback={photoFeedback}
              onModify={(photo) => {
                if (
                  !canCapture ||
                  !photo.uploaded_by.is_me ||
                  mutationInFlight.current
                )
                  return
                setPhotoFeedback(null)
                setMessage(null)
                setDeleting(null)
                setView({ kind: 'modify', photo, busy: false, error: '' })
              }}
              photos={scopedPhotos}
              taskId={taskId}
            />
          )}
        </div>
      )
      return photoHost ? createPortal(scopedContent, photoHost) : scopedContent
    }
    if (!visible) {
      return (
        <Card>
          <p>開始查核後，才能依檢查項目拍照上傳。</p>
        </Card>
      )
    }
    if (canCapture && view.kind === 'opening') {
      return (
        <ResourceState
          message="正在開啟照片。"
          state="loading"
          title="開啟照片中"
        />
      )
    }
    if (
      canCapture &&
      !coverage &&
      (view.kind === 'album' ||
        view.kind === 'editor' ||
        view.kind === 'target')
    ) {
      // 需求尚未載到不代表項目被刪除；保留原 view，載到便接回原步驟。
      const failed = photoLoadState === 'error'
      return (
        <>
          <Notice autoReveal={!abandoning} variant={failed ? 'error' : 'info'}>
            <p>
              {failed
                ? '檢查表還沒載入，照片已保留。連上網路後按「重新載入」。'
                : '正在載入檢查表，照片已保留'}
            </p>
          </Notice>
          {abandoning && (
            <AbandonBox
              title={view.kind === 'album' ? '捨棄這批照片？' : undefined}
              what={view.kind === 'album' ? '這批相簿照片' : '這張照片'}
              onCancel={() => setAbandoning(false)}
              onConfirm={() => goHome(null)}
            />
          )}
          <BottomBar aria-label="照片操作" className="evidence-bar">
            <Button
              disabled={abandoning}
              onClick={() => setAbandoning(true)}
              type="button"
              variant="danger"
            >
              捨棄照片
            </Button>
            <Button
              disabled={abandoning}
              onClick={retryPhotoRead}
              type="button"
              variant="primary"
            >
              重新載入
            </Button>
          </BottomBar>
        </>
      )
    }
    if (
      canCapture &&
      view.kind !== 'home' &&
      view.kind !== 'opening' &&
      !itemOf(itemIdOf(view))
    ) {
      // 檢查表在流程中被更新（例如標準變更）時，舊檢查項目已不存在。
      return (
        <Notice variant="error">
          <p>這個檢查表剛更新，請返回重新操作。</p>
          <Button onClick={() => goHome(null)} type="button">
            返回查驗單
          </Button>
        </Notice>
      )
    }
    if (canCapture && view.kind === 'album') {
      const item = itemOf(view.target.itemId)
      return (
        item && (
          <>
            <AlbumSelection
              files={view.files}
              confirmingAbandon={abandoning}
              item={item}
              initial={{
                overview: view.target.overview,
                pointIds: view.target.pointIds,
              }}
              onReady={(draft) => {
                queue.enqueue({
                  ...draft,
                  taskLabel,
                  origin: view.target,
                })
              }}
              onDone={(queued) =>
                goHome(
                  queued
                    ? {
                        variant: 'info',
                        text: '照片已加入上傳，請確認每張狀態後再離開。',
                      }
                    : null,
                )
              }
              confirmation={
                abandoning && (
                  <AbandonBox
                    title="捨棄這批照片？"
                    what="這批尚未上傳的相簿照片"
                    onCancel={() => setAbandoning(false)}
                    onConfirm={() => goHome(null)}
                  />
                )
              }
              onCancel={() => setAbandoning(true)}
            />
            <UploadList
              uploads={queue.uploads}
              canResend={canCapture}
              onResend={queue.resend}
              onAbandon={queue.abandon}
            />
          </>
        )
      )
    }
    if (canCapture && view.kind === 'editor') {
      const { draft } = view
      const item = itemOf(draft.itemId)
      return (
        <div>
          {item && (
            <PhotoEditor
              busy={view.busy}
              confirmation={
                abandoning && (
                  <AbandonBox
                    onCancel={() => setAbandoning(false)}
                    onConfirm={() => goHome(null)}
                    what="編修中的照片"
                  />
                )
              }
              error={view.error}
              labels={labelsFor(item, draft.overview ? [] : draft.pointIds)}
              onCancel={() => setAbandoning(true)}
              onChange={(edit) =>
                setView({ ...view, draft: { ...draft, edit } })
              }
              onConfirm={() => void confirmEdit(draft)}
              source={draft.source}
              state={draft.edit}
            />
          )}
        </div>
      )
    }
    if (canCapture && view.kind === 'target') {
      const item = itemOf(view.draft.itemId)
      return (
        <>
          {item && (
            <TargetForm
              busy={false}
              error=""
              initial={{
                overview: view.draft.overview,
                pointIds: view.draft.pointIds,
                caption: view.draft.caption,
              }}
              item={item}
              mode="new"
              confirmingAbandon={abandoning}
              abandonConfirmation={
                <AbandonBox
                  onCancel={() => setAbandoning(false)}
                  onConfirm={() => goHome(null)}
                  what="這張尚未上傳的照片"
                />
              }
              onBack={() => setAbandoning(true)}
              onReturnToEditor={(values) => {
                URL.revokeObjectURL(view.processed.previewUrl)
                setView({
                  kind: 'editor',
                  busy: false,
                  error: '',
                  draft: {
                    ...view.draft,
                    ...values,
                  },
                })
              }}
              onSubmit={submitTarget}
              preview={view.processed.previewUrl}
            />
          )}
        </>
      )
    }
    if (canCapture && view.kind === 'modify') {
      const { photo } = view
      const item = itemOf(photo.item_id)
      return (
        item && (
          <TargetForm
            busy={view.busy}
            error={view.error}
            initial={{
              overview: photo.is_overview,
              pointIds: photo.point_ids,
              caption: photo.caption ?? '',
            }}
            item={item}
            mode="modify"
            existingPhoto={{
              photo,
              thumbnailUrl: photoImageUrl(taskId, photo.id, photo, 640),
            }}
            notice={
              view.busy && message?.variant === 'info'
                ? message.text
                : undefined
            }
            onClearError={() => setView({ ...view, error: '' })}
            onBack={() => goHome(null)}
            onSubmit={(values) => saveModify(photo, values)}
            dangerZone={
              <PhotoDeleteZone
                photo={photo}
                item={item}
                deleting={deleting}
                disabled={view.busy}
                onAsk={(target) => {
                  if (
                    !canCapture ||
                    !target.uploaded_by.is_me ||
                    mutationInFlight.current
                  )
                    return
                  setPhotoFeedback(null)
                  setDeleting({ photoId: target.id, busy: false, error: '' })
                }}
                onCancel={() => setDeleting(null)}
                onConfirm={confirmDelete}
              />
            }
          />
        )
      )
    }
    return (
      <>
        <SectionHeader
          className="field-section-head"
          description="依檢查項目拍照；同一張照片可以佐證多個檢查項目，整體照片不計入需求。"
          title={<span id="evidence-heading">照片</span>}
        />
        {failedUpload ? (
          <Notice autoReveal variant="error">
            <p>
              照片上傳失敗。
              {failedUpload.status === 'failed'
                ? '請到下方上傳狀態按「手動重送」，照片仍留在這個頁面。'
                : '請到下方查看原因，捨棄後重新拍攝或改選照片。'}
            </p>
            <Button onClick={goToFailedUpload} type="button">
              {failedUpload.status === 'failed' ? '重新上傳' : '查看失敗照片'}
            </Button>
          </Notice>
        ) : (
          message && (
            <Notice autoReveal variant={message.variant}>
              {message.text}
            </Notice>
          )
        )}
        {photoLoadState === 'loading' && (
          <ResourceState
            message="正在取得照片張數與清單。"
            state="loading"
            title="載入照片資料中"
          />
        )}
        {photoLoadState === 'error' && (
          <EmptyState
            kind="error"
            subject="照片資料"
            description="請稍後再試。"
            headingLevel={3}
            action={{
              label: '重新載入',
              onClick: () => {
                setLoadState('loading')
                setReloadKey((value) => value + 1)
              },
            }}
          />
        )}
        {photoLoadState === 'ready' && coverage && (
          <>
            {compact ? (
              canCapture && (
                <details className="evidence-add-photos">
                  <summary>依檢查項目新增照片</summary>
                  <CoverageList
                    canCapture={canCapture}
                    coverage={coverage}
                    onCapture={startCapture}
                  />
                </details>
              )
            ) : (
              <CoverageList
                canCapture={canCapture}
                coverage={coverage}
                onCapture={startCapture}
              />
            )}
            <UploadList
              canResend={canCapture}
              onAbandon={(localId) => {
                queue.abandon(localId)
                setFocusHome((value) => value + 1)
              }}
              onResend={queue.resend}
              uploads={queue.uploads}
            />
            <PhotoList
              compact={compact}
              hideGroupHeadings={compact}
              onDetail={onPhotoDetail}
              headingRef={photosHeading}
              canChange={canCapture}
              feedback={photoFeedback}
              coverage={coverage}
              onModify={(photo) => {
                if (
                  !canCapture ||
                  !photo.uploaded_by.is_me ||
                  mutationInFlight.current
                )
                  return
                setPhotoFeedback(null)
                setMessage(null)
                setDeleting(null)
                setView({ kind: 'modify', photo, busy: false, error: '' })
              }}
              photos={photos}
              taskId={taskId}
            />
          </>
        )}
      </>
    )
  }

  return (
    <section
      aria-labelledby={
        visible && presentation === 'full' && view.kind === 'home'
          ? 'evidence-heading'
          : undefined
      }
      aria-label={
        visible && presentation === 'full' && view.kind === 'home'
          ? undefined
          : '照片'
      }
      className="evidence-section"
      data-presentation={presentation}
      data-compact={compact || undefined}
      data-portaled={Boolean(
        photoHost && presentation === 'scoped' && view.kind === 'home',
      )}
      ref={sectionRef}
      tabIndex={-1}
    >
      {/* 守衛與檔案選擇器放在最外層，各步驟切換時不會被重建。 */}
      {!onUnsavedChange && (
        <LeaveGuard
          active={view.kind !== 'home'}
          kind={view.kind !== 'modify' ? 'upload' : 'edit'}
        />
      )}
      <input
        accept="image/*"
        aria-label="使用相機拍照"
        capture="environment"
        disabled={!canCapture}
        hidden
        onChange={(event) => void onFile(event, 'camera')}
        ref={cameraInput}
        type="file"
      />
      <input
        accept="image/*"
        aria-label="從相簿選照片"
        multiple
        disabled={!canCapture}
        hidden
        onChange={(event) => void onFile(event, 'library')}
        ref={libraryInput}
        type="file"
      />
      {planArchived && (
        <Notice variant="info" autoReveal={false}>
          所屬專案已封存，照片只能查看，無法新增、修改或刪除。
        </Notice>
      )}
      {!planArchived &&
        !projectReadonly &&
        (status === 'COMPLETED' || status === 'CANCELLED') && (
          <Notice variant="info" autoReveal={false}>
            {status === 'COMPLETED' ? (
              <>
                查驗已完成，照片不能直接新增、修改或刪除。要修改請按「更正這一項」（需有更正權限）。
              </>
            ) : (
              '查驗單已作廢，照片只能查看，無法新增、修改或刪除。'
            )}
          </Notice>
        )}
      {body()}
    </section>
  )
}

/** 捨棄尚未上傳的照片前的頁內確認；說明對象與後果（FEV-R15）。 */
function AbandonBox({
  title = '捨棄這張照片？',
  what,
  onCancel,
  onConfirm,
}: {
  title?: string
  what: string
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <ConfirmBox
      cancelLabel="繼續編輯"
      confirmLabel="捨棄變更"
      headingLevel={3}
      onCancel={onCancel}
      onConfirm={onConfirm}
      title={title}
      variant="danger"
    >
      <p>要捨棄{what}。照片還沒有上傳，捨棄後無法找回；需要時請重新拍攝。</p>
    </ConfirmBox>
  )
}
