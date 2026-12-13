import { Button } from '../../../components'
import TemporaryPassword from '../../TemporaryPassword'

/**
 * 新增帳號精靈的完成頁。臨時密碼離開頁面就看不到，所以放在標題
 * 正下方、最先看到的位置；重新套用職務時沒有密碼可顯示。
 * 按鈕列依 UDS-R24：退出類在左、唯一的主要動作在最右。
 */
export function WizardDoneStep({
  existingAccount,
  createdName,
  createdUsername,
  temporaryPassword,
  onStartAnother,
  onBackToList,
  onViewCreated,
}: {
  existingAccount: boolean
  createdName: string
  createdUsername: string
  temporaryPassword: string
  onStartAnother: () => void
  onBackToList: () => void
  onViewCreated: () => void
}) {
  return (
    <section aria-label="建立完成">
      <h2>{existingAccount ? '職務已套用' : `已建立帳號：${createdName}`}</h2>
      {/* 臨時密碼離開就看不到，所以放在標題正下方最先看到。 */}
      {!existingAccount && (
        <>
          <p>帳號：{createdUsername}</p>
          <p>他第一次登入必須先改成自己的密碼。離開此頁後就看不到這組密碼。</p>
          <TemporaryPassword password={temporaryPassword} />
        </>
      )}
      <p>
        {existingAccount
          ? `${createdName}的職務與權限設定已完成。`
          : `${createdName}的帳號與權限設定已完成。`}
      </p>
      <p>
        {existingAccount
          ? '下一步可以查看此人的能力摘要。'
          : '下一步可以新增另一個帳號，或查看這個帳號的能力摘要。'}
      </p>
      <div className="wizard-done-actions">
        <Button onClick={onBackToList} type="button">
          返回帳號清單
        </Button>
        {!existingAccount && (
          <Button onClick={onStartAnother} type="button">
            新增另一個帳號
          </Button>
        )}
        <Button onClick={onViewCreated} type="button" variant="primary">
          查看這個帳號的能力
        </Button>
      </div>
    </section>
  )
}
