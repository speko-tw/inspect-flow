const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'

/** 從 Field 或 Office 任務路由解析 task UUID，不依賴其他路由 UUID 順序。 */
export function taskIdFromRoute(value) {
  const pathname = new URL(value).pathname
  const fieldRoute = new RegExp(`^/sheets/(${UUID})/?$`, 'i')
  const officeRoute = new RegExp(
    `^/projects/${UUID}/sheets/planning/${UUID}/tasks/(${UUID})/?$`,
    'i',
  )
  const match = pathname.match(fieldRoute) ?? pathname.match(officeRoute)

  if (!match) {
    throw new TypeError(`Not a supported task route: ${pathname}`)
  }

  return match[1]
}
