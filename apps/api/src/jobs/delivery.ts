import { Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { Category, Outbox } from '../generated/prisma/client'
import { jobFailure, projected } from '../common/metrics'
import { log } from '../common/http'
import { Ranks } from '../common/redis/ranks'
import { PrismaService } from '../common/prisma/prisma.service'
import { RedisService } from '../common/redis/redis.module'
import { Rooms } from '../realtime/rooms'
import { Ladders } from '../chess/ladders'
import { ScoreboardService } from '../scoreboard/scoreboard.service'
import { ContestClock } from './contest-clock'

const stream = 'zz:events'
const group = 'rankings'
const initialize = `
  if redis.call('EXISTS', KEYS[1]) == 0 then
    redis.call('XGROUP', 'CREATE', KEYS[1], ARGV[1], '0', 'MKSTREAM')
    redis.call('DEL', KEYS[2])
  end
`
const append = `
  if redis.call('EXISTS', KEYS[1]) == 0 then return redis.error_reply('missing event stream') end
  local version = redis.call('HGET', KEYS[2], ARGV[1])
  if version and tonumber(version) >= tonumber(ARGV[2]) then return 0 end
  redis.call('XADD', KEYS[1], '*', 'event', ARGV[3])
  redis.call('HSET', KEYS[2], ARGV[1], ARGV[2])
  return 1
`
const envelope = z.object({ createdAt: z.iso.datetime(), aggregate: z.string(), kind: z.string(), id: z.uuid(), version: z.int() })
type Entries = [string, string[]][]

@Injectable()
export class Delivery implements OnApplicationBootstrap, OnModuleDestroy {
  private consumer = randomUUID()
  private timer?: NodeJS.Timeout
  private stopped = false
  private repairAt = 0

  constructor(
    private db: PrismaService,
    private redis: RedisService,
    private ranks: Ranks,
    private rooms: Rooms,
    private boards: ScoreboardService,
    private ladders: Ladders,
    private clock: ContestClock,
  ) {}

  onApplicationBootstrap() {
    this.timer = setTimeout(() => void this.tick(), 100)
  }

  private async relay() {
    const client = this.redis.client
    const reset = await this.db.$transaction(async tx => {
      const [lock] = await tx.$queryRaw<{ acquired: boolean }[]>`SELECT pg_try_advisory_xact_lock(7442101) AS acquired`
      if (!lock.acquired) return
      if (!await client.exists(stream)) {
        await tx.outbox.updateMany({ where: { publishedAt: { not: null } }, data: { publishedAt: null } })
        return true
      }
      const events = await tx.$queryRaw<Outbox[]>`
        SELECT * FROM "Outbox" WHERE "publishedAt" IS NULL
        ORDER BY aggregate, version LIMIT 100`
      if (!events.length) return
      const batch = client.pipeline()
      for (const event of events) {
        batch.eval(append, 2, stream, 'zz:published', event.aggregate, event.version, JSON.stringify(event))
      }
      const results = await batch.exec()
      if (!results || results.some(([error]) => error)) throw new Error('Stream publication failed')
      await tx.outbox.updateMany({
        where: { id: { in: events.map(event => event.id) } }, data: { publishedAt: new Date() },
      })
    })
    // Only create the replacement stream after the reset is durable.
    if (reset) await client.eval(initialize, 2, stream, 'zz:published', group)
  }

  private async notify(room: string, version: string) {
    const key = 'zz:{' + room + '}:sent'
    if (await this.redis.client.get(key) === version) return
    await this.rooms.changed(room, version)
    await this.redis.client.set(key, version)
  }

  private async project(aggregate: string) {
    const [kind, id] = aggregate.split(':')
    if (kind === 'ladder') {
      const result = await this.ladders.snapshot(z.enum(Category).parse(id), 0, 100, true)
      if (result.applied) await this.notify(aggregate, String(result.version))
    } else if (kind === 'elimination') {
      const series = await this.db.elimination.findUnique({where:{id},select:{version:true}})
      if (!series) return
      await this.clock.scheduleRound(id)
      await this.notify(aggregate,String(series.version))
    } else if (kind === 'contest') {
      const contest = await this.db.contest.findUnique({ where: { id }, select: { state: true } })
      if (!contest || contest.state === 'DRAFT') return
      for (const live of [false, true]) {
        const update = await this.boards.project(id, live)
        if (update) await this.notify(update.room, update.version)
      }
    }
  }

  private async consume(entries: Entries) {
    const timestamps: string[] = []
    const aggregates = new Set<string>()
    for (const [, fields] of entries) {
      const event = envelope.parse(JSON.parse(fields[1]))
      timestamps.push(event.createdAt)
      aggregates.add(event.aggregate)
      if (event.kind === 'contest.scheduled' || event.kind === 'contest.verdict') {
        await this.clock.schedule(event.aggregate.split(':')[1])
      }
    }
    for (const aggregate of aggregates) await this.project(aggregate)
    timestamps.forEach(projected)
    if (entries.length) await this.redis.client.xack(stream, group, ...entries.map(([id]) => id))
  }

  private async repair() {
    const active = await this.db.contest.findMany({ where: { state: { not: 'DRAFT' } }, select: { id: true } })
    for (const { id } of active) {
      const room = 'contest:' + id
      if (!await this.ranks.intact(room + ':public') || !await this.ranks.intact(room + ':live')) {
        await this.project(room)
      }
    }
    for (const category of Object.values(Category)) {
      const room = 'ladder:' + category
      if (!await this.ranks.intact(room)) await this.project(room)
    }
  }

  private async tick() {
    const client = this.redis.client
    try {
      if (client.status !== 'ready') return
      await this.relay()
      const [, stalled] = await client.xautoclaim(stream, group, this.consumer, 30000, '0-0', 'COUNT', 50) as [string, Entries]
      await this.consume(stalled)
      const result = await client.xreadgroup('GROUP', group, this.consumer, 'COUNT', 100, 'STREAMS', stream, '>') as [string, Entries][] | null
      if (result) await this.consume(result[0][1])
      if (Date.now() >= this.repairAt) {
        this.repairAt = Date.now() + 30000
        await this.repair()
      }
    } catch (error) {
      jobFailure('delivery')
      log.error({ type: (error as Error).name }, 'Event delivery failed, retrying')
    } finally {
      if (!this.stopped) this.timer = setTimeout(() => void this.tick(), 250)
    }
  }

  onModuleDestroy() {
    this.stopped = true
    clearTimeout(this.timer)
  }
}
