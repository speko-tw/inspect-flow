import { useId, type ReactNode } from 'react'

import { Card } from '../components'

/** 本頁卡片只承載一個設定主題，避免偏好與表單混成同一區塊。 */
export function SettingsSection({
  children,
  labelledBy,
}: {
  children: ReactNode
  labelledBy?: string
}) {
  return (
    <Card className="personal-settings-card" aria-labelledby={labelledBy}>
      {children}
    </Card>
  )
}

/** 保留欄位群組名稱與說明，但由設定卡片標題提供唯一可見層級。 */
export function SettingsFields({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children: ReactNode
}) {
  const descriptionId = useId()

  return (
    <fieldset
      aria-describedby={description ? descriptionId : undefined}
      className="personal-settings-fields"
    >
      <legend className="visually-hidden">{title}</legend>
      {description ? (
        <p
          className="personal-settings-fields__description"
          id={descriptionId}
        >
          {description}
        </p>
      ) : null}
      <div className="personal-settings-fields__controls">{children}</div>
    </fieldset>
  )
}
