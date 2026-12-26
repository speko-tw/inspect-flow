// 與後端共用的契約範例（fixtures/*.json）：由後端 schema 驗證，這裡讓前端
// 測試用同一批檔案驗證型別、形狀與 client。命名規則：
//   `<端點>.<種類>.json` 或 `<端點>.<種類>.<變體>.json`，
//   種類為 query／request／response／conflict；
//   `errors/<模型>.<名稱>.json` 是錯誤封包。

import { endpoints } from './contract.generated'
import type { EndpointId } from './types'

export type FixtureKind = 'query' | 'request' | 'response' | 'conflict'

export interface EndpointFixture {
  file: string
  id: EndpointId
  kind: FixtureKind
  model: string
  data: unknown
}

export interface ErrorFixture {
  file: string
  model: string
  data: unknown
}

const modules = import.meta.glob('./fixtures/*.json', {
  eager: true,
  import: 'default',
}) as Record<string, unknown>

const errorModules = import.meta.glob('./fixtures/errors/*.json', {
  eager: true,
  import: 'default',
}) as Record<string, unknown>

const ids = Object.keys(endpoints) as EndpointId[]
const KINDS: FixtureKind[] = ['query', 'request', 'response', 'conflict']

function parse(file: string, data: unknown): EndpointFixture {
  const name = file.replace('./fixtures/', '').replace(/\.json$/, '')
  for (const id of ids) {
    if (!name.startsWith(`${id}.`)) continue
    const kind = name.slice(id.length + 1).split('.')[0] as FixtureKind
    if (!KINDS.includes(kind)) continue
    const model = endpoints[id][kind]
    if (model === null) {
      throw new Error(`${file}: ${id} 沒有宣告 ${kind}`)
    }
    return { file, id, kind, model, data }
  }
  throw new Error(`${file}: 找不到對應的端點`)
}

/** 所有端點範例（不含錯誤封包）。 */
export const endpointFixtures: EndpointFixture[] = Object.entries(modules)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([file, data]) => parse(file, data))

/** 錯誤封包範例。 */
export const errorFixtures: ErrorFixture[] = Object.entries(errorModules)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([file, data]) => ({
    file,
    model: file.split('/').pop()!.split('.')[0],
    data,
  }))

/** 取某端點某種類的第一個範例（沒有變體者優先）。 */
export function fixtureFor(
  id: EndpointId,
  kind: FixtureKind,
): EndpointFixture | undefined {
  const matches = endpointFixtures.filter(
    (fixture) => fixture.id === id && fixture.kind === kind,
  )
  return (
    matches.find((fixture) => fixture.file.endsWith(`${id}.${kind}.json`)) ??
    matches[0]
  )
}
