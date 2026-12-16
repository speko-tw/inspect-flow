import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router'

import AccessDeniedPage from '../../components/layout/AccessDeniedPage'
import { httpErrorMessage, isForbidden } from '../../http'
import { fieldErrorMessage, mapFieldErrors } from '../../ui/fieldErrors'
import {
  UnsavedLeaveBox,
  useUnsavedNavigationGuard,
} from '../../ui/navigation'
import { useSubmitGuard } from '../../ui/submitGuard'
import { ManagementApiError } from '../api'
import type { InspectionPoint, TemplateItem } from '../templates/api'
import { TemplateItemEditor } from '../templates/TemplateItemEditor'
import { validateItemFields } from '../templates/itemFieldValidation'
import {
  blankPoint,
  TEMPLATE_FIELD_ERROR_MESSAGES,
  templateFieldErrorBindings,
} from '../templates/templateEditorUtils'
import type { CreatedItemNotice } from './createdItemNotice'
import type { ProjectItemCreateApi } from './api'
import './ProjectItemLinks.css'

const EDIT_PERMISSION = 'project_inspection_item.edit'

// 同名是「名稱」這一欄的問題，錯誤要貼在名稱欄（owner 的 UX 標準），
// 所以這兩個碼不走一般的頁面錯誤句。
const NAME_CONFLICT_MESSAGES: Readonly<Record<string, string>> = {
  'project_inspection_item.duplicate_name':
    '這個專案已有同名查核項目，請換個名稱。',
  'project_inspection_item.inactive_name':
    '同名項目已停用，請換個名稱，或到「查核項目」清單的已停用區恢復它。',
}

function createErrorMessage(error: unknown): string {
  if (isForbidden(error)) return '你沒有權限在這個專案新增查核項目。'
  return httpErrorMessage(error, {
    codes: {
      'request.validation_failed': '請檢查項目名稱與查核項次的必填欄位。',
      'resource.not_found': '找不到這個專案，請返回專案重新選擇。',
    },
    fallback: '新增失敗，請稍後再試。',
  })
}

function updatePoint(
  points: InspectionPoint[],
  index: number,
  update: Partial<InspectionPoint>,
): InspectionPoint[] {
  return points.map((point, pointIndex) =>
    pointIndex === index ? { ...point, ...update } : point,
  )
}

function newDraftState() {
  return {
    title: '',
    instruction: '',
    inspectionPoints: [blankPoint(1, { stableClientKey: true })],
    photoDraft: { '0': '1' } as Record<string, string>,
  }
}

/**
 * IP-R34：內業不經範本庫，直接在專案內新增查核項目。
 * 欄位與結構沿用專案項目的編輯器；新增沒有任務使用，所以不需要
 * 修改頁的重新查核確認，驗證通過就直接送出。
 */
export default function ProjectItemCreatePage({
  api,
  viewerPermissions,
}: {
  api: ProjectItemCreateApi
  /** 專案有效權限碼；後端已把模組可使用總開關算進去（IP-R30）。 */
  viewerPermissions: string[]
}) {
  const { projectId = '' } = useParams()
  const navigate = useNavigate()
  const guard = useSubmitGuard()
  // 初始值只算一次，同時當作「有沒有改動」的比對基準。
  const [initial] = useState(newDraftState)
  const [baseline] = useState(() => JSON.stringify(initial))
  const [title, setTitle] = useState(initial.title)
  const [instruction, setInstruction] = useState(initial.instruction)
  const [inspectionPoints, setInspectionPoints] = useState(
    initial.inspectionPoints,
  )
  const [photoDraft, setPhotoDraft] = useState(initial.photoDraft)
  const [attemptedSave, setAttemptedSave] = useState(false)
  const [serverFieldErrors, setServerFieldErrors] = useState<
    Record<string, string>
  >({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmField, setConfirmField] = useState('')
  const [focusRequest, setFocusRequest] = useState<{
    id: number
    key: string
  } | null>(null)
  const focusRequestId = useRef(0)
  const [expansionRequest, setExpansionRequest] = useState<
    { id: number; keys: string[] } | undefined
  >()
  const expansionRequestId = useRef(0)
  const editorRootRef = useRef<HTMLDivElement>(null)

  const dirty =
    baseline !==
    JSON.stringify({ title, instruction, inspectionPoints, photoDraft })
  const leaveGuard = useUnsavedNavigationGuard(dirty)

  useEffect(() => {
    if (!error) return
    // 送出失敗的訊息在儲存鈕旁；捲入視野並聚焦，讓使用者看得到原因。
    const alert = editorRootRef.current?.querySelector<HTMLElement>(
      '.tpl-editor-footer [role="alert"]',
    )
    alert?.scrollIntoView?.({ block: 'nearest' })
    alert?.focus({ preventScroll: true })
  }, [error])

  function requestFocus(key: string) {
    focusRequestId.current += 1
    setFocusRequest({ id: focusRequestId.current, key })
  }

  const draft: TemplateItem = {
    system_id: projectId,
    sequence: 1,
    title,
    instruction,
    inspection_points: inspectionPoints,
  }
  const localErrors = attemptedSave
    ? validateItemFields(draft, photoDraft, { stablePointErrorKeys: true })
    : {}

  async function save() {
    if (!guard.enter()) return
    setBusy(true)
    setError('')
    const input = {
      title,
      instruction,
      inspection_points: structuredClone(
        inspectionPoints.map((point, index) => ({
          ...point,
          sequence: index + 1,
          evidence_requirements: [
            { min_count: Number(photoDraft[String(index)] ?? '1') },
          ],
        })),
      ),
    }
    try {
      const created = await api.create(projectId, input)
      const notice: CreatedItemNotice = { createdItemTitle: created.title }
      // 已存成功，不能再被「尚未儲存」的攔截擋下。
      leaveGuard.allowNavigation(() =>
        navigate(`/projects/${projectId}/inspection-items/${created.id}`, {
          state: notice,
        }),
      )
    } catch (caught) {
      handleSaveError(caught, input)
    } finally {
      guard.leave()
      setBusy(false)
    }
  }

  function handleSaveError(
    caught: unknown,
    input: { title: string; inspection_points: InspectionPoint[] },
  ) {
    const api409 =
      caught instanceof ManagementApiError && caught.status === 409
        ? NAME_CONFLICT_MESSAGES[caught.code ?? '']
        : undefined
    if (api409) {
      setServerFieldErrors({ title: api409 })
      requestFocus('title')
      return
    }
    if (
      caught instanceof ManagementApiError &&
      caught.status === 422 &&
      caught.fields?.length
    ) {
      // 路徑如 /inspection_points/0/title；以送出當下的草稿對應回欄位。
      const mapped = mapFieldErrors(
        caught.fields,
        templateFieldErrorBindings({ ...draft, ...input }, undefined, true),
      )
      const messages = Object.fromEntries(
        Object.entries(mapped.errors).map(([key, code]) => [
          key,
          fieldErrorMessage(code, TEMPLATE_FIELD_ERROR_MESSAGES),
        ]),
      )
      setServerFieldErrors(messages)
      expansionRequestId.current += 1
      setExpansionRequest({
        id: expansionRequestId.current,
        keys: Object.keys(messages),
      })
      setError(
        mapped.unmatched.length ? '查核項目未儲存，請檢查欄位內容。' : '',
      )
      const firstKey = Object.keys(messages)[0]
      if (firstKey) requestFocus(firstKey)
      return
    }
    setServerFieldErrors({})
    setExpansionRequest(undefined)
    setError(createErrorMessage(caught))
  }

  function submitItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setServerFieldErrors({})
    setExpansionRequest(undefined)
    setAttemptedSave(true)
    const invalid = validateItemFields(draft, photoDraft, {
      stablePointErrorKeys: true,
    })
    const firstErrorKey = Object.keys(invalid)[0]
    if (firstErrorKey) {
      requestFocus(firstErrorKey)
      // 讓編輯器展開有錯的項次卡片。
      const invalidPoints = inspectionPoints.flatMap((point, index) => {
        const prefix = `point:${point.clientKey ?? point.id ?? index}:`
        return Object.keys(invalid).some((key) => key.startsWith(prefix))
          ? [index]
          : []
      })
      return Promise.resolve(invalidPoints)
    }
    void save()
    return Promise.resolve(null)
  }

  if (!viewerPermissions.includes(EDIT_PERMISSION)) {
    return <AccessDeniedPage headingLevel={2} />
  }

  return (
    <section aria-label="新增專案查核項目">
      <p className="tpl-hint muted-text">
        {'直接在這個專案新增，不經過範本庫。存好後就能用在新任務；' +
          '想讓其他專案也能用，再到項目詳情的「範本操作」處理。'}
      </p>
      <div ref={editorRootRef}>
        <TemplateItemEditor
          addPoint={() =>
            setInspectionPoints((current) => [
              ...current,
              blankPoint(current.length + 1, { stableClientKey: true }),
            ])
          }
          cancelHref={`/projects/${projectId}/inspection-items`}
          cancelLabel="返回專案查核項目"
          clearPointServerErrors={(index) => {
            const point = inspectionPoints[index]
            const prefix = `point:${point?.clientKey ?? point?.id ?? index}:`
            setServerFieldErrors((current) =>
              Object.fromEntries(
                Object.entries(current).filter(
                  ([key]) => !key.startsWith(prefix),
                ),
              ),
            )
          }}
          confirmField={confirmField}
          contextLabel="專案查核項目 / 新增"
          dirty={dirty}
          errors={{ ...serverFieldErrors, ...localErrors }}
          expandPointsWithErrors={expansionRequest}
          focusRequest={focusRequest}
          heading="新增專案查核項目"
          itemDraft={draft}
          mode="create-item"
          nameRequired
          photoDraft={photoDraft}
          readOnly={false}
          removePoint={(index) => {
            setInspectionPoints((current) =>
              current
                .filter((_point, pointIndex) => pointIndex !== index)
                .map((point, pointIndex) => ({
                  ...point,
                  sequence: pointIndex + 1,
                })),
            )
            setPhotoDraft((current) => {
              const next: Record<string, string> = {}
              Object.entries(current).forEach(([key, value]) => {
                const pointIndex = Number(key)
                if (pointIndex < index) next[key] = value
                if (pointIndex > index) next[String(pointIndex - 1)] = value
              })
              return next
            })
          }}
          requestError={error}
          resetMode={() => {}}
          saveBusy={busy}
          saveItem={submitItem}
          saveLabel="新增查核項目"
          selected={null}
          setConfirmField={setConfirmField}
          setGuard={() => {}}
          setPhotoDraft={setPhotoDraft}
          stablePointErrorKeys
          systemId={projectId}
          updateDraft={(changes: Partial<TemplateItem>) => {
            if (changes.title !== undefined) {
              setTitle(changes.title)
              // 改了名稱就不再顯示舊的同名衝突。
              setServerFieldErrors((current) =>
                Object.fromEntries(
                  Object.entries(current).filter(([key]) => key !== 'title'),
                ),
              )
            }
            if (changes.instruction !== undefined) {
              setInstruction(changes.instruction)
            }
            setError('')
          }}
          updateField={(pointIndex, fieldIndex, changes) => {
            setInspectionPoints((current) =>
              current.map((point, index) =>
                index !== pointIndex
                  ? point
                  : {
                      ...point,
                      measurement_fields: point.measurement_fields.map(
                        (field, position) =>
                          position === fieldIndex
                            ? { ...field, ...changes }
                            : field,
                      ),
                    },
              ),
            )
            setError('')
          }}
          updateNumeric={(index, changes) =>
            setInspectionPoints((current) =>
              updatePoint(current, index, {
                numeric_standard: {
                  ...current[index].numeric_standard!,
                  ...changes,
                },
              }),
            )
          }
          updatePoint={(index, changes) =>
            setInspectionPoints((current) =>
              updatePoint(current, index, changes),
            )
          }
        />
      </div>
      <UnsavedLeaveBox guard={leaveGuard} />
    </section>
  )
}
