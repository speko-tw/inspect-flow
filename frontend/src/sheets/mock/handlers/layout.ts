// 位置、批次、系統選單的假資料處理器（端點 1～10）。

import type {
  BatchWrite,
  SystemOption,
  ZoneBatchCreate,
  ZoneCreate,
  ZoneItem,
  ZonePatch,
} from '../../types'
import {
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

export function zoneSheetCount(world: World, zoneId: string): number {
  return world.sheets.filter((sheet) => sheet.zone?.id === zoneId).length
}

export function zoneItem(world: World, zone: ZoneRecord): ZoneItem {
  return { ...zone, sheet_count: zoneSheetCount(world, zone.id) }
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
    return { data: { items: list.map((zone) => zoneItem(ctx.world, zone)) } }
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
    return { data: zoneItem(ctx.world, zone) }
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
      return zoneItem(ctx.world, zone)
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
    return { data: zoneItem(ctx.world, zone) }
  },
  'zones.delete': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const zone = findZone(ctx.world, pathParam(args, 'zone_id'))
    if (zone.kind === 'WHOLE') fail(409, 'project_zone.protected')
    const count = zoneSheetCount(ctx.world, zone.id)
    if (count > 0) {
      fail(409, 'project_zone.in_use', { details: { sheet_count: count } })
    }
    ctx.world.zones = ctx.world.zones.filter((item) => item.id !== zone.id)
    return {}
  },
} satisfies Record<string, Handler>

function batchSheetCount(world: World, batchId: string): number {
  return world.sheets.filter((sheet) => sheet.batch?.id === batchId).length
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
        sheet_count: batchSheetCount(ctx.world, batch.id),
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
      data: { ...batch, sheet_count: batchSheetCount(ctx.world, batch.id) },
    }
  },
  'batches.delete': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const batch =
      ctx.world.batches.find(
        (item) => item.id === pathParam(args, 'batch_id'),
      ) ?? notFound()
    if (batchSheetCount(ctx.world, batch.id) > 0) {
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
    const add = (
      code: string | null,
      name: string,
      source: 'LIBRARY' | 'PROJECT',
    ) => {
      const key = fold(name)
      const known = options.get(key)
      if (!known) {
        options.set(key, { code, name, source })
        return
      }
      if (known.source !== source) known.source = 'BOTH'
      known.code = known.code ?? code
    }
    for (const template of ctx.world.templates) {
      if (template.system)
        add(template.system.code, template.system.name, 'LIBRARY')
    }
    for (const checklist of ctx.world.checklists) {
      if (checklist.default_system) {
        add(
          checklist.default_system.code,
          checklist.default_system.name,
          'PROJECT',
        )
      }
    }
    for (const sheet of ctx.world.sheets) {
      add(sheet.system.code, sheet.system.name, 'PROJECT')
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
