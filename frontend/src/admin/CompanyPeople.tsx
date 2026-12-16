import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { Notice } from '../ui/Notice'
import {
  getCompanyUsers,
  managementErrorMessage,
  type CompanyUser,
} from './api'

/** DOM-R：公司聯絡窗口與可登入的旗下人員分區呈現。 */
export function CompanyPeople({
  companyId,
  onPeopleLoaded,
}: {
  companyId: string
  onPeopleLoaded?: (count: number) => void
}) {
  const [people, setPeople] = useState<CompanyUser[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let active = true
    void getCompanyUsers(companyId)
      .then((response) => {
        if (active) {
          setPeople(response.items)
          onPeopleLoaded?.(response.items.length)
        }
      })
      .catch((caught) => {
        if (active) setError(managementErrorMessage(caught))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [companyId, onPeopleLoaded, revision])

  function retry() {
    setLoading(true)
    setError('')
    setRevision((value) => value + 1)
  }

  return (
    <section
      className="company-section"
      aria-labelledby="company-people-heading"
    >
      <h2 id="company-people-heading">旗下人員</h2>
      <p>旗下人員是連結到公司的系統帳號；聯絡窗口是聯絡資料，不能登入。</p>
      {error && (
        <>
          <Notice variant="error">{error}</Notice>
          <button className="btn" onClick={retry} type="button">
            重新載入旗下人員
          </button>
        </>
      )}
      {people.length > 0 && (
        <table aria-label="旗下人員" className="company-people-table">
          <thead>
            <tr>
              <th scope="col">姓名</th>
              <th scope="col">帳號名稱</th>
              <th scope="col">狀態</th>
            </tr>
          </thead>
          <tbody>
            {people.map((person) => (
              <tr key={person.id}>
                <th scope="row" data-label="姓名">
                  <Link to={`/users/${encodeURIComponent(person.id)}`}>
                    {person.name_zh || person.username}
                  </Link>
                </th>
                <td data-label="帳號名稱">{person.username}</td>
                <td data-label="狀態">
                  <span
                    className={
                      person.is_active
                        ? 'company-person-status is-active'
                        : 'company-person-status is-inactive'
                    }
                  >
                    {person.is_active ? '啟用' : '停用'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!loading && !error && people.length === 0 && <p>目前沒有旗下人員。</p>}
      {loading && <p role="status">正在載入旗下人員…</p>}
    </section>
  )
}
