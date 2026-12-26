import { useId, type ReactNode } from 'react'

import { BottomBar } from './BottomBar'
import { keepTogether } from './NoBreak'
import styles from './shell.module.css'

/**
 * 精靈區段：一頁多段的其中一段（例：① 查什麼 ② 這次查的是 ③ 誰去查）。
 *
 * 編號圓點只是視覺；段落以標題命名、整頁用 `WizardLayout` 並排預覽。
 * `done` 的段落編號換成 ✓，仍是同一段內容、不收合（開查驗單三段同頁
 * 一次看完，不跳頁）。
 */
export function WizardSection({
  step,
  title,
  hint,
  done = false,
  children,
}: {
  step: number
  title: string
  /** 段落標題下的一句說明。 */
  hint?: ReactNode
  done?: boolean
  children: ReactNode
}) {
  const id = useId()
  return (
    <section
      className={styles.wizardSection}
      aria-labelledby={id}
      data-done={done || undefined}
    >
      <header className={styles.wizardHead}>
        <span className={styles.wizardStep} aria-hidden="true">
          {done ? '✓' : step}
        </span>
        <h2 id={id} className={styles.wizardTitle}>
          <span className="visually-hidden">第 {step} 段：</span>
          {title}
          {done ? <span className="visually-hidden">（已填好）</span> : null}
        </h2>
      </header>
      {hint ? <p className={styles.wizardHint}>{keepTogether(hint)}</p> : null}
      <div className={styles.wizardBody}>{children}</div>
    </section>
  )
}

/**
 * 預覽側欄的內容：「將建立 N 張查驗單」與派出後會怎樣。
 * 放在 `WizardLayout` 的 `preview`。
 */
export function WizardPreview({
  title,
  children,
}: {
  title: ReactNode
  children?: ReactNode
}) {
  return (
    <section className={styles.wizardPreview}>
      <h2 className={styles.wizardPreviewTitle}>{keepTogether(title)}</h2>
      {children}
    </section>
  )
}

/**
 * 精靈版面：左邊各段、右邊預覽與動作。
 *
 * - 電腦：預覽加動作是一張吸頂的側欄，動作垂直排列（主要鈕在最後）；
 *   可多一個只在電腦出現的［取消］（`asideAction`）。
 * - 手機：預覽接在各段之後，動作變成底部固定列（`BottomBar`，最多兩個），
 *   不蓋住輸入中的欄位；取消由頁首的返回承擔（UDS-R24、UDS-R42 第 1 條）。
 */
export function WizardLayout({
  children,
  preview,
  actions,
  asideAction,
  actionsLabel = '送出操作',
  actionsNote,
}: {
  children: ReactNode
  preview: ReactNode
  /** 動作按鈕（手機也會出現，至多兩個，最後一個是主要）。 */
  actions: ReactNode
  /** 只在電腦側欄出現的退出類操作（例：［取消］）；手機改用頁首返回。 */
  asideAction?: ReactNode
  actionsLabel?: string
  /** 底部列上方的一行說明；停用原因也放這裡（UDS-R27）。 */
  actionsNote?: ReactNode
}) {
  return (
    <div className={styles.wizard}>
      <div className={styles.wizardMain}>{children}</div>
      <div className={styles.wizardAside}>
        {preview}
        <BottomBar
          aria-label={actionsLabel}
          stacked
          note={actionsNote}
          desktopOnly={asideAction}
        >
          {actions}
        </BottomBar>
      </div>
    </div>
  )
}
