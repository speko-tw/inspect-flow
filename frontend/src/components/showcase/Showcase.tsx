import { useState, type ReactNode } from 'react'

import { BackLink } from '../../layout/BackLink'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { Notice } from '../../ui/Notice'
import {
  SHEET_STATUS_BADGES,
  type SheetBadgeStatus,
} from '../../ui/statusBadge'
import { OverdueBadge, SheetStatusBadge } from '../Badge'
import { BottomBar } from '../BottomBar'
import { Button } from '../Button'
import { ChipFilter, FloorFilter } from '../ChipFilter'
import { CountCards } from '../CountCards'
import { InfoRow } from '../InfoRow'
import { DangerAction, DangerZone } from '../DangerZone'
import { BadgeRow, DataTable, RowActions, type DataColumn } from '../DataTable'
import { EmptyState } from '../EmptyState'
import { Card } from '../Card'
import { Field } from '../Field'
import { Input } from '../Input'
import { JudgeButtons, type Judgement } from '../JudgeButtons'
import { NoBreak, keepTogether } from '../NoBreak'
import { PageHeader } from '../PageHeader'
import { SegmentedFilter } from '../SegmentedFilter'
import { ProgressMatrix } from '../ProgressMatrix'
import { StatusLine, StatusSentences } from '../StatusLine'
import { Tag } from '../Tag'
import { WizardLayout, WizardPreview, WizardSection } from '../WizardSection'
import {
  MATRIX_COLUMNS,
  countItems,
  floorItems,
  groupSummary,
  matrixRows,
  sheetRows,
  type ShowcaseData,
  type SheetRow,
} from './data'

/**
 * 元件展示頁（僅開發與測試）：每個元件的所有狀態，供截圖比對與版面量測。
 *
 * 每個 `data-showcase` 區塊是一個元件；量測腳本以它為單位回報違規。
 */
function Group({
  id,
  title,
  children,
}: {
  id: string
  title: string
  children: ReactNode
}) {
  return (
    <section className="showcase-group" data-showcase={id}>
      <h2>{title}</h2>
      {children}
    </section>
  )
}

function State({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="showcase-state">
      <h3>{title}</h3>
      {children}
    </div>
  )
}

function sheetColumns(): DataColumn<SheetRow>[] {
  return [
    {
      key: 'name',
      label: '分項名稱',
      card: 'title',
      render: (row) => (
        <>
          <strong>{row.name}</strong>
          <div className="showcase-sub">{keepTogether(row.sub)}</div>
        </>
      ),
    },
    {
      key: 'type',
      label: '類型',
      card: 'tags',
      fit: true,
      render: (row) => <Tag>{row.type}</Tag>,
    },
    {
      key: 'owner',
      label: '負責人',
      card: 'tags',
      fit: true,
      render: (row) => <Tag>{row.owner}</Tag>,
    },
    {
      key: 'status',
      label: '狀態',
      card: 'status',
      fit: true,
      render: (row) => {
        return (
          <BadgeRow>
            <SheetStatusBadge status={row.status as SheetBadgeStatus}>
              {row.progress ? ` ${row.progress}` : ''}
            </SheetStatusBadge>
            {row.overdue ? <OverdueBadge days={row.overdue} /> : null}
          </BadgeRow>
        )
      },
    },
    {
      key: 'next',
      label: '下一步',
      card: 'note',
      fit: true,
      render: (row) =>
        row.status === 'DRAFT' ? (
          <>
            <div>{row.next}</div>
            <RowActions>
              <Button variant="secondary">派出</Button>
              <Button variant="danger">刪除草稿</Button>
            </RowActions>
          </>
        ) : (
          row.next
        ),
    },
  ]
}

function Overview({ data }: { data: ShowcaseData }) {
  const items = countItems(data)
  return (
    <>
      <Group id="count-cards" title="可點計數卡列（CountCards）">
        <State title={`資料集：${data}`}>
          <CountCards
            label="專案進度摘要"
            items={items.map((item) => ({
              ...item,
              to: `/sheets?view=${item.key}`,
            }))}
          />
        </State>
        <State title="載入中">
          <CountCards
            label="專案進度摘要（載入中）"
            items={items.map((item) => ({
              ...item,
              count: null,
              to: '/sheets',
            }))}
          />
        </State>
        <State title="三張卡與不可點的純數字">
          <CountCards
            label="三張卡"
            items={[
              { key: 'a', label: '待填', count: 12, to: '/a' },
              {
                key: 'b',
                label: '缺失待處理',
                count: 0,
                tone: 'danger',
                to: '/b',
              },
              { key: 'c', label: '只讀數字', count: 3 },
            ]}
          />
        </State>
      </Group>
      <Group id="progress-matrix" title="系統 × 類型進度表（ProgressMatrix）">
        <State title={`資料集：${data}`}>
          <p className="showcase-sub">
            格子寫法：「6/8」＝8 張裡完成 6
            張；紅字是有缺失的張數；點格子看那一類。
          </p>
          <ProgressMatrix
            label="系統與類型的進度"
            columns={MATRIX_COLUMNS}
            rows={matrixRows(data)}
            cellTo={(row, column) =>
              `/sheets?system=${row.key}&type=${column.key}`
            }
          />
        </State>
        <State title="載入中">
          <ProgressMatrix
            label="系統與類型的進度"
            columns={MATRIX_COLUMNS}
            rows={[]}
            loading
          />
        </State>
      </Group>
    </>
  )
}

function Lists({ data }: { data: ShowcaseData }) {
  const rows = sheetRows(data)
  const [floor, setFloor] = useState('')
  const [view, setView] = useState('ALL')
  const [kinds, setKinds] = useState<string[]>(['intake'])
  const { floors, total } = floorItems(data)
  return (
    <>
      <Group id="chips" title="樓層鈕與篩選晶片（FloorFilter、ChipFilter）">
        <State title={`樓層（資料集：${data}）；可橫向捲動`}>
          <FloorFilter
            floors={floors}
            total={total}
            value={floor}
            onChange={setFloor}
          />
        </State>
        <State title="狀態晶片（單選，附張數）；與樓層並用">
          <ChipFilter
            label="狀態"
            value={view}
            onChange={setView}
            options={[
              { value: 'ALL', label: '全部', count: total },
              { value: 'PENDING', label: '待填', count: 7 },
              {
                value: 'INCOMPLETE',
                label: SHEET_STATUS_BADGES.IN_PROGRESS.label,
                count: 4,
              },
              { value: 'DONE', label: '完成', count: 0 },
              { value: 'OFF', label: '停用的條件', count: 2, disabled: true },
            ]}
          />
        </State>
        <State title="多選晶片">
          <ChipFilter
            mode="multi"
            label="類型"
            values={kinds}
            onChange={setKinds}
            options={[
              { value: 'intake', label: '進料', count: 16 },
              { value: 'build', label: '施工', count: 19 },
              { value: 'test', label: '測試', count: 7 },
            ]}
          />
        </State>
      </Group>
      <Group
        id="paired-list"
        title="成對清單：電腦表格、手機列卡（DataTable）"
      >
        <State title={`資料集：${data}（${rows.length} 筆）`}>
          <DataTable
            label="查驗單"
            rows={rows}
            rowKey={(row) => row.id}
            columns={sheetColumns()}
            groupHeader={(row, index) => {
              if (index > 0 && rows[index - 1]!.system === row.system)
                return null
              const { done, total, drafts } = groupSummary(rows, row.system)
              return (
                <>
                  {row.system}
                  <span className="showcase-group-meta">
                    {' '}
                    ·{' '}
                    <NoBreak>
                      {done}/{total}
                    </NoBreak>{' '}
                    完成
                    {drafts > 0 ? (
                      <>
                        （另有 <NoBreak>{drafts} 張</NoBreak>草稿，還沒派出）
                      </>
                    ) : null}
                  </span>
                </>
              )
            }}
            emptyState={
              <EmptyState
                kind="empty"
                subject="查驗單"
                description="開第一張查驗單，就會出現在這裡。"
                action={{ label: '＋ 開第一張查驗單', onClick: () => {} }}
              />
            }
          />
        </State>
        <State title="載入中">
          <DataTable
            label="查驗單"
            rows={[]}
            rowKey={(row: SheetRow) => row.id}
            columns={sheetColumns()}
            loading
          />
        </State>
      </Group>
    </>
  )
}

function Statuses() {
  return (
    <>
      <Group id="info-row" title="資訊列（InfoRow：一般與數字靠右）">
        <State title="數字靠右：說明在左、數字在右，一行一筆">
          <InfoRow
            label="還沒做完的單（草稿、待填、進行中）"
            value="32 張"
            align="end"
          />
          <InfoRow
            label="已查完、還沒收進報告的單（含缺失待處理）"
            value="20 張"
            align="end"
          />
          <InfoRow label="待核發的報告" value="2 份" align="end" />
        </State>
        <State title="一般：標籤在左、值在右（手機上下堆疊）">
          <InfoRow label="地點" value="臺北" />
        </State>
      </Group>
      <Group id="status-line" title="狀態句（StatusLine、StatusSentences）">
        <State title="一行：現在加下一步">
          <StatusLine
            now="共 42 張，7 張等現場填。"
            next="點名稱進到那一張。"
          />
        </State>
        <State title="一行：只有下一步（缺資料）">
          <StatusLine next="還沒有查驗單，按「＋ 開查驗單」。" />
        </State>
        <State title="一行：長句">
          <StatusLine
            now="共 1,234 張，207 張完成（已完成且沒有未改善缺失）；58 張有缺失，等處置。"
            next="有缺失→按「缺失待處理」；有可出報告→按「可出報告」。"
          />
        </State>
        <State title="三句">
          <StatusSentences
            is="施工查驗單"
            now="已填 3/4 項，1 項不符合"
            next="補完 1 項"
          />
        </State>
        <State title="三句：長文字">
          <StatusSentences
            is="地下二層冷凍機房之冷凍水主管避震軟管與支撐吊架安裝查驗單"
            now="已填 120/180 項，14 項不符合，其中 3 項為嚴重缺失"
            next="現場補完 60 項後完成查驗，再依缺失處置結果做成報告"
          />
        </State>
      </Group>
      <Group id="notice" title="訊息（Notice：成功、資訊、警告、錯誤）">
        <Notice variant="success" autoReveal={false}>
          已建立並派出 3 張。
        </Notice>
        <Notice variant="info" autoReveal={false}>
          查驗單＝這一次要查的一張單；檢查表＝事先印好的表。
        </Notice>
        <Notice variant="warning" autoReveal={false}>
          實測 <NoBreak>4.2 mm</NoBreak> 超出標準「≤ <NoBreak>3 mm</NoBreak>
          」，仍可判定為符合，請確認。
        </Notice>
        <Notice variant="error" autoReveal={false}>
          沒有建立任何一張單：地下二層冷凍機房之冷凍水主管避震軟管與支撐吊架的位置已停用。你填的內容還在。
        </Notice>
      </Group>
      <Group id="badges" title="狀態徽章（含 v0.8.0 的查驗單用語）">
        <div className="showcase-row">
          {(Object.keys(SHEET_STATUS_BADGES) as SheetBadgeStatus[]).map(
            (key) => (
              <SheetStatusBadge key={key} status={key} />
            ),
          )}
          <OverdueBadge days={3} />
        </div>
      </Group>
    </>
  )
}

function Judging() {
  const [value, setValue] = useState<Judgement | undefined>()
  return (
    <>
      <Group id="judge" title="判定大鈕（JudgeButtons）">
        <State title="初始：皆未選（可操作）">
          <JudgeButtons value={value} onChange={setValue} />
        </State>
        {(['PASS', 'FAIL', 'NA'] as const).map((selected) => (
          <State key={selected} title={`已選：${selected}`}>
            <JudgeButtons value={selected} onChange={() => {}} />
          </State>
        ))}
        <State title="錯誤：還沒選">
          <JudgeButtons onChange={() => {}} error="請選一個判定" />
        </State>
        <State title="停用">
          <JudgeButtons value="PASS" onChange={() => {}} disabled />
        </State>
      </Group>
    </>
  )
}

function Danger() {
  return (
    <Group id="danger-zone" title="危險區（DangerZone）">
      <State title="進行中、有紀錄：作廢與更正">
        <DangerZone description="這張單已有 12 項結果、5 張照片，不能刪除。進行中填錯某一項，直接改那一項。整張弄錯，可以作廢：紀錄保留，不算進度、不進報告。">
          <DangerAction
            description="作廢後不算進度、不進報告，紀錄還在。"
            action={<Button variant="danger">作廢這張單</Button>}
          />
        </DangerZone>
      </State>
      <State title="草稿：刪除與作廢並列（長說明）">
        <DangerZone description="這張單還沒派出。">
          <DangerAction
            description="刪除後無法復原，操作紀錄會保留；地下二層冷凍機房之冷凍水主管避震軟管與支撐吊架安裝查驗單不會再出現在清單。"
            action={<Button variant="danger">刪除這張單</Button>}
          />
          <DangerAction
            description="作廢後仍可恢復。"
            action={<Button variant="danger">作廢這張單</Button>}
          />
        </DangerZone>
      </State>
      <State title="沒有可做的動作：整區不出現">
        <DangerZone />
        <p className="showcase-sub">（上方沒有內容就是正確）</p>
      </State>
    </Group>
  )
}

function Wizard({ data }: { data: ShowcaseData }) {
  const [type, setType] = useState('build')
  const many = data === 'many' ? 200 : data === 'zero' ? 0 : 3
  const long = data === 'long'
  return (
    <Group id="wizard" title="精靈區段、預覽側欄與底部列（WizardLayout）">
      <WizardLayout
        actionsNote={
          many === 0 ? '還沒有可建立的查驗單：請先選檢查表。' : undefined
        }
        preview={
          <WizardPreview
            title={
              <>
                將建立 <NoBreak>{many} 張</NoBreak>查驗單
              </>
            }
          >
            <p>
              {long
                ? '地下二層冷凍機房之冷凍水主管避震軟管與支撐吊架安裝查驗單｜空調設備冷凍水與冷卻水循環管路系統'
                : '防振吊架｜空調設備防振安裝檢查表'}
            </p>
            <p className="showcase-sub">派出後，阿偉的手機會看到這張單。</p>
          </WizardPreview>
        }
        asideAction={<Button variant="secondary">取消</Button>}
        actions={
          <>
            <Button variant="secondary">先存草稿</Button>
            <Button variant="primary" disabled={many === 0}>
              建立並派出
            </Button>
          </>
        }
      >
        <WizardSection step={1} title="查什麼" done>
          <fieldset className="showcase-fieldset">
            <legend>
              類型
              <span aria-hidden="true" className="showcase-required">
                {' '}
                *
              </span>
            </legend>
            <ChipFilter
              label="類型"
              value={type}
              onChange={setType}
              options={[
                { value: 'intake', label: '進料' },
                { value: 'build', label: '施工' },
                { value: 'test', label: '測試' },
              ]}
            />
          </fieldset>
        </WizardSection>
        <WizardSection
          step={2}
          title="這次查的是"
          hint="分項名稱由系統產生：分項名稱｜檢查表名｜位置。"
        >
          <Field
            id="wizard-name"
            label="分項名稱"
            required
            hint="例：避震器、水管 200A"
          >
            <Input placeholder="防振吊架" />
          </Field>
        </WizardSection>
        <WizardSection step={3} title="誰去查">
          <Field id="wizard-owner" label="派給" required>
            <Input placeholder="阿偉" />
          </Field>
        </WizardSection>
      </WizardLayout>
    </Group>
  )
}

/** 欄位錯誤與鍵盤焦點：另用一組展示，方便截圖比對。 */
function FormStates() {
  return (
    <Group id="form-states" title="欄位狀態（錯誤、鍵盤焦點）">
      <State title="欄位錯誤：頁頂錯誤摘要加欄位紅框、欄位正下方的錯誤文字">
        <Notice variant="error" autoReveal={false}>
          <strong>還有 3 處要補</strong>
          ：請選檢查表、填分項名稱、選現場人員。
        </Notice>
        <Field
          id="state-name"
          label="分項名稱"
          required
          hint="例：避震器、水管 200A"
          error="請填分項名稱"
        >
          <Input />
        </Field>
      </State>
      <State title="鍵盤焦點（Tab 到的環）：按鈕、晶片、判定、數字卡">
        <div className="showcase-row" data-focus-demo>
          <Button variant="primary">暫存離開</Button>
          <Button variant="secondary">完成查驗</Button>
          <ChipFilter
            label="焦點示範"
            value="a"
            onChange={() => {}}
            options={[
              { value: 'a', label: '全部', count: 3 },
              { value: 'b', label: '待填', count: 1 },
            ]}
          />
        </div>
        <JudgeButtons value="PASS" onChange={() => {}} legend="焦點示範判定" />
      </State>
    </Group>
  )
}

function Bars() {
  return (
    <Group id="bottom-bar" title="底部固定列（BottomBar，展示頁以文流呈現）">
      <State title="一個操作">
        <BottomBar aria-label="一個操作">
          <Button variant="primary">暫存離開</Button>
        </BottomBar>
      </State>
      <State title="兩個操作：暫存離開是主要，完成查驗是次要且可按（缺項時帶到第一個沒填齊的項目）">
        <BottomBar aria-label="填寫操作" split="content">
          <Button variant="primary">暫存離開</Button>
          <Button variant="secondary">完成查驗（還剩 2 項）</Button>
        </BottomBar>
      </State>
      <State title="電腦側欄版：多一個只在電腦出現的取消（手機只有兩個）">
        <BottomBar
          aria-label="側欄操作"
          note="將建立 3 張查驗單"
          stacked
          desktopOnly={<Button variant="secondary">取消</Button>}
        >
          <Button variant="secondary">先存草稿</Button>
          <Button variant="primary">建立並派出</Button>
        </BottomBar>
      </State>
    </Group>
  )
}

/**
 * 介面十二條原則（UDS-R23～R43）的「對」的範例：每種共用樣式各一個，
 * 淺深色、375／1440 都以這一組截圖驗收（?c=principles）。
 */
function Principles() {
  const [scope, setScope] = useState('mine')
  const [zones, setZones] = useState<string[]>([
    '2F 東區',
    '示範位置'.repeat(10),
  ])
  const [confirming, setConfirming] = useState(true)
  return (
    <Group
      id="principles"
      title="十二條原則的範例（文字、選中、群組、卡片、返回、確認框、提示）"
    >
      <State title="清單頁標題：新增鈕在標題列右側">
        <PageHeader
          title="查驗單"
          description="這一次要查的一張單。"
          action={<Button variant="primary">＋ 開查驗單</Button>}
        />
      </State>
      <State title="可換行的多選晶片（位置多選）：44 高、選中填色＋粗體＋✓，不橫向捲動">
        <ChipFilter
          mode="multi"
          wrap
          label="位置"
          values={zones}
          onChange={setZones}
          options={[
            '1F 大廳',
            '2F 東區',
            '2F 西區',
            '3F 東區',
            '3F 西區',
            '4F 機房',
            '4F 屋頂',
            '5F 機房',
            '跨區／整棟',
            '示範位置'.repeat(10),
          ].map((name) => ({ value: name, label: name }))}
        />
      </State>
      <State title="字級五種與三種文字（名稱 18／16、必看資料、說明）">
        <p className="card-name">卡片主要名稱 18／700</p>
        <p className="item-name">表格內主要名稱 16／700</p>
        <p className="meta-data">
          施工｜空調系統｜1F 東區（必看資料：主文字色 14／500）
        </p>
        <p className="text-note">說明文字：灰字只留給補充說明（14／400）</p>
      </State>
      <State title="選中狀態：分段篩選實心主色、晶片與判定鈕填色加粗加 ✓">
        <SegmentedFilter
          label="範圍"
          value={scope}
          onChange={setScope}
          options={[
            { value: 'mine', label: '我的' },
            { value: 'all', label: '全部' },
          ]}
        />
        <JudgeButtons value="PASS" onChange={() => {}} />
        <JudgeButtons value="FAIL" onChange={() => {}} />
      </State>
      <State title="群組標題（樓層最前、· N 張）、卡片間距 12、返回連結">
        <BackLink to="/">返回我的查驗單</BackLink>
        <div className="group-project">示範廠機電工程</div>
        <div>
          <div role="heading" aria-level={3} className="group-heading">
            <span>1F</span>
            <span className="group-heading-count">· 2 張</span>
          </div>
          <div className="card-list">
            {['防振吊架', '消防泵浦 4'].map((name) => (
              <Card key={name}>
                <div className="card-lines">
                  <p className="card-name">{name}</p>
                  <p className="meta-data">施工｜空調系統｜1F 東區</p>
                  <p>派給 林志豪</p>
                </div>
              </Card>
            ))}
          </div>
        </div>
        <div>
          <div role="heading" aria-level={3} className="group-heading">
            <span>2F</span>
            <span className="group-heading-count">· 1 張</span>
          </div>
          <div className="card-list">
            <Card>
              <div className="card-lines">
                <p className="card-name">冷卻水塔試運轉</p>
                <p className="meta-data">測試｜空調系統｜2F 機房</p>
                <p>派給 王小明</p>
              </div>
            </Card>
            <Card selected onClick={() => {}}>
              <div className="card-lines">
                <p className="card-name">選中的卡片：排水管試水</p>
                <p className="meta-data">測試｜給排水系統｜2F 廁所</p>
                <p>派給 王小明</p>
              </div>
            </Card>
          </div>
        </div>
      </State>
      <State title="確認框（全框、無左側粗邊、不框中框）與提示框（內文主文字色、符號保留語意色）">
        {confirming ? (
          <ConfirmBox
            title="作廢這張查驗單？"
            confirmLabel="確認作廢"
            variant="danger"
            onCancel={() => setConfirming(false)}
            onConfirm={() => setConfirming(false)}
          >
            <p>作廢後不能再填，紀錄會保留。</p>
          </ConfirmBox>
        ) : (
          <Button onClick={() => setConfirming(true)}>再看一次確認框</Button>
        )}
        <Notice variant="success" autoReveal={false}>
          已完成查驗。下一步：查看缺失。
        </Notice>
        <Notice variant="warning" autoReveal={false}>
          還有 2 項沒填齊。
        </Notice>
      </State>
    </Group>
  )
}

/**
 * 真正的 sticky：一頁長表單加精靈，用來驗證底部列不蓋住輸入中的欄位。
 * `form`＝只有長表單；`short`＝內容很短的表單，後面還有兄弟元素（驗證底列不蓋到它）；
 * `view`＝檢視頁（電腦版底列不固定、手機才固定）。
 */
function Sticky({
  data,
  mode,
}: {
  data: ShowcaseData
  mode: 'all' | 'form' | 'short' | 'view'
}) {
  const fields = mode === 'short' ? 2 : 14
  const desktopSticky = mode !== 'view'
  return (
    <>
      <Group
        id="sticky-form"
        title={
          mode === 'view'
            ? '檢視頁：電腦版底列不固定，手機才固定底部'
            : '底部列不蓋住輸入中的欄位'
        }
      >
        {Array.from({ length: fields }, (_, index) => (
          <Field
            key={index}
            id={`sticky-field-${index}`}
            label={`欄位 ${index + 1}`}
            hint="說明文字在欄位下方"
          >
            <Input />
          </Field>
        ))}
        {/* 電腦版固定底列只給表單與精靈（desktopSticky）；手機一律固定在底部。 */}
        <BottomBar aria-label="表單操作" desktopSticky={desktopSticky}>
          <Button variant="secondary">先存草稿</Button>
          <Button variant="primary">送出</Button>
        </BottomBar>
      </Group>
      {mode === 'short' || mode === 'view' ? (
        <section data-after className="showcase-group">
          <h2>底列後面的兄弟元素</h2>
          <p>底列不得蓋到這一段內容。</p>
        </section>
      ) : null}
      {mode === 'all' ? <Wizard data={data} /> : null}
    </>
  )
}

export function Showcase({
  data,
  only,
}: {
  data: ShowcaseData
  only?: string
}) {
  const sticky = only?.startsWith('sticky') ?? false
  const principles = only === 'principles'
  return (
    <main
      className="showcase-page"
      data-showcase-static={sticky ? undefined : ''}
    >
      <h1>元件展示（僅開發與測試）</h1>
      <p className="showcase-sub">
        資料集：{data}。每個元件的所有狀態都在這一頁，供截圖比對與版面量測。
      </p>
      {sticky ? (
        <Sticky
          data={data}
          mode={
            only === 'sticky-form'
              ? 'form'
              : only === 'sticky-short'
                ? 'short'
                : only === 'sticky-view'
                  ? 'view'
                  : 'all'
          }
        />
      ) : principles ? (
        <Principles />
      ) : (
        <>
          <Statuses />
          <Overview data={data} />
          <Lists data={data} />
          <Judging />
          <Danger />
          <Wizard data={data} />
          <FormStates />
          <Principles />
          <Bars />
        </>
      )}
    </main>
  )
}
