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
