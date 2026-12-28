import { BottomBar } from '../components'
// 確認變更密碼（#1211、AUT-R59）。
//
// 需要登入且是原本發起變更的本人；設定新密碼後才生效，並登出其他裝置。
// 信中不含新密碼；這一頁才輸入新密碼。

import { useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'

import { Form, FormError, FormSubmitButton } from '../ui/Form'
import { Notice } from '../ui/Notice'
import { ROUTES } from '../routes'
import { outageErrorMessage } from '../http'
import AuthField from './AuthField'
import AuthHelpLink from './AuthHelpLink'
import AuthLayout from './AuthLayout'
import { ApiError } from './api'
import { confirmPasswordChange } from './mailFlowApi'
import { captureFragmentToken, discardHeldToken } from './mailToken'
import {
  INVALID_PASSWORD_CHANGE_LINK_MESSAGE,
  PASSWORD_INVALID_MESSAGE,
} from './mailMessages'
import './AuthSupport.css'

type Field = 'new' | 'confirm' | 'form'

export default function ConfirmPasswordChangePage() {
  const navigate = useNavigate()
  const token = useMemo(() => captureFragmentToken('change_password'), [])
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [problem, setProblem] = useState<{
    field: Field
    message: string
  } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [invalid, setInvalid] = useState(false)

  function fail(field: Field, message: string) {
    setProblem({ field, message })
    setAttempt((count) => count + 1)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setProblem(null)
    if (password === '') return fail('new', '請輸入新密碼。')
    if (confirmation === '') return fail('confirm', '請再輸入一次新密碼。')
    if (password !== confirmation) {
      return fail('confirm', '新密碼與確認密碼不一致。請重新輸入。')
    }
    try {
      await confirmPasswordChange(token ?? '', password)
      discardHeldToken()
      navigate(ROUTES.settings.path, {
        replace: true,
        state: { notice: '密碼已變更，其他裝置已登出。' },
      })
    } catch (caught) {
      const code = caught instanceof ApiError ? caught.code : undefined
      if (code === 'auth.invalid_mail_token') {
        discardHeldToken()
        setInvalid(true)
        return
      }
      if (code === 'auth.password_invalid') {
        return fail('new', PASSWORD_INVALID_MESSAGE)
      }
      fail(
        'form',
        outageErrorMessage(caught) ??
          '變更失敗。請稍後再試，或聯絡貴公司的系統管理員。',
      )
    }
  }

  if (token === null || invalid) {
    return (
      <AuthLayout title="確認變更密碼">
        <Notice variant="error" autoReveal={false}>
          {INVALID_PASSWORD_CHANGE_LINK_MESSAGE}
        </Notice>
        <Link className="btn btn-text" to={ROUTES.settings.path}>
          前往設定
        </Link>
        <AuthHelpLink from={ROUTES.confirmPasswordChange.path} />
      </AuthLayout>
    )
  }

  const type = showPassword ? 'text' : 'password'
  return (
    <AuthLayout
      title="設定新密碼"
      lead="設定後密碼才會生效，其他裝置會登出；目前這個裝置維持登入。"
    >
      <Form onSubmit={handleSubmit} noValidate>
        <AuthField
          id="confirm-password-new"
          label="新密碼"
          name="new-password"
          type={type}
          autoComplete="new-password"
          value={password}
          error={problem?.field === 'new' ? problem.message : null}
          focusRequest={attempt}
          onChange={(event) => {
            setPassword(event.target.value)
            if (problem?.field === 'new' && event.target.value !== '') {
              setProblem(null)
            }
          }}
        />
        <AuthField
          id="confirm-password-confirm"
          label="再輸入一次新密碼"
          name="confirm-password"
          type={type}
          autoComplete="new-password"
          value={confirmation}
          error={problem?.field === 'confirm' ? problem.message : null}
          focusRequest={attempt}
          onChange={(event) => {
            setConfirmation(event.target.value)
            if (problem?.field === 'confirm' && event.target.value !== '') {
              setProblem(null)
            }
          }}
        />
        <label className="settings-show-password">
          <input
            type="checkbox"
            checked={showPassword}
            onChange={(event) => setShowPassword(event.target.checked)}
          />
          顯示密碼
        </label>
        {problem?.field === 'form' ? (
          <FormError focusRequest={attempt} tabIndex={-1}>
            {problem.message}
          </FormError>
        ) : null}
        <BottomBar desktopSticky>
          <FormSubmitButton className="btn-primary">
            設定新密碼
          </FormSubmitButton>
        </BottomBar>
      </Form>
      <AuthHelpLink from={ROUTES.confirmPasswordChange.path} />
    </AuthLayout>
  )
}
