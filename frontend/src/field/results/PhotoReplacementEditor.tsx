import { PhotoReportReferences } from '../evidence/PhotoReportReferences'
import { Notice } from '../../ui/Notice'
import { useEffect, useRef, useState } from 'react'

import { Button } from '../../components/Button'
import {
  canvasToJpeg,
  loadImageSource,
  renderFieldVersion,
  sha256Hex,
  type ImageSource,
} from '../evidence/imageEdit'
import {
  INITIAL_EDITOR_STATE,
  PhotoEditor,
  type EditorState,
} from '../evidence/PhotoEditor'
import { fetchFieldPhotoHash } from './photoCorrectionsApi'
import type { PreparedFieldPhotoReplacement } from './photoCorrectionsApi'
import type { FieldPhoto } from '../evidence/types'
import { readCaptureTime } from '../evidence/captureTime'

/** 編修好的現場版；原因與冪等鍵由更正表單在送出時固定。 */
export type FieldPhotoReplacementDraft = Omit<
  PreparedFieldPhotoReplacement,
  'key' | 'reason'
>

/** 完成後只替換 FIELD 位元組，原照片歸屬與圖層標籤維持不變。 */
export function PhotoReplacementEditor({
  taskId,
  photo,
  onPrepared,
  onCancel,
  saving = false,
}: {
  taskId: string
  photo: FieldPhoto
  onPrepared: (draft: FieldPhotoReplacementDraft | null) => void
  onCancel: () => void
  /** 合併更正送出期間鎖住替換草稿，避免回應覆蓋新輸入。 */
  saving?: boolean
}) {
  const cameraInput = useRef<HTMLInputElement | null>(null)
  const libraryInput = useRef<HTMLInputElement | null>(null)
  const sourceRef = useRef<ImageSource | null>(null)
  const previewRef = useRef<string | null>(null)
  const mounted = useRef(false)
  const [expectedSha, setExpectedSha] = useState('')
  const [hashError, setHashError] = useState('')
  const [source, setSource] = useState<ImageSource | null>(null)
  const [state, setState] = useState<EditorState>({
    ...INITIAL_EDITOR_STATE,
    layer: {
      enabled: photo.layer.enabled,
      corner: photo.layer.corner,
    },
  })
  const [preview, setPreview] = useState('')
  const [captureSource, setCaptureSource] = useState<'camera' | 'library'>(
    'library',
  )
  const [capturedAt, setCapturedAt] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    if (photo.report_references?.length) return
    fetchFieldPhotoHash(
      taskId,
      photo.id,
      photo.image_version ?? photo.uploaded_at,
    )
      .then((hash) => {
        if (active) setExpectedSha(hash)
      })
      .catch(() => {
        if (active) setHashError('無法讀取目前現場版，請重新載入後再試。')
      })
    return () => {
      active = false
    }
  }, [
    photo.id,
    photo.image_version,
    photo.uploaded_at,
    photo.report_references,
    taskId,
  ])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      sourceRef.current?.release()
      if (previewRef.current) URL.revokeObjectURL(previewRef.current)
    }
  }, [])

  async function chooseFile(
    file: File | undefined,
    sourceKind: 'camera' | 'library',
  ) {
    if (!file || !expectedSha || saving) return
    setError('')
    try {
      const [decoded, newCapturedAt] = await Promise.all([
        loadImageSource(file),
        readCaptureTime(file),
      ])
      if (!mounted.current) {
        decoded.release()
        return
      }
      sourceRef.current?.release()
      sourceRef.current = decoded
      setSource(decoded)
      setCaptureSource(sourceKind)
      setCapturedAt(newCapturedAt)
      setState({
        ...INITIAL_EDITOR_STATE,
        layer: {
          enabled: photo.layer.enabled,
          corner: photo.layer.corner,
        },
      })
    } catch {
      setError('無法開啟這張照片，請改選其他照片。')
    }
  }

  async function prepareReplacement() {
    if (!source || !expectedSha || busy || saving) return
    setBusy(true)
    setError('')
    try {
      const canvas = renderFieldVersion(source, {
        rotation: state.rotation,
        brightness: state.brightness,
      })
      const file = await canvasToJpeg(canvas)
      const sha256 = await sha256Hex(file)
      if (!mounted.current) return
      const url = URL.createObjectURL(file)
      if (previewRef.current) URL.revokeObjectURL(previewRef.current)
      previewRef.current = url
      setPreview(url)
      onPrepared({
        file,
        sha256,
        expectedSha256: expectedSha,
        captureSource,
        fieldEdit: {
          rotation: state.rotation,
          brightness: state.brightness,
        },
        capturedAt,
      })
    } catch {
      setError('無法處理這張照片，請重新選取後再試。')
    } finally {
      setBusy(false)
    }
  }

  function returnToEditor() {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current)
    previewRef.current = null
    setPreview('')
    onPrepared(null)
  }

  if (photo.report_references?.length)
    return (
      <section>
        <PhotoReportReferences photo={photo} />
        <Button type="button" onClick={onCancel}>
          取消
        </Button>
      </section>
    )

  if (preview) {
    return (
      <section aria-label="替換現場版確認" className="field-photo-replacement">
        <h3>更正現場版 2／2</h3>
        <img alt="替換現場版預覽" src={preview} />
        <p>更正者與時間會更新；原照片的圖層設定會保留。</p>
        {error && <Notice variant="error">{error}</Notice>}
        <Button
          disabled={saving}
          onClick={returnToEditor}
          type="button"
          variant="secondary"
        >
          上一步
        </Button>
      </section>
    )
  }

  if (source) {
    return (
      <PhotoEditor
        source={source}
        labels={photo.labels}
        state={state}
        busy={busy || saving}
        error={error}
        onChange={setState}
        onCancel={onCancel}
        onConfirm={() => void prepareReplacement()}
        title="更正現場版"
        confirmLabel="下一步：預覽現場版"
        allowLayerChange={false}
      />
    )
  }

  return (
    <section className="field-photo-replacement">
      <h3>替換現場版</h3>
      <p>替換後會標示更正者與更正時間，並保留原照片的圖層設定。</p>
      {hashError && <Notice variant="error">{hashError}</Notice>}
      <input
        accept="image/*"
        aria-label="使用相機替換現場照片"
        capture="environment"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          void chooseFile(file, 'camera')
        }}
        ref={cameraInput}
        type="file"
      />
      <input
        accept="image/*"
        aria-label="從相簿替換現場照片"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          void chooseFile(file, 'library')
        }}
        ref={libraryInput}
        type="file"
      />
      <div className="evidence-actions evidence-capture-pair">
        <Button
          disabled={saving || !expectedSha}
          onClick={() => cameraInput.current?.click()}
          type="button"
          variant="secondary"
        >
          拍照
        </Button>
        <Button
          disabled={saving || !expectedSha}
          onClick={() => libraryInput.current?.click()}
          type="button"
          variant="secondary"
        >
          從相簿選擇
        </Button>
      </div>
      <div className="evidence-actions">
        <Button
          disabled={saving}
          onClick={onCancel}
          type="button"
          variant="text"
        >
          取消
        </Button>
      </div>
    </section>
  )
}
