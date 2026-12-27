import { describe, expect, it } from 'vitest'
import { parseBatchRows, blankPointRow } from '../../templates/batchRows'
import {
  fromPoint,
  newField,
  reconcileRows,
  toPoints,
  validateRows,
} from './model'
import { createMockSheets } from '../../../sheets/mock'
import { checklistContentVersion } from '../../../sheets/mock/handlers/checklists'

const eight = '項次名稱\t判定\t標準內容\t單位\t照片至少\t說明\t實測欄\t選填'

describe('T22 檢查表內容契約', () => {
  it('六欄舊格式與含表名、表頭的八欄格式都可預覽', () => {
    const old = parseBatchRows('長度\t數值\t≤ 3\tm\t1\t以捲尺量', {
      sheetFormat: true,
    })
    expect(old.issues).toEqual([])
    const parsed = parseBatchRows(
      'DEMO 檢查表\n' + eight + '\n試驗時間\t無\t\t\t\t\t日期時間\t是',
      { sheetFormat: true },
    )
    expect(parsed.issues).toEqual([])
    expect(parsed.headerSkips).toBe(2)
    const points = toPoints(reconcileRows(parsed.rows))
    expect(points[0].measurement_fields).toEqual([
      expect.objectContaining({
        name: '試驗時間',
        field_type: 'datetime',
        required: false,
        unit: null,
        time_role: null,
      }),
    ])
    expect(points[0].evidence_requirements).toEqual([{ min_count: 1 }])
    expect(
      toPoints(reconcileRows(old.rows))[0].numeric_standard,
    ).toMatchObject({ condition: '<=', value: '3', unit: 'm' })
  })
  it('舊範本庫不默默接受並丟掉新版實測欄', () => {
    const parsed = parseBatchRows(
      eight + '\n試驗時間\t無\t\t\t1\t\t日期時間\t是',
    )
    expect(parsed.parseError).toMatch(/第 7、8 欄/)
  })
  it('一列數值只建一個實測欄，選填映射 required=false', () => {
    const parsed = parseBatchRows('長度\t數值\t5～10\tcm\t1\t\t數值\t是', {
      sheetFormat: true,
    })
    const points = toPoints(reconcileRows(parsed.rows))
    expect(points[0].measurement_fields).toHaveLength(1)
    expect(points[0].measurement_fields![0].required).toBe(false)
    expect(points[0].numeric_standard?.measurement_field_client_id).toBe(
      points[0].measurement_fields![0].client_id,
    )
  })
  it.each([
    ['亂填', '日期時間', '是', 'judgment'],
    ['數值', '日期時間', '否', 'measurement'],
    ['無', '不明', '否', 'measurement'],
    ['無', '文字', '隨意', 'optional'],
  ])('不猜測有歧義的 %s／%s／%s', (judge, measurement, optional, field) => {
    const parsed = parseBatchRows(
      `試驗\t${judge}\t≥ 1\tm\t1\t\t${measurement}\t${optional}`,
      { sheetFormat: true },
    )
    expect(parsed.issues).toContainEqual(
      expect.objectContaining({
        field,
        severity: 'error',
      }),
    )
  })
  it('整張表只允許各一個 START／END，可分處不同檢查項目', () => {
    const rows = reconcileRows([
      { ...blankPointRow('a'), title: '開始', judgment: 'none' },
      { ...blankPointRow('b'), title: '結束', judgment: 'none' },
    ])
    rows[0].fields = [
      {
        ...newField('開始'),
        field_type: 'datetime',
        time_role: 'START',
        required: false,
      },
    ]
    rows[1].fields = [
      { ...newField('結束'), field_type: 'datetime', time_role: 'END' },
    ]
    expect(validateRows(rows)).toEqual({})
    rows[1].fields[0].time_role = 'START'
    expect(Object.values(validateRows(rows))).toContain(
      '整張檢查表只能各有一個開始與結束欄',
    )
    rows[1].fields[0].field_type = 'text'
    expect(Object.values(validateRows(rows))).toContain(
      '只有日期時間欄可設開始或結束',
    )
  })
  it('複製多實測欄時身分分離，重排不改原數值綁定', () => {
    const original = reconcileRows([
      {
        ...blankPointRow('a'),
        title: '長度',
        judgment: 'numeric',
        standard: '≥ 1',
        unit: 'm',
      },
    ])[0]
    const rows = reconcileRows([original, { ...original, id: 'b' }])
    expect(rows[0].fields[0].client_id).not.toBe(rows[1].fields[0].client_id)
    expect(
      toPoints(rows)[1].numeric_standard?.measurement_field_client_id,
    ).toBe(rows[1].fields[0].client_id)
    expect(
      toPoints([rows[1], rows[0]])[1].numeric_standard
        ?.measurement_field_client_id,
    ).toBe(original.boundField)
  })
  it('既有多實測欄、選填與起訖讀回後不遺失', () => {
    const { controls } = createMockSheets()
    const point = controls.world().checklists[0].points[0]
    const fields = [
      {
        id: 'a',
        name: '開始',
        field_type: 'datetime' as const,
        unit: null,
        required: false,
        time_role: 'START' as const,
      },
      {
        id: 'b',
        name: '備註',
        field_type: 'text' as const,
        unit: null,
        required: true,
        time_role: null,
      },
    ]
    const row = fromPoint({
      ...point,
      numeric_standard: null,
      measurement_fields: fields,
    })
    const sent = toPoints([row])[0].measurement_fields!
    expect(sent).toHaveLength(2)
    expect(sent[0]).toMatchObject({
      field_type: 'datetime',
      required: false,
      time_role: 'START',
      unit: null,
    })
  })
  it('數值綁定欄的單位可從標準還原，不阻擋合法既有資料儲存', () => {
    const { controls } = createMockSheets()
    const point = controls
      .world()
      .checklists[0].points.find(
        (candidate) => candidate.numeric_standard !== null,
      )!
    const row = fromPoint({
      ...point,
      measurement_fields: point.measurement_fields.map((field) => ({
        ...field,
        unit: null,
      })),
    })
    expect(validateRows([row])).toEqual({})
    const wire = toPoints([row])[0]
    expect(
      wire.measurement_fields!.find(
        (field) => field.client_id === row.boundField,
      )?.unit,
    ).toBe(point.numeric_standard!.unit)
  })
})

it('既有項目重排保留 id，複製項目與欄位不沿用 id', () => {
  const { controls } = createMockSheets()
  const points = controls.world().checklists[0].points
  const rows = points.map(fromPoint)
  const wire = toPoints(reconcileRows([...rows].reverse()))
  expect(wire.map((point) => Reflect.get(point, 'id'))).toEqual(
    [...points].reverse().map((point) => point.id),
  )
  const original = rows.find((row) => row.fields.length)!
  expect(
    Reflect.get(toPoints([original])[0].measurement_fields![0], 'id'),
  ).toBe(original.fields[0].client_id)
  const copied = reconcileRows([original, { ...original, id: 'copy' }])[1]
  expect(Reflect.get(toPoints([copied])[0], 'id')).toBeUndefined()
  expect(
    Reflect.get(toPoints([copied])[0].measurement_fields![0], 'id'),
  ).toBeUndefined()
})
it('實測欄單位變更後切到數值標準不會被舊列單位覆寫', () => {
  const row = reconcileRows([
    {
      ...blankPointRow('unit'),
      title: '長度',
      judgment: 'none',
      unit: 'cm',
    },
  ])[0]
  row.fields = [{ ...newField('長度'), field_type: 'number', unit: 'm' }]
  const next = reconcileRows([
    { ...row, judgment: 'numeric', standard: '≥ 1' },
  ])
  expect(toPoints(next)[0].numeric_standard?.unit).toBe('m')
  expect(toPoints(next)[0].measurement_fields![0].unit).toBe('m')
})
it.each([
  ['外觀\t無\t\t\t1\t\t\t是', 'optional'],
  ['長度\t無\t\t\t1\t\t數值\t否', 'unit'],
])('貼上在預覽指出不完整實測資料 %s', (input, field) => {
  expect(parseBatchRows(input, { sheetFormat: true }).issues).toContainEqual(
    expect.objectContaining({ field, severity: 'error' }),
  )
})
it('只有實測欄的列仍驗證名稱，不會被當成空白丟掉', () => {
  const row = reconcileRows([blankPointRow('field-only')])[0]
  row.fields = [newField('備註')]
  expect(validateRows([row])['field-only:title']).toBe('請輸入檢查項目名稱')
})

it.each([
  ['5～10', 'range', 'interval', null],
  ['3 ± 0.5', 'range', 'tolerance', '0.5'],
  ['= 3', '=', null, null],
  ['≥ 1', '>=', null, null],
  ['≤ 10', '<=', null, null],
])(
  '新編輯器 %s 標準序列化並綁定同一實測欄',
  (standard, condition, form, tolerance) => {
    const rows = reconcileRows([
      {
        ...blankPointRow('standard'),
        title: '長度',
        judgment: 'numeric',
        standard,
        unit: 'm',
      },
    ])
    expect(validateRows(rows)).toEqual({})
    const point = toPoints(rows)[0]
    expect(point.numeric_standard).toMatchObject({
      condition,
      tolerance,
      measurement_field_client_id: point.measurement_fields![0].client_id,
    })
    expect(point.numeric_standard?.range_form ?? null).toBe(form)
    expect(point.measurement_fields![0].unit).toBe('m')
    expect(point).not.toHaveProperty('serverId')
    expect(point.measurement_fields![0]).not.toHaveProperty('serverId')
  },
)
it.each(['5～', '～10', '3 ± -0.5'])(
  '不完整或負容差 %s 不能儲存',
  (standard) => {
    const rows = reconcileRows([
      {
        ...blankPointRow('invalid'),
        title: '長度',
        judgment: 'numeric',
        standard,
        unit: 'm',
      },
    ])
    expect(validateRows(rows)['invalid:standard']).toBeTruthy()
  },
)

it('重排既有項目預覽為 TEXT_ONLY，套用保留結果、照片與欄位身分', async () => {
  const { transport, controls } = createMockSheets({ role: 'manager' })
  const world = controls.world()
  const sheet = world.sheets.find((item) => item.status === 'IN_PROGRESS')!
  const checklist = world.checklists.find(
    (item) => item.id === sheet.checklist.id,
  )!
  const previous = structuredClone(sheet)
  const results = structuredClone(world.results)
  const completed = structuredClone(
    world.sheets.filter((item) => item.status === 'COMPLETED'),
  )
  const inspection_points = toPoints(checklist.points.map(fromPoint).reverse())
  const path = { pid: world.project.id, item_id: checklist.id }
  const content_version = checklistContentVersion(checklist)
  const preview = await transport('checklists.preview_change', {
    path,
    body: { inspection_points, content_version },
  })
  const impact = preview.data.open_sheets.find((item) => item.id === sheet.id)!
  expect(impact.points.length).toBeGreaterThan(0)
  expect(impact.points.every((point) => point.change === 'TEXT_ONLY')).toBe(
    true,
  )
  await transport('checklists.update', {
    path,
    body: {
      inspection_points,
      content_version,
      preview_token: preview.data.preview_token,
      apply_to_open_sheets: true,
    },
  })
  expect(sheet.points.map((point) => point.point_id)).toEqual(
    previous.points.map((point) => point.point_id).reverse(),
  )
  for (const point of sheet.points) {
    const original = previous.points.find(
      (item) => item.point_id === point.point_id,
    )!
    expect(point.measurement_fields).toEqual(original.measurement_fields)
    expect(point.photo_count).toBe(original.photo_count)
  }
  expect(world.results).toEqual(results)
  expect(world.sheets.filter((item) => item.status === 'COMPLETED')).toEqual(
    completed,
  )
})

it('既有數值項目修改實測單位後，標準不殘留舊單位', () => {
  const { controls } = createMockSheets()
  const point = controls
    .world()
    .checklists[0].points.find((p) => p.numeric_standard)!
  const row = fromPoint(point)
  row.fields = row.fields.map((field) =>
    field.field_type === 'number' ? { ...field, unit: 'cm' } : field,
  )
  expect(validateRows([row])).toEqual({})
  expect(toPoints([row])[0].numeric_standard).toMatchObject({
    unit: 'cm',
    condition: point.numeric_standard!.condition,
  })
})
