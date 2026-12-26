import assert from 'node:assert/strict'
import test from 'node:test'
import { taskIdFromRoute } from './evidence-route.mjs'

const projectId = '01a25c3e-10f2-76a5-aebb-579c3703623c'
const planId = '01a25c3e-116a-7612-927f-7b0879ed9671'
const taskId = '01a25c3e-11df-7513-8c94-cede8dcb8740'
const otherId = '01a25c3e-141e-737d-a82b-8292a6a4b8a3'

test(
  'parses the task segment from the Office route with multiple UUIDs',
  () => {
  const route =
    `http://localhost:18411/projects/${projectId}/sheets/planning/${planId}` +
    `/tasks/${taskId}?tab=photos`

  assert.equal(taskIdFromRoute(route), taskId)
})

test('parses the task segment from the Field route', () => {
  assert.equal(
    taskIdFromRoute(`http://localhost:18411/sheets/${taskId}`),
    taskId,
  )
})

test('ignores UUIDs in the query when parsing the Office route', () => {
  const route =
    `http://localhost:18411/projects/${projectId}/sheets/planning/${planId}` +
    `/tasks/${taskId}?photo=${otherId}`

  assert.equal(taskIdFromRoute(route), taskId)
})

test('rejects paths that do not identify a task route', () => {
  for (const route of [
    `http://localhost:18411/projects/${projectId}`,
    `http://localhost:18411/projects/${projectId}/sheets/planning/${planId}`,
    `http://localhost:18411/sheets/not-a-uuid`,
    `http://localhost:18411/photos?task=${taskId}`,
    `http://localhost:18411/projects/${projectId}/sheets/planning/${planId}` +
      `/tasks/${taskId}/photos`,
  ]) {
    assert.throws(() => taskIdFromRoute(route), TypeError, route)
  }
})
