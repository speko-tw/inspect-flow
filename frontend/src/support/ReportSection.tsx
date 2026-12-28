import { Badge } from '../components'
import { Card } from '../components'
import { useEffect, useRef, useState } from 'react'

import { BottomBar, Button, Field, Input } from '../components'
import type { DeploymentContact } from '../deployment/api'
import { reportSiteHost, routePatternFor } from '../reportProblem'
import { SUPPORT_EMAIL } from '../support'
import { Form, FormSubmitButton, RequiredMark } from '../ui/Form'
import { UnsavedLeaveBox, useUnsavedNavigationGuard } from '../ui/navigation'
import { revealElement } from '../ui/reveal'
import { copyText } from './clipboard'
import { mailtoHref } from './contactLinks'
import {
  IMAGE_LIMIT,
  IMAGE_COUNT_LIMIT,
  REPORT_CATEGORIES,
  ReportFailure,
  sendReport,
  shrinkScreenshot,
  type ReportReceipt,
  waitPhrase,
} from './reportApi'
import './reportForm.css'

type Picture = { blob: Blob; url: string; id: number }

/** UDS-R18：先揭露，再移焦，避免瀏覽器二次捲動。 */
function focusOn(element: HTMLElement | null | undefined) {
  if (!element) return
  revealElement(element)
  element.focus({ preventScroll: true })
}

/** SUP-R49：只問類型、描述與回信方式，失敗不清空；成功改為收據。 */
export default function ReportSection({
  from,
  initialEmail = '',
  contacts = [],
}: {
  from: string | null
  initialEmail?: string
  contacts?: DeploymentContact[]
}) {
  const [category, setCategory] = useState('')
  const [description, setDescription] = useState('')
  const [email, setEmail] = useState(initialEmail)
  // 預填信箱不算使用者填寫；以首次渲染值比對，之後 props 變動也不會誤判。
  const [startEmail] = useState(initialEmail)
  const [name, setName] = useState('')
  const [proxy, setProxy] = useState(false)
  const [showContacts, setShowContacts] = useState(false)
  const [guide, setGuide] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [feedback, setFeedback] = useState('')
  const [fallback, setFallback] = useState(false)
  const [copied, setCopied] = useState('')
  const [receipt, setReceipt] = useState<ReportReceipt | null>(null)
  const [retry, setRetry] = useState('')
  const [pictures, setPictures] = useState<Picture[]>([])
  const [processing, setProcessing] = useState(false)
  const [imageError, setImageError] = useState('')
  const [sending, setSending] = useState(false)
  const [manualCopy, setManualCopy] = useState('')
  const pictureList = useRef<Picture[]>([])
  // PR-19：填過的內容離開前要確認；成功取得收據後內容已送出，不再保護。
  const leaveGuard = useUnsavedNavigationGuard(
    !receipt &&
      Boolean(
        category ||
        description.trim() ||
        name.trim() ||
        pictures.length ||
        email !== startEmail,
      ),
  )
  const sequence = useRef(0)
  const imageWork = useRef(Promise.resolve())
  const result = useRef<HTMLDivElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const copyBox = useRef<HTMLTextAreaElement>(null)
  const available = contacts.filter(
    (contact) => mailtoHref(contact.email) !== null,
  )
  const page = routePatternFor(from ?? '/support')
  const used = pictures.reduce(
    (total, picture) => total + picture.blob.size,
    0,
  )
  const domain = email.split('@')[1]?.toLowerCase()
  const usedMB = (used / 1048576).toFixed(2)
  const suggested = (
    {
      'gmial.com': 'gmail.com',
      'gamil.com': 'gmail.com',
      'hotmial.com': 'hotmail.com',
      'yaho.com.tw': 'yahoo.com.tw',
    } as Record<string, string>
  )[domain ?? '']

  useEffect(
    () => () => {
      pictureList.current.forEach((picture) =>
        URL.revokeObjectURL(picture.url),
      )
    },
    [],
  )

  useEffect(() => {
    if ((feedback || receipt) && result.current) {
      focusOn(result.current)
    }
  }, [feedback, receipt])

  useEffect(() => {
    if (manualCopy) copyBox.current?.select()
  }, [manualCopy])

  function clearValidError(key: string, value: string) {
    const controlled = [...value].some(
      (char) =>
        (/\p{C}/u.test(char) &&
          !(
            key === 'description' && '\n\r\t\u200b\u200c\u200d'.includes(char)
          )) ||
        (key !== 'description' && /[\u2028\u2029]/u.test(char)),
    )
    const valid =
      !controlled &&
      (key === 'category' ||
        (key === 'description' &&
          Boolean(value.trim()) &&
          value.length <= 2000) ||
        (key === 'name' && Boolean(value.trim()) && value.length <= 100) ||
        (key === 'email' &&
          /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(value) &&
          value.length <= 254))
    if (valid)
      setErrors((previous) => {
        const next = { ...previous }
        delete next[key]
        return next
      })
  }

  async function copy(text: string) {
    if (await copyText(text)) setCopied('已複製。')
    else {
      setManualCopy(text)
      setCopied('請在下方長按或按複製鍵，手動複製。')
    }
  }

  function addImages(files: File[]) {
    setImageError('')
    setProcessing(true)
    imageWork.current = imageWork.current
      .then(async () => {
        for (const file of files) {
          if (pictureList.current.length >= IMAGE_COUNT_LIMIT) {
            setImageError(
              `最多加入 ${IMAGE_COUNT_LIMIT} 張圖片，已加入的會保留。`,
            )
            break
          }
          try {
            const blob = await shrinkScreenshot(file)
            const size = pictureList.current.reduce(
              (n, p) => n + p.blob.size,
              0,
            )
            if (size + blob.size > IMAGE_LIMIT) {
              setImageError('這張圖片加不下，已加入的圖片會保留。')
              continue
            }
            const picture = {
              blob,
              url: URL.createObjectURL(blob),
              id: ++sequence.current,
            }
            pictureList.current = [...pictureList.current, picture]
            setPictures(pictureList.current)
          } catch (error) {
            setImageError(
              error instanceof Error ? error.message : '圖片無法處理。',
            )
          }
        }
      })
      .finally(() => setProcessing(false))
  }

  async function submit() {
    const invalid: Record<string, string> = {}
    if (!category) invalid.category = '請選擇一種問題。'
    if (!description.trim()) invalid.description = '請描述發生了什麼事。'
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) {
      invalid.email = '請輸入一個有效的信箱。'
    }
    if (proxy && !name.trim()) invalid.name = '請填姓名，窗口才知道要轉給誰。'
    setErrors(invalid)
    if (Object.keys(invalid).length) {
      const key = Object.keys(invalid)[0]
      focusOn(form.current?.querySelector<HTMLElement>(`[name="${key}"]`))
      return
    }
    if (category === 'notsys' && !guide) {
      setFeedback('請先找貴公司窗口；確定是系統問題時，仍可繼續回報。')
      return
    }
    setSending(true)
    setCopied('')
    setManualCopy('')
    setFeedback('')
    setFallback(false)
    try {
      await imageWork.current
      const body = new FormData()
      Object.entries({
        category,
        description,
        email,
        name: proxy ? name : '',
        page,
        retry,
      }).forEach(([key, value]) => body.append(key, value))
      pictureList.current.forEach((picture, index) => {
        body.append('images', picture.blob, `screenshot-${index + 1}.jpg`)
      })
      const response = await sendReport(body)
      if (response.status === 'simulated') {
        setFeedback('目前只模擬寄信，回報尚未送出。')
        setFallback(true)
      } else {
        setReceipt(response)
        if (response.retry) setRetry(response.retry)
      }
    } catch (error) {
      if (error instanceof ReportFailure && error.fields.length) {
        const labels: Record<string, string> = {
          category: '請選擇一種問題。',
          description: '請刪除不支援的控制字元，描述最多 2000 字。',
          email: '請輸入一個有效的信箱，不要加入姓名或換行。',
          name: '姓名最多 100 字，不能有換行或控制字元。',
        }
        const invalid: Record<string, string> = {}
        error.fields.forEach((path) => {
          const key = path.slice(1)
          invalid[key] = labels[key] ?? '請檢查這個欄位。'
        })
        setErrors(invalid)
        const key = Object.keys(invalid)[0]
        window.setTimeout(
          () =>
            focusOn(
              form.current?.querySelector<HTMLElement>(`[name="${key}"]`),
            ),
          0,
        )
      }
      const message =
        error instanceof ReportFailure && error.status === 429
          ? `送出次數較多，請等${waitPhrase(error.seconds ?? 60)}再試。`
          : error instanceof ReportFailure && error.status === 422
            ? '請檢查文字、信箱與圖片格式或大小，再試一次。'
            : '目前無法代寄，請稍後再試，或複製回報自行寄信。'
      setFeedback(message)
      setFallback(true)
    } finally {
      setSending(false)
    }
  }

  function clear() {
    pictureList.current.forEach((picture) => URL.revokeObjectURL(picture.url))
    pictureList.current = []
    setPictures([])
    setImageError('')
    setDescription('')
    setCategory('')
    setName('')
    setProxy(false)
    setReceipt(null)
    setRetry('')
    setFeedback('')
    setErrors({})
    setGuide(false)
    setCopied('')
    setManualCopy('')
    window.setTimeout(() => focusOn(document.getElementById('report')), 0)
  }

  function goContact() {
    const target = document.getElementById('contact')
    target?.scrollIntoView?.({ block: 'start' })
    target?.focus({ preventScroll: true })
  }

  return (
    <Card className="support-surface">
      <section
        aria-labelledby="support-report-heading"
        className="support-block"
        id="report"
        tabIndex={-1}
      >
        <h2 id="support-report-heading">
          <span aria-hidden="true" className="support-num">
            <Badge>3</Badge>
          </span>
          回報給開發商
        </h2>
        <p className="support-lead text-note">
          系統本身出問題時，才寫在這裡。帳號、密碼、不知道怎麼操作，
          請先找上面的窗口或說明。只要回答三個問題。
        </p>
        <div
          role="status"
          tabIndex={-1}
          ref={receipt ? result : undefined}
          className={receipt ? 'report-result' : 'support-feedback'}
        >
          {receipt ? (
            <Card>
              <h3>已收到你的回報</h3>
              <p>
                你的回報編號：<strong>{receipt.number}</strong>
              </p>
              <Button type="button" onClick={() => copy(receipt.number)}>
                複製編號
              </Button>
              <p>開發商會回信到：{email}</p>
              <p>急用請先打給貴公司窗口。</p>
              <div className="support-links">
                <Button type="button" onClick={goContact}>
                  看窗口電話
                </Button>
                <Button
                  type="button"
                  onClick={() => {
                    setReceipt(null)
                    window.setTimeout(
                      () => focusOn(document.getElementById('report-email')),
                      0,
                    )
                  }}
                >
                  信箱填錯了，改信箱再送一次
                </Button>
                <Button type="button" onClick={clear}>
                  再回報另一件
                </Button>
              </div>
            </Card>
          ) : null}
        </div>
        <UnsavedLeaveBox guard={leaveGuard} />
        {!receipt && (
          <Form
            ref={form}
            onSubmit={submit}
            noValidate
            className="support-report-form"
            onPaste={(event) => {
              if (sending) return
              const files = Array.from(event.clipboardData.files)
              if (files.length) {
                event.preventDefault()
                addImages(files)
              }
            }}
          >
            <fieldset disabled={sending} className="report-fields">
              <Card>
                <fieldset
                  className="report-question"
                  aria-describedby={
                    errors.category ? 'report-category-error' : undefined
                  }
                >
                  <legend>
                    1 你遇到的是哪一種？
                    <RequiredMark announce />
                  </legend>
                  <div className="report-options tpl-option-buttons">
                    {REPORT_CATEGORIES.map(([value, label]) => (
                      <label key={value} className="tpl-radio-option">
                        <input
                          type="radio"
                          name="category"
                          value={value}
                          checked={category === value}
                          aria-invalid={Boolean(errors.category)}
                          onChange={() => {
                            setCategory(value)
                            setGuide(false)
                            clearValidError('category', value)
                          }}
                        />
                        <span className="tpl-option-mark" aria-hidden="true">
                          ✓
                        </span>
                        {label}
                      </label>
                    ))}
                  </div>
                  {errors.category && (
                    <p
                      id="report-category-error"
                      role="alert"
                      className="field-error"
                    >
                      {errors.category}
                    </p>
                  )}
                  {category === 'notsys' && !guide && (
                    <div className="support-empty">
                      <Card>
                        <p>這類問題，貴公司窗口通常比開發商更快。</p>
                        <div className="support-links">
                          <Button type="button" onClick={goContact}>
                            找窗口
                          </Button>
                          <Button
                            type="button"
                            onClick={() => {
                              setGuide(true)
                              focusOn(
                                document.getElementById('report-description'),
                              )
                            }}
                          >
                            我確定是系統問題，繼續回報
                          </Button>
                        </div>
                      </Card>
                    </div>
                  )}
                </fieldset>
              </Card>
              <Card>
                <div className="report-question">
                  <label
                    htmlFor="report-description"
                    className="report-description-label"
                  >
                    <span>
                      2 發生了什麼事？
                      <RequiredMark announce />
                    </span>
                    <span
                      id="report-description-hint"
                      className="support-muted text-note"
                    >
                      寫下你在做什麼、預期如何、實際發生什麼。
                      有錯誤訊息請照著打。不要寫密碼或別人的個人資料。
                    </span>
                  </label>
                  <textarea
                    id="report-description"
                    name="description"
                    rows={6}
                    maxLength={2000}
                    required
                    value={description}
                    aria-invalid={Boolean(errors.description)}
                    aria-describedby={
                      errors.description
                        ? 'report-description-hint report-description-error'
                        : 'report-description-hint'
                    }
                    onChange={(event) => {
                      setDescription(event.target.value)
                      clearValidError('description', event.target.value)
                    }}
                  />
                  <p className="meta-data">{description.length} / 2000 字</p>
                  {errors.description && (
                    <p
                      id="report-description-error"
                      role="alert"
                      className="field-error"
                    >
                      {errors.description}
                    </p>
                  )}
                  <h3>附上畫面截圖（選填）</h3>
                  <ul className="report-pictures">
                    {pictures.map((picture, index) => (
                      <li key={picture.id}>
                        <img src={picture.url} alt={`附圖 ${index + 1}`} />
                        <Button
                          type="button"
                          onClick={() => {
                            URL.revokeObjectURL(picture.url)
                            pictureList.current = pictureList.current.filter(
                              (item) => item.id !== picture.id,
                            )
                            setPictures(pictureList.current)
                          }}
                        >
                          移除圖片 {index + 1}
                        </Button>
                      </li>
                    ))}
                  </ul>
                  <input
                    type="file"
                    accept="image/png,image/jpeg"
                    multiple
                    ref={fileInput}
                    hidden
                    onChange={(event) => {
                      addImages(Array.from(event.target.files ?? []))
                      event.target.value = ''
                    }}
                  />
                  <Button
                    type="button"
                    onClick={() => fileInput.current?.click()}
                  >
                    ＋ 加圖片
                  </Button>
                  <p className="support-muted text-note">
                    有圖通常查得比較快。手機可從相簿選，電腦可直接貼上。
                    PNG、JPEG，最多{' '}
                    <span className="report-count-unit">
                      {IMAGE_COUNT_LIMIT} 張
                    </span>
                    ， 系統會縮小圖片；請先遮住圖裡別人的個人資料。
                  </p>
                  <p role="status" className="meta-data report-image-usage">
                    {processing
                      ? '圖片處理中…'
                      : pictures.length
                        ? `已用 ${usedMB} / ${IMAGE_LIMIT / 1048576} MB`
                        : ''}
                  </p>
                  <p role="status" className="field-error">
                    {imageError}
                  </p>
                </div>
              </Card>
              <Card>
                <div className="report-question">
                  <Field
                    id="report-email"
                    label="3 開發商要回信到哪裡？"
                    required
                    error={errors.email}
                    hint="請填你平常收得到信的信箱。信箱只用來回覆這次回報，由開發商支援人員查看。"
                  >
                    <Input
                      name="email"
                      type="email"
                      autoComplete="email"
                      maxLength={254}
                      value={email}
                      onChange={(event) => {
                        setEmail(event.target.value)
                        clearValidError('email', event.target.value)
                      }}
                    />
                  </Field>
                  {suggested && (
                    <p>
                      你是不是要寫 {email.split('@')[0]}@{suggested}？
                      <Button
                        type="button"
                        onClick={() =>
                          setEmail(`${email.split('@')[0]}@${suggested}`)
                        }
                      >
                        改成這個
                      </Button>
                    </p>
                  )}
                  {available.length > 0 ? (
                    <>
                      <Button
                        type="button"
                        aria-expanded={showContacts}
                        onClick={() => setShowContacts(!showContacts)}
                      >
                        沒有自己的信箱？
                      </Button>
                      {showContacts && (
                        <div className="support-empty">
                          <Card>
                            <p>請選一位公司窗口代收，再由窗口轉告你。</p>
                            <div className="support-links">
                              {available.map((contact, index) => (
                                <Button
                                  key={index}
                                  type="button"
                                  onClick={() => {
                                    setEmail(contact.email ?? '')
                                    setProxy(true)
                                  }}
                                >
                                  {contact.title}：{contact.email}
                                </Button>
                              ))}
                            </div>
                          </Card>
                        </div>
                      )}
                    </>
                  ) : (
                    <p className="support-muted text-note">
                      沒有自己的信箱？可填主管或同事的信箱，請先徵得同意。
                    </p>
                  )}
                  {proxy && (
                    <>
                      <Field
                        id="report-name"
                        label="你的姓名（窗口才知道要轉給誰）"
                        required
                        error={errors.name}
                      >
                        <Input
                          name="name"
                          autoComplete="name"
                          maxLength={100}
                          value={name}
                          onChange={(event) => {
                            setName(event.target.value)
                            clearValidError('name', event.target.value)
                          }}
                        />
                      </Field>
                      <Button
                        type="button"
                        onClick={() => {
                          setProxy(false)
                          setEmail(initialEmail)
                        }}
                      >
                        改回我自己的信箱
                      </Button>
                    </>
                  )}
                </div>
              </Card>
              <details className="report-system">
                <summary>
                  系統會一起附上：頁面、網站、版本、時間、
                  裝置與瀏覽器、使用單位代號
                </summary>
                <dl>
                  <dt>頁面</dt>
                  <dd>{page}</dd>
                  <dt>網站</dt>
                  <dd>{reportSiteHost()}</dd>
                  <dt>版本與時間</dt>
                  <dd>送出時由系統記錄（UTC）</dd>
                  <dt>裝置與瀏覽器</dt>
                  <dd>只記種類與主要版本</dd>
                  <dt>使用單位代號</dt>
                  <dd>由系統附上</dd>
                </dl>
                <p>不會自動附上姓名、公司、專案資料，也不會自動截圖。</p>
              </details>
            </fieldset>
            <div
              role="status"
              tabIndex={-1}
              ref={result}
              className={feedback ? 'report-result' : 'support-feedback'}
            >
              {(feedback || receipt) && <Card>{feedback}</Card>}
            </div>
            {fallback && (
              <div className="support-empty">
                <Card>
                  <p>
                    你寫的內容與圖片都還在。圖片無法一起複製，寄信時請自己附上。
                  </p>
                  <p>也可直接寄信到：{SUPPORT_EMAIL}</p>
                  <div className="support-links">
                    <Button type="button" onClick={goContact}>
                      找公司窗口
                    </Button>
                    <Button type="button" onClick={() => copy(SUPPORT_EMAIL)}>
                      複製開發商信箱
                    </Button>
                    <Button
                      type="button"
                      onClick={() =>
                        copy(
                          [
                            `收件者：${SUPPORT_EMAIL}`,
                            `主旨：[InspectFlow] ${
                              REPORT_CATEGORIES.find(
                                ([value]) => value === category,
                              )?.[1] ?? ''
                            }`,
                            description,
                            `回信信箱：${email}（使用者自填，未驗證）`,
                            `代收轉告姓名：${proxy ? name : '無'}`,
                            `頁面：${page}`,
                            `網站：${reportSiteHost()}`,
                            '版本與時間：代寄時由系統記錄；自行寄信請補充。',
                          ].join('\n\n'),
                        )
                      }
                    >
                      複製整份回報
                    </Button>
                  </div>
                </Card>
              </div>
            )}
            <BottomBar desktopSticky>
              <FormSubmitButton
                className="btn btn-primary"
                disabled={processing}
                pendingContent="送出中…"
              >
                送出回報
              </FormSubmitButton>
            </BottomBar>
          </Form>
        )}
        <p role="status" className="support-feedback">
          {copied}
        </p>
        {manualCopy && (
          <label>
            可手動複製的內容
            <textarea readOnly value={manualCopy} ref={copyBox} rows={8} />
          </label>
        )}
      </section>
    </Card>
  )
}
