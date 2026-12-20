import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'

import { Notice } from '../ui/Notice'
import type { Company } from './api'
import { CompanyBasics } from './CompanyBasics'
import { CompanyContacts } from './CompanyContacts'
import { CompanyLogo } from './CompanyLogo'
import { CompanyPeople } from './CompanyPeople'
import {
  getCompanyChecks,
  VENDOR_MISSING_LABELS,
  type CompanyChecks,
} from './companyVendorApi'
import './company-detail.css'

type SectionId = 'basics' | 'contacts' | 'logo'

/**
 * DOM-R90：公司詳情的各資料區塊。基本資料與聯絡窗口各自
 * 修改與儲存，同一時間只開一個；未儲存狀態由上層合併成離開頁面的確認。
 */
export function CompanyDetail({
  company,
  onCompanyChange,
  onDirty,
  onEditingChange,
  dangerActions,
  onPeopleLoaded,
}: {
  company: Company
  onCompanyChange: (company: Company) => void
  onDirty: (dirty: boolean) => void
  /** 有區塊正在修改時回報 true，讓頁面鎖住停用／啟用公司。 */
  onEditingChange: (editing: boolean) => void
  dangerActions?: ReactNode
  onPeopleLoaded?: (count: number) => void
}) {
  // 以公司為生命週期：切換公司時各區塊重新載入、不沿用舊草稿。
  return (
    <CompanyDetailSections
      key={company.id}
      company={company}
      onCompanyChange={onCompanyChange}
      onDirty={onDirty}
      onEditingChange={onEditingChange}
      dangerActions={dangerActions}
      onPeopleLoaded={onPeopleLoaded}
    />
  )
}

function CompanyDetailSections({
  company,
  onCompanyChange,
  onDirty,
  onEditingChange,
  dangerActions,
  onPeopleLoaded,
}: {
  company: Company
  onCompanyChange: (company: Company) => void
  onDirty: (dirty: boolean) => void
  onEditingChange: (editing: boolean) => void
  dangerActions?: ReactNode
  onPeopleLoaded?: (count: number) => void
}) {
  const [activeSection, setActiveSection] = useState<SectionId | null>(null)
  const [dirty, setDirty] = useState<Record<string, boolean>>({})
  const [checks, setChecks] = useState<CompanyChecks | null>(null)
  const sequence = useRef(0)

  const refreshChecks = useCallback(() => {
    const current = ++sequence.current
    return (
      getCompanyChecks(company.id)
        .then((result) => {
          if (current === sequence.current) setChecks(result)
        })
        // 提示只是輔助，載入失敗不打擾各區塊自己的操作。
        .catch(() => undefined)
    )
  }, [company.id])

  useEffect(() => {
    void refreshChecks()
    return () => {
      sequence.current += 1
    }
  }, [refreshChecks])

  const editing = activeSection !== null
  useEffect(() => {
    onEditingChange(editing)
  }, [editing, onEditingChange])

  const anyDirty = Object.values(dirty).some(Boolean)
  useEffect(() => {
    onDirty(anyDirty)
  }, [anyDirty, onDirty])

  const section = (id: SectionId) => ({
    activeSection,
    onActiveSectionChange: (next: string | null) =>
      setActiveSection(next as SectionId | null),
    onDirty: (value: boolean) =>
      setDirty((old) => (old[id] === value ? old : { ...old, [id]: value })),
    onChanged: () => void refreshChecks(),
  })

  const missing = (checks?.missing_for_vendor ?? []).map(
    (path) => VENDOR_MISSING_LABELS[path] ?? path,
  )

  return (
    <div className="company-detail">
      {missing.length > 0 && (
        <Notice variant="info" autoReveal={false}>
          要把這家公司加入專案作為廠商，還需要補齊：{missing.join('、')}
          。現在不影響其他使用。
        </Notice>
      )}
      {activeSection !== null && (
        <p id="company-edit-lock" className="field-hint">
          請先儲存或取消正在修改的區塊，才能修改其他區塊。
        </p>
      )}
      <CompanyBasics
        {...section('basics')}
        company={company}
        checks={checks}
        onCompanyChange={onCompanyChange}
      >
        <CompanyLogo
          embedded
          companyId={company.id}
          onDirty={section('logo').onDirty}
        />
      </CompanyBasics>
      <CompanyContacts {...section('contacts')} companyId={company.id} />
      <CompanyPeople companyId={company.id} onPeopleLoaded={onPeopleLoaded} />
      <section
        className="company-section company-danger-actions"
        aria-labelledby="company-danger-heading"
      >
        <h2 id="company-danger-heading">危險操作</h2>
        {dangerActions}
      </section>
    </div>
  )
}
