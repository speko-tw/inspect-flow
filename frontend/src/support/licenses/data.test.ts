// 授權清單的驗證與搜尋（SUP-AC37）。

import { describe, expect, it } from 'vitest'

import {
  filterPackages,
  licenseCounts,
  parseLicenseList,
  type LicensePackage,
} from './data'
import raw from './third-party-licenses.json'

function pkg(partial: Partial<LicensePackage>): LicensePackage {
  return {
    ecosystem: 'npm',
    name: 'react',
    version: '1.0.0',
    license: 'MIT',
    url: null,
    texts: ['text'],
    ...partial,
  }
}

describe('parseLicenseList', () => {
  it('把共用的全文展開到每個套件，並只保留 https 連結', () => {
    const list = parseLicenseList({
      schema_version: 1,
      texts: { a1: 'MIT text' },
      packages: [
        {
          ecosystem: 'npm',
          name: 'a',
          version: '1',
          license: 'MIT',
          url: 'https://example.test/a',
          texts: ['a1'],
        },
        {
          ecosystem: 'python',
          name: 'b',
          version: '2',
          license: 'MIT',
          url: 'javascript:alert(1)',
          texts: ['a1'],
        },
        {
          ecosystem: 'python',
          name: 'c',
          version: '3',
          license: 'MIT',
          url: 'http://example.test/c',
          texts: ['a1'],
        },
      ],
    })
    expect(list.packages.map((p) => p.url)).toEqual([
      'https://example.test/a',
      null,
      null,
    ])
    expect(list.packages[0]!.texts).toEqual(['MIT text'])
  })

  it.each([
    ['格式版本不符', { schema_version: 2, texts: {}, packages: [] }],
    ['缺少 texts', { schema_version: 1, packages: [] }],
    ['不是物件', null],
    [
      '全文 id 不存在',
      {
        schema_version: 1,
        texts: {},
        packages: [
          {
            ecosystem: 'npm',
            name: 'a',
            version: '1',
            license: 'MIT',
            texts: ['missing'],
          },
        ],
      },
    ],
    [
      '未知的來源',
      {
        schema_version: 1,
        texts: { t: 'x' },
        packages: [
          {
            ecosystem: 'system',
            name: 'a',
            version: '1',
            license: 'MIT',
            texts: ['t'],
          },
        ],
      },
    ],
  ])('格式錯誤時丟出錯誤：%s', (_label, input) => {
    expect(() => parseLicenseList(input)).toThrow()
  })

  it('建置進來的清單可通過驗證，且每個套件都有授權與全文', () => {
    const list = parseLicenseList(raw)
    expect(list.packages.length).toBeGreaterThan(0)
    for (const item of list.packages) {
      expect(item.license, item.name).not.toBe('')
      expect(item.texts.length, item.name).toBeGreaterThan(0)
    }
  })
})

describe('filterPackages', () => {
  const packages = [
    pkg({ name: 'react', license: 'MIT' }),
    pkg({ ecosystem: 'python', name: 'psycopg', license: 'LGPL-3.0-only' }),
    pkg({ ecosystem: 'python', name: 'Pillow', license: 'MIT-CMU' }),
  ]

  it('依來源篩選', () => {
    expect(filterPackages(packages, 'python', '')).toHaveLength(2)
    expect(filterPackages(packages, 'all', '')).toHaveLength(3)
  })

  it('比對套件名與授權名稱，不分大小寫，多個詞要同時符合', () => {
    expect(
      filterPackages(packages, 'all', 'PILLOW').map((p) => p.name),
    ).toEqual(['Pillow'])
    expect(filterPackages(packages, 'all', 'lgpl').map((p) => p.name)).toEqual(
      ['psycopg'],
    )
    expect(filterPackages(packages, 'all', 'react mit')).toHaveLength(1)
    expect(filterPackages(packages, 'all', 'react lgpl')).toHaveLength(0)
  })
})

describe('licenseCounts', () => {
  it('多的在前、同數量依名稱排序', () => {
    expect(
      licenseCounts([
        pkg({ license: 'MIT' }),
        pkg({ license: 'BSD-3-Clause' }),
        pkg({ license: 'MIT' }),
        pkg({ license: 'Apache-2.0' }),
      ]),
    ).toEqual([
      { license: 'MIT', count: 2 },
      { license: 'Apache-2.0', count: 1 },
      { license: 'BSD-3-Clause', count: 1 },
    ])
  })
})
