import assert from 'node:assert/strict'
import { test } from 'node:test'
import { scanSource } from './check-button-copy.mjs'

test('按鈕禁止詞與確認框標籤都會列出來源位置', () => {
  const result = scanSource(
    'src/demo.tsx',
    `
    <><button>確定</button><Button>送出</Button>
    <ConfirmBox confirmLabel="完成" cancelLabel="取消" /></>`,
  )
  assert.deepEqual(
    result.findings.map((item) => item.label),
    ['確定', '送出', '完成'],
  )
  assert.equal(result.findings[0]?.line, 2)
})

test('組合文字不是裸詞，條件分支各自檢查，不掃一般段落', () => {
  const result = scanSource(
    'src/demo.tsx',
    `
    <><p>確定</p><button>確認<span>刪除</span></button>
    <Button>{busy ? '完成' : '儲存公司名稱'}</Button></>`,
  )
  assert.deepEqual(
    result.findings.map((item) => item.label),
    ['完成'],
  )
})

test('同義詞與動態標籤保留可複核證據', () => {
  const result = scanSource(
    'src/demo.tsx',
    `
    <><Button>建立專案</Button><Button>編輯角色</Button>
    <Button>放棄照片</Button><Button>繼續編輯</Button>
    <Button>重新讀取結果</Button><Button>{label}</Button></>`,
  )
  assert.equal(result.findings.length, 4)
  assert.equal(result.dynamicLabels, 1)
})

test('專用編修器的確認例外不能外溢到其他頁', () => {
  const source = '<button>確認</button>'
  assert.equal(
    scanSource('src/admin/evidence/OfficePhotoEditor.tsx', source).findings
      .length,
    0,
  )
  assert.equal(
    scanSource('src/admin/users/UsersPage.tsx', source).findings.length,
    1,
  )
})

test('規格例外及讀取／寫入重試依語意區分', () => {
  const result = scanSource(
    'src/demo.tsx',
    `
    <><Button>保留任務</Button><Button>開啟專案</Button>
    <Button>確認完成任務</Button><Button>知道了</Button>
    <Button onClick={() => reload()}>重試</Button>
    <Button onClick={() => upload()}>重試</Button></>`,
  )
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.reason ?? '', /讀取重試/)
})

test('圖示按鈕名稱也要檢查，解析失敗不能假報沒有違規', () => {
  const result = scanSource('src/demo.tsx', '<IconButton aria-label="更多" />')
  assert.equal(result.findings[0]?.label, '更多')
  assert.throws(() => scanSource('src/demo.tsx', '<Button>'), /無法解析/)
  assert.doesNotThrow(() =>
    scanSource(
      'src/generic.ts',
      'export const identity = <T>(value: T) => value',
    ),
  )
})

test('同一卡片操作列三顆主要鈕要列數量候選與來源', () => {
  const result = scanSource(
    'src/CardProbe.tsx',
    `
    <div className="card-actions">
      <button className="btn-primary">新增專案</button>
      <button className="btn-primary">儲存資料</button>
      <button className="btn-primary">派出任務</button>
    </div>`,
  )
  assert.equal(result.candidates.length, 1)
  assert.equal(result.candidates[0]?.line, 2)
  assert.equal(result.candidates[0]?.counts.primary, 3)
  assert.equal(result.candidates[0]?.counts.visible, 3)
  assert.match(result.candidates[0]?.reason ?? '', /visible=3>2/)
})

test('電腦操作列允許兩次要加一主要，手機底列與卡片依不同矩陣', () => {
  const buttons = `<Button>取消</Button><Button>上一步</Button>
    <Button variant="primary">儲存資料</Button>`
  const desktop = scanSource(
    'src/Probe.tsx',
    `<div className="form-actions">${buttons}</div>`,
  )
  assert.equal(desktop.candidates.length, 0)
  assert.equal(desktop.manual.length, 0)
  assert.equal(
    scanSource(
      'src/Probe.tsx',
      `<div className="mobile-bottom-actions">${buttons}</div>`,
    ).candidates.length,
    1,
  )
  assert.equal(
    scanSource('src/Probe.tsx', '<Card><Button>查看專案</Button></Card>')
      .candidates.length,
    0,
  )
})

test('條件分支與map不累加成可見數量，改列待人工核對', () => {
  const result = scanSource(
    'src/Probe.tsx',
    `
    <div className="actions">
      {editing ? <Button variant="primary">儲存資料</Button> :
        <Button variant="primary">新增資料</Button>}
      {rows.map(row => <Button>{row.name}</Button>)}
    </div>`,
  )
  assert.equal(result.candidates.length, 0)
  assert.equal(result.manual.length, 1)
  assert.match(result.manual[0]?.reason ?? '', /map／迴圈/)
})

test('單一元件頁級主要鈕計數不包含確認框或卡片操作', () => {
  const result = scanSource(
    'src/Page.tsx',
    `
    function Page() { return <main>
      <Button variant="primary">新增專案</Button>
      <Button variant="primary">新增任務</Button>
      <ConfirmBox><Button variant="primary">確認刪除</Button></ConfirmBox>
      <div className="actions"><Button variant="primary">儲存資料</Button></div>
    </main> }`,
  )
  assert.equal(result.candidates.length, 1)
  assert.equal(result.candidates[0]?.scope, 'page')
  assert.equal(result.candidates[0]?.counts.primary, 2)
})

test('隱藏列不算可見，條件祖先及動態層級只列待核對', () => {
  const hidden = scanSource(
    'src/Probe.tsx',
    `
    <section hidden><div className="actions">
      <Button variant="primary">新增專案</Button>
      <Button variant="primary">新增任務</Button>
    </div></section>`,
  )
  assert.equal(hidden.candidates.length, 0)
  const conditional = scanSource(
    'src/Probe.tsx',
    `
    <>{show && <div className="actions">
      <Button variant={variant}>儲存資料</Button>
      <Button variant="primary">新增任務</Button>
    </div>}</>`,
  )
  assert.equal(conditional.candidates.length, 0)
  assert.equal(conditional.manual.length, 1)
})

test('動態文字與頁尾版本不應假裝是動態按鈕群組', () => {
  const result = scanSource(
    'src/Probe.tsx',
    `
    <><Card><h3>{name}</h3><Button>查看專案</Button></Card>
    <footer>{version}</footer></>`,
  )
  assert.equal(result.candidates.length, 0)
  assert.equal(result.manual.length, 0)
})

test('卡片與表格列內的操作列沿用資料範圍矩陣，不降成一般表單列', () => {
  const card = scanSource(
    'src/Probe.tsx',
    `<Card><div className="actions">
    <Button>查看專案</Button><Button>查看任務</Button><Button>查看照片</Button>
  </div></Card>`,
  )
  assert.equal(card.candidates.length, 1)
  assert.equal(card.candidates[0]?.scope, 'card')
  assert.equal(card.candidates[0]?.counts.visible, 3)
  const row = scanSource(
    'src/Probe.tsx',
    `<tr><td className="actions">
    <Button variant="primary">新增資料</Button></td></tr>`,
  )
  assert.equal(row.candidates.length, 1)
  assert.equal(row.candidates[0]?.scope, 'row')
  const nested = scanSource(
    'src/Probe.tsx',
    `<Card><Card>
    <Button>查看專案</Button></Card><Card><Button>查看任務</Button></Card></Card>`,
  )
  assert.equal(nested.candidates.length, 0)
})

test('詞庫列管的例外詞「建立並派出」「確認完成」不算違規', () => {
  const result = scanSource(
    'src/demo.tsx',
    `
    <><Button>建立並派出</Button><Button>確認完成</Button>
    <Button>建立專案</Button></>`,
  )
  assert.deepEqual(
    result.findings.map((item) => item.label),
    ['建立專案'],
  )
})

test('共用詞庫：舊詞被列出新詞，新增舊詞超過基準會失敗', async () => {
  const { compareLegacy, LEGACY_COPY, legacyFor } =
    await import('./check-button-copy.mjs')
  assert.equal(LEGACY_COPY.length > 0, true)
  assert.equal(legacyFor('登記處置'), '處理缺失')
  assert.equal(legacyFor('暫存'), '暫存離開')
  assert.match(legacyFor('儲存並到下一項'), /^下一項/)
  assert.equal(legacyFor('返回'), '返回＋上一頁名稱')
  assert.equal(legacyFor('返回我的查驗單'), '')
  assert.equal(legacyFor('上一頁'), '', '分頁的「上一頁」不是返回連結')
  const result = scanSource(
    'src/demo.tsx',
    `<><Button>登記處置</Button><Button>處理缺失</Button></>`,
  )
  assert.deepEqual(
    result.legacy.map((item) => item.label),
    ['登記處置'],
  )
  assert.equal(compareLegacy({ 'src/not-in-baseline.tsx': 1 }).length, 1)
  assert.deepEqual(compareLegacy({}), [])
})

test('基準檔讀不到、壞掉或格式不對會直接報錯，不退成空基準', async () => {
  const { loadBaseline, compareLegacy } =
    await import('./check-button-copy.mjs')
  const { mkdtempSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'legacy-'))
  assert.throws(() => loadBaseline(join(dir, 'missing.json')), /讀不到/)
  const broken = join(dir, 'broken.json')
  writeFileSync(broken, '{ not json')
  assert.throws(() => compareLegacy({}, broken), /讀不到或不是合法 JSON/)
  const wrong = join(dir, 'wrong.json')
  writeFileSync(wrong, JSON.stringify({ 'src/a.tsx': 'many' }))
  assert.throws(() => loadBaseline(wrong), /格式不對/)
  const good = join(dir, 'good.json')
  writeFileSync(good, JSON.stringify({ 'src/a.tsx': 1 }))
  assert.deepEqual(compareLegacy({ 'src/a.tsx': 1 }, good), [])
  assert.equal(compareLegacy({ 'src/a.tsx': 2 }, good).length, 1)
})
