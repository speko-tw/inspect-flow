import { afterEach, expect, it } from 'vitest'
import { reportSiteHost, routePatternFor } from './reportProblem'

afterEach(() =>
  document
    .querySelectorAll('meta[name="inspectflow-base-path"]')
    .forEach((meta) => meta.remove()),
)

it('來源只帶樣板，未知頁面不回顯含 token 的實際路徑', () => {
  expect(routePatternFor('/projects/demo-project')).toBe(
    '/projects/:projectId',
  )
  expect(routePatternFor('/unknown/secret-token')).toBe('未對應頁面')
})

it('網站加部署子路徑，移除尾斜線', () => {
  const meta = document.createElement('meta')
  meta.name = 'inspectflow-base-path'
  meta.content = '/demo/'
  document.head.append(meta)
  expect(reportSiteHost()).toBe(`${window.location.host}/demo`)
})
