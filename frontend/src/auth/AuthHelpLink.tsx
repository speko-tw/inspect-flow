import { Link } from 'react-router'

import { ROUTES } from '../routes'

/**
 * 「需要協助？」連到支援頁的聯絡窗口（SUP-R13）。`from` 固定用傳入的
 * 路徑而不是目前網址，避免把帶 token 的連結寫進導覽狀態（AUT-R57）。
 */
export default function AuthHelpLink({ from }: { from: string }) {
  return (
    <Link
      className="btn btn-text"
      state={{ from }}
      to={{ pathname: ROUTES.support.path, hash: '#contact' }}
    >
      需要協助？
    </Link>
  )
}
