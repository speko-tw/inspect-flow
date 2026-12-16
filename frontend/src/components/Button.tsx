import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'

import styles from './components.module.css'

/** 四層按鈕語彙；dangerConfirm只給確認框，舊名稱維持原用途相容。 */
export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'text'
  | 'danger'
  | 'dangerConfirm'
  | 'tertiary'
  | 'destructive'
  | 'destructiveOutline'

/**
 * 依優先順序呈現操作，載入時阻擋重複觸發。
 * @remarks 對應 UDS-R04、R05。
 */
export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: ButtonVariant
    loading?: boolean
    loadingText?: ReactNode
    children: ReactNode
  }
>(function Button(
  {
    variant = 'secondary',
    loading = false,
    loadingText = '載入中…',
    disabled = false,
    children,
    className,
    onClick,
    ...props
  },
  ref,
) {
  const legacy =
    variant === 'text'
      ? 'tertiary'
      : variant === 'danger'
        ? 'destructiveOutline'
        : variant === 'dangerConfirm'
          ? 'destructive'
          : variant
  const appearance =
    legacy === 'primary'
      ? 'btn-primary'
      : legacy === 'tertiary'
        ? 'btn-text'
        : legacy === 'destructive'
          ? 'btn-danger'
          : legacy === 'destructiveOutline'
            ? 'btn-danger-outline'
            : 'btn-secondary'
  const isDisabled = disabled || loading
  const handleClick: typeof onClick = (event) => {
    if (isDisabled) return
    onClick?.(event)
  }

  return (
    <button
      {...props}
      ref={ref}
      type={legacy === 'destructiveOutline' ? 'button' : props.type}
      data-shared-button
      aria-busy={loading || undefined}
      className={['btn', appearance, styles.button, styles[legacy], className]
        .filter(Boolean)
        .join(' ')}
      disabled={isDisabled}
      onClick={handleClick}
    >
      <span className="button-content" aria-hidden={loading || undefined}>
        {children}
      </span>
      {loading && <span className="button-loading">{loadingText}</span>}
    </button>
  )
})
