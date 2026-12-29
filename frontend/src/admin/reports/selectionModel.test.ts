import { readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import type { ReportPreviewItem, ReportSelectionEntry } from './api'
import {
  buildSelections,
  chooseContent,
  chooseItem,
  contentKey,
  deriveItem,
  EMPTY_CHOICES,
  judgmentKeys,
  omittedIssues,
  savedSelection,
  summarize,
  type SelectionChoices,
} from './selectionModel'

/**
 * 前後端共用的收錄範圍案例。這裡驗「畫面摘要＝送出內容」，後端
 * `test_report_selection_contract.py` 拿同一份送出內容走真 API，驗
 * 「送出內容＝快照＝DOCX」。改了規則以
 * `REPORT_CONTRACT_WRITE=1 npx vitest run selectionModel` 重寫後，
 * 兩邊都要再通過。
 */
const FILE = 'src/admin/reports/fixtures/report-selection-contract.json'

type Action = [
  level: 'item' | 'point' | 'judgment' | 'photo' | 'caption',
  id: string,
  checked: boolean,
]
interface Case {
  name: string
  actions: Action[]
  entries: ReportSelectionEntry[]
  summary: ReturnType<typeof summarize>
  omitted: string[]
}
interface Contract {
  items: ReportPreviewItem[]
  cases: Case[]
}

const contract = JSON.parse(readFileSync(FILE, 'utf8')) as Contract
const { items } = contract
const points = items.flatMap((item) => item.points)

function apply(choices: SelectionChoices, [level, id, checked]: Action) {
  if (level === 'item')
    return chooseItem(
      items.find((item) => item.id === id)!,
      choices,
      checked,
    )
  const keys = {
    point: () => [contentKey('inspection_point', id)],
    judgment: () => judgmentKeys(points.find((point) => point.id === id)!),
    photo: () => [contentKey('evidence', id)],
    caption: () => [contentKey('evidence_caption', id)],
  }[level]()
  return chooseContent(choices, keys, checked)
}

const run = (actions: Action[], from = EMPTY_CHOICES) =>
  actions.reduce(apply, from)
const scopesOf = (choices: SelectionChoices) =>
  items.map((item) => deriveItem(item, choices))
const reopen = (entries: ReportSelectionEntry[]) =>
  savedSelection({ selections: entries }, items).choices

function outcome(choices: SelectionChoices) {
  const scopes = scopesOf(choices)
  return {
    entries: buildSelections(items, choices),
    summary: summarize(scopes),
    omitted: omittedIssues(scopes).map((issue) => issue.message),
  }
}

describe('畫面摘要、送出內容與共用案例一致', () => {
  if (process.env.REPORT_CONTRACT_WRITE) {
    for (const entry of contract.cases)
      Object.assign(entry, outcome(run(entry.actions)))
    writeFileSync(FILE, JSON.stringify(contract, null, 2) + '\n')
  }

  it.each(contract.cases)('$name', (entry) => {
    expect(outcome(run(entry.actions))).toEqual({
      entries: entry.entries,
      summary: entry.summary,
      omitted: entry.omitted,
    })
  })

  it.each(contract.cases)('存檔重開後相同：$name', (entry) => {
    const restored = reopen(entry.entries)
    expect(outcome(restored)).toEqual({
      entries: entry.entries,
      summary: entry.summary,
      omitted: entry.omitted,
    })
  })
})

it('同一張查驗單內有兩個內部項目時，查驗單只計一張', () => {
  const both = { items: new Set(['a', 'b']), excluded: new Set<string>() }
  expect(summarize(scopesOf(both))).toMatchObject({ items: 2, sheets: 1 })
})

/** 直接照規格寫的對照算法，不共用產品的推導，才驗得出推導錯誤。 */
function expected(choices: SelectionChoices) {
  const off = (key: string) => choices.excluded.has(key)
  const printed = {
    items: [] as string[],
    points: [] as string[],
    judgments: [] as string[],
    photos: [] as string[],
    captions: [] as string[],
  }
  for (const item of items) {
    const kept = item.points
      .map((point) => point.id)
      .filter((id) => !off(`inspection_point:${id}`))
    if (!choices.items.has(item.id)) continue
    if (item.points.length && !kept.length) continue
    printed.items.push(item.id)
    printed.points.push(...kept)
    for (const point of item.points)
      if (kept.includes(point.id) && !off(`result:${point.result_id}`))
        printed.judgments.push(point.result_id!)
    for (const photo of item.photos) {
      const linked = photo.point_ids.some((id) => kept.includes(id))
      if (!(photo.overview || linked) || off(`evidence:${photo.id}`)) continue
      printed.photos.push(photo.id)
      if (!off(`evidence_caption:${photo.id}`)) printed.captions.push(photo.id)
    }
  }
  return printed
}

const TOGGLES: [Action[0], string][] = [
  ['point', 'p1'],
  ['point', 'p2'],
  ['point', 'p3'],
  ['judgment', 'p1'],
  ['judgment', 'p2'],
  ['photo', 'total'],
  ['photo', 'first'],
  ['photo', 'both'],
  ['photo', 'second'],
  ['photo', 'bare'],
  ['caption', 'total'],
  ['caption', 'both'],
]

describe('任何取消與勾回組合', () => {
  // 每一種「哪些取消、哪些項目有勾」的組合：2^12 × 3。
  const states = Array.from({ length: 2 ** TOGGLES.length }, (_, mask) =>
    TOGGLES.filter((_toggle, bit) => mask & (1 << bit)),
  )
  const chosen = [['a'], ['b'], ['a', 'b']]

  it('摘要、送出的勾選與規格算出的內容相同，且後端收得下', () => {
    for (const ids of chosen)
      for (const cancelled of states) {
        const choices: SelectionChoices = {
          ...run(cancelled.map(([level, id]) => [level, id, false])),
          items: new Set(ids),
        }
        const want = expected(choices)
        const { entries, summary } = outcome(choices)
        const sent = (type: ReportSelectionEntry['selection_type']) =>
          entries
            .filter((entry) => entry.selection_type === type && entry.selected)
            .map((entry) => entry.source_record_id)
        const got = {
          items: sent('inspection_item'),
          points: sent('inspection_point'),
          judgments: sent('result'),
          photos: sent('evidence'),
          captions: sent('evidence_caption'),
        }
        // 逐一 expect 會建立上萬個比對，失敗時才組出說明。
        if (
          JSON.stringify(got) !== JSON.stringify(want) ||
          summary.items !== want.items.length ||
          summary.sheets !==
            new Set(
              want.items.map(
                (id) => items.find((item) => item.id === id)!.task_id,
              ),
            ).size ||
          summary.points !== want.points.length ||
          summary.judgments !== want.judgments.length ||
          summary.photos !== want.photos.length
        )
          expect({ cancelled, got, summary }).toEqual({ cancelled, got: want })
        // 明列 false 的一定是使用者個別取消的，一個不多、一個不少。
        const denied = entries
          .filter(
            (entry) =>
              !entry.selected && entry.selection_type !== 'inspection_item',
          )
          .map((entry) => `${entry.selection_type}:${entry.source_record_id}`)
        if ([...denied].sort().join() !== [...choices.excluded].sort().join())
          expect(denied).toEqual([...choices.excluded])
      }
  })

  it('操作順序與中途存檔重開都不影響結果', () => {
    // 固定種子的亂數：失敗時可以重現。
    let seed = 1259
    const random = (limit: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31
      return seed % limit
    }
    for (let round = 0; round < 400; round += 1) {
      let live = run([
        ['item', 'a', true],
        ['item', 'b', true],
      ])
      let saved = live
      const final = new Map<string, boolean>()
      for (let step = 0; step < 14; step += 1) {
        const [level, id] = TOGGLES[random(TOGGLES.length)]
        const checked = random(2) === 0
        live = apply(live, [level, id, checked])
        saved = apply(saved, [level, id, checked])
        final.set(`${level}:${id}`, checked)
        // 每一步都存檔重開，接下來的操作結果都要一樣。
        saved = reopen(buildSelections(items, saved))
      }
      const direct = TOGGLES.reduce(
        (choices, [level, id]) =>
          apply(choices, [level, id, final.get(`${level}:${id}`) ?? true]),
        run([
          ['item', 'a', true],
          ['item', 'b', true],
        ]),
      )
      expect(outcome(live)).toEqual(outcome(direct))
      expect(outcome(saved)).toEqual(outcome(live))
    }
  })

  it('項目取消再勾回，除了檢查項目全部取消，都恢復原樣', () => {
    for (const cancelled of states) {
      const before = run([
        ['item', 'a', true],
        ...cancelled.map(([level, id]): Action => [level, id, false]),
      ])
      if (deriveItem(items[0], before).emptied) continue
      const after = run(
        [
          ['item', 'a', false],
          ['item', 'a', true],
        ],
        before,
      )
      if (after.excluded !== before.excluded)
        expect(after.excluded).toBe(before.excluded)
    }
  })

  it('同一張查驗單內有兩個內部項目時，查驗單只計一張', () => {
    const summary = summarize(scopesOf(EMPTY_CHOICES))
    expect(summary).toMatchObject({ sheets: 0 })
    const both = { items: new Set(['a', 'b']), excluded: new Set<string>() }
    expect(summarize(scopesOf(both))).toMatchObject({ items: 2, sheets: 1 })
  })
})
