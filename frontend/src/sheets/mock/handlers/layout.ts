// 位置、批次、系統選單的假資料處理器（端點 1～10）。

import type {
  BatchWrite,
  SystemOption,
  ZoneBatchCreate,
  ZoneCreate,
  ZoneItem,
  ZonePatch,
} from '../../types'
import { visibleSheets } from '../rules'
import {
  type Ctx,
  fail,
  invalid,
  notFound,
  pathParam,
  requireRole,
  type Handler,
} from '../support'
import { makeId, nextId } from '../world'
import type { World, ZoneRecord } from '../world'

const fold = (text: string) => text.trim().toLowerCase()

/** 刪除守門看全部的單（含草稿與作廢）。 */
function zoneUsage(world: World, zoneId: string): number {
  return world.sheets.filter((sheet) => sheet.zone?.id === zoneId).length
}

/**
 * 畫面上的張數算呼叫者看得到的單（SHT-R58）。已作廢的單看得到，所以計入，
 * 與刪除守門一致：不會出現「0 張卻刪不掉」。
 */
export function zoneItem(ctx: Ctx, zone: ZoneRecord): ZoneItem {
  const shown = visibleSheets(ctx.world, ctx.role()).filter(
    (sheet) => sheet.zone?.id === zone.id,
  )
  return { ...zone, sheet_count: shown.length }
}

function zoneNameTaken(world: World, name: string, except?: string): boolean {
  return world.zones.some(
    (zone) => zone.id !== except && fold(zone.name) === fold(name),
  )
}

function findZone(world: World, id: string): ZoneRecord {
  return world.zones.find((zone) => zone.id === id) ?? notFound()
}

export const zones = {
  'zones.list': (ctx, args) => {
    const includeInactive = args.query?.include_inactive === true
    const list = ctx.world.zones
      .filter((zone) => includeInactive || zone.is_active)
      .sort(
        (a, b) =>
          Number(b.kind === 'WHOLE') - Number(a.kind === 'WHOLE') ||
          a.name.localeCompare(b.name, 'zh-Hant', { numeric: true }),
      )
    return { data: { items: list.map((zone) => zoneItem(ctx, zone)) } }
  },
  'zones.create': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const body = args.body as unknown as ZoneCreate
    if (zoneNameTaken(ctx.world, body.name)) {
      fail(422, 'request.validation_failed', {
        fields: [{ path: '/name', code: 'project_zone.name_conflict' }],
      })
    }
    const zone: ZoneRecord = {
      id: nextId(ctx.world, 'zone'),
      name: body.name.trim(),
      floor: body.floor?.trim() || null,
      kind: 'ZONE',
      is_active: true,
    }
    ctx.world.zones.push(zone)
    return { data: zoneItem(ctx, zone) }
  },
  'zones.batch_create': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const rows = (args.body as unknown as ZoneBatchCreate).rows
    const seen = new Set<string>()
    const conflicts = rows.flatMap((row, index) => {
      const key = fold(row.name)
      const taken = zoneNameTaken(ctx.world, row.name) || seen.has(key)
      seen.add(key)
      return taken
        ? [{ path: `/rows/${index}/name`, code: 'project_zone.name_conflict' }]
        : []
    })
    if (conflicts.length > 0) {
      fail(422, 'request.validation_failed', { fields: conflicts })
    }
    const created = rows.map((row) => {
      const zone: ZoneRecord = {
        id: nextId(ctx.world, 'zone'),
        name: row.name.trim(),
        floor: row.floor?.trim() || null,
        kind: 'ZONE',
        is_active: true,
      }
      ctx.world.zones.push(zone)
      return zoneItem(ctx, zone)
    })
    return { data: { items: created } }
  },
  'zones.update': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const zone = findZone(ctx.world, pathParam(args, 'zone_id'))
    const body = args.body as unknown as ZonePatch
    if (
      zone.kind === 'WHOLE' &&
      (body.name != null || body.is_active === false)
    ) {
      fail(409, 'project_zone.protected')
    }
    if (body.name != null) {
      if (zoneNameTaken(ctx.world, body.name, zone.id)) {
        return invalid('/name', 'project_zone.name_conflict')
      }
      zone.name = body.name.trim()
    }
    if (body.floor !== undefined) zone.floor = body.floor?.trim() || null
    if (body.is_active !== undefined && body.is_active !== null) {
      zone.is_active = body.is_active
    }
    // 單以 id 引用位置：改名與樓層立即反映在所有單上（SHT-R102）。
    for (const sheet of ctx.world.sheets) {
      if (sheet.zone?.id === zone.id) sheet.zone = { ...zone }
    }
    return { data: zoneItem(ctx, zone) }
  },
  'zones.delete': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const zone = findZone(ctx.world, pathParam(args, 'zone_id'))
    if (zone.kind === 'WHOLE') fail(409, 'project_zone.protected')
    const count = zoneUsage(ctx.world, zone.id)
    if (count > 0) {
      fail(409, 'project_zone.in_use', { details: { sheet_count: count } })
    }
    ctx.world.zones = ctx.world.zones.filter((item) => item.id !== zone.id)
    return {}
  },
} satisfies Record<string, Handler>

function batchUsage(world: World, batchId: string): number {
  return world.sheets.filter((sheet) => sheet.batch?.id === batchId).length
}

function batchShown(ctx: Ctx, batchId: string): number {
  return visibleSheets(ctx.world, ctx.role()).filter(
    (sheet) => sheet.batch?.id === batchId,
  ).length
}

function batchNameTaken(world: World, name: string, except?: string): boolean {
  return world.batches.some(
    (batch) => batch.id !== except && fold(batch.name) === fold(name),
  )
}

export const batches = {
  'batches.list': (ctx) => ({
    data: {
      items: ctx.world.batches.map((batch) => ({
        ...batch,
        sheet_count: batchShown(ctx, batch.id),
      })),
    },
  }),
  'batches.create': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const body = args.body as unknown as BatchWrite
    if (batchNameTaken(ctx.world, body.name)) {
      fail(409, 'inspection_batch.name_conflict')
    }
    const batch = {
      id: makeId(0x40, 1000 + ctx.world.batches.length + 1),
      name: body.name.trim(),
    }
    ctx.world.batches.push(batch)
    return { data: { ...batch, sheet_count: 0 } }
  },
  'batches.rename': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const batch =
      ctx.world.batches.find(
        (item) => item.id === pathParam(args, 'batch_id'),
      ) ?? notFound()
    const body = args.body as unknown as BatchWrite
    if (batchNameTaken(ctx.world, body.name, batch.id)) {
      fail(409, 'inspection_batch.name_conflict')
    }
    batch.name = body.name.trim()
    for (const sheet of ctx.world.sheets) {
      if (sheet.batch?.id === batch.id) sheet.batch = { ...batch }
    }
    return {
      data: { ...batch, sheet_count: batchShown(ctx, batch.id) },
    }
  },
  'batches.delete': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const batch =
      ctx.world.batches.find(
        (item) => item.id === pathParam(args, 'batch_id'),
      ) ?? notFound()
    if (batchUsage(ctx.world, batch.id) > 0) {
      fail(409, 'inspection_batch.in_use')
    }
    ctx.world.batches = ctx.world.batches.filter(
      (item) => item.id !== batch.id,
    )
    return {}
  },
} satisfies Record<string, Handler>

export const systems = {
  'systems.list': (ctx) => {
    const options = new Map<string, SystemOption>()
    const touch = (name: string, source: 'LIBRARY' | 'PROJECT') => {
      const key = fold(name)
      const known = options.get(key)
      if (!known) {
        const created: SystemOption = { code: null, name, source }
        options.set(key, created)
        return created
      }
      if (known.source !== source) known.source = 'BOTH'
      return known
    }
    // 範本庫的代碼優先；沒有時取本專案最近一次用的代碼（SHT「位置、批次、系統」）。
    for (const template of ctx.world.templates) {
      if (!template.system) continue
      const option = touch(template.system.name, 'LIBRARY')
      option.code = option.code ?? template.system.code
    }
    const libraryCoded = new Set(
      [...options.entries()].filter(([, o]) => o.code).map(([key]) => key),
    )
    const recent = [...ctx.world.sheets].sort((a, b) =>
      b.created_at.localeCompare(a.created_at),
    )
    for (const sheet of recent) {
      const option = touch(sheet.system.name, 'PROJECT')
      const key = fold(sheet.system.name)
      if (!libraryCoded.has(key) && !option.code && sheet.system.code) {
        option.code = sheet.system.code
      }
    }
    for (const checklist of ctx.world.checklists) {
      const system = checklist.default_system
      if (!system) continue
      const option = touch(system.name, 'PROJECT')
      if (!libraryCoded.has(fold(system.name)) && !option.code) {
        option.code = system.code
      }
    }
    return {
      data: {
        items: [...options.values()].sort((a, b) =>
          a.name.localeCompare(b.name, 'zh-Hant'),
        ),
      },
    }
  },
} satisfies Record<string, Handler>
