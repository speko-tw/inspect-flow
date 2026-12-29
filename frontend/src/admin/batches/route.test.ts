import { expect, it } from 'vitest'
import { ROUTES, routeForPath } from '../../routes'

it('批次路由已可用，權限採專案成員門檻', () => {
  expect(routeForPath('/projects/DEMO/batches')).toBe(ROUTES.projectBatches)
  expect(ROUTES.projectBatches.permission).toBe('project-access')
})
