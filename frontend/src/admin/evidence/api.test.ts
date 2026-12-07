import { afterEach, describe, expect, it } from 'vitest'

import { officeImageUrl } from './api'

describe('officeImageUrl', () => {
  afterEach(() => {
    document.head.querySelector('meta[name="inspectflow-base-path"]')?.remove()
  })

  it.each(['field', 'office'] as const)(
    'adds the selected %s variant digest to the image URL',
    (variant) => {
      const sha256 = '0123456789abcdef'.repeat(4)

      expect(officeImageUrl('task-1', 'photo-1', variant, sha256)).toBe(
        `/api/v1/inspection-tasks/task-1/photos/photo-1` +
          `/image?variant=${variant}&v=01234567`,
      )
    },
  )

  it('uses the digest prefix as the cache version', () => {
    const first = officeImageUrl(
      'task-1',
      'photo-1',
      'office',
      'deadbeef11111111',
    )
    const samePrefix = officeImageUrl(
      'task-1',
      'photo-1',
      'office',
      'deadbeef22222222',
    )

    expect(first).toContain('&v=deadbeef')
    expect(first).toBe(samePrefix)
  })

  it('prefixes the deployment base path when the meta is set (DPL-R09)', () => {
    const meta = document.createElement('meta')
    meta.name = 'inspectflow-base-path'
    meta.content = '/inspectflow'
    document.head.append(meta)

    expect(officeImageUrl('task-1', 'photo-1', 'office', 'deadbeef1111')).toBe(
      '/inspectflow/api/v1/inspection-tasks/task-1/photos/photo-1' +
        '/image?variant=office&v=deadbeef',
    )
  })

  it('keeps the root-relative URL when no base path is set', () => {
    expect(
      officeImageUrl('task-1', 'photo-1', 'field', 'deadbeef1111'),
    ).toMatch(/^\/api\/v1\/inspection-tasks\//)
  })
})
