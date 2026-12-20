import { Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common'
import { Queue, Worker } from 'bullmq'
import type Redis from 'ioredis'
import { z } from 'zod'
import { DomainError, log } from '../../common/http'
import { jobFailure } from '../../common/metrics'
import { PrismaService } from '../../common/prisma/prisma.service'
import { RedisService } from '../../common/redis/redis.module'
import { ReportsService } from '../results/reports.service'
import { LichessClient, unavailable } from './client'
import { endings, exported, LichessSource } from './source'

const batch = 100
const interval = 300_000
const entry = z.object({
  id: z.string().regex(/^[a-zA-Z0-9]{8}$/), createdAt: z.int().positive(), status: z.string(),
}).passthrough()
const finished = new Set<string>(endings)
const skippable = new Set(['PAIR_LIMIT', 'REPORT_EXPIRED', 'MANUAL_CONFLICT', 'INACTIVE_PLAYER', 'DUPLICATE_GAME'])
export const initialWindow = () => new Date(Date.now() - 30 * 86400000)

@Injectable()
export class LichessSync implements OnApplicationBootstrap, OnModuleDestroy {
  private queue!: Queue
  private worker!: Worker
  private connection!: Redis

  constructor(private db: PrismaService, private redis: RedisService, private client: LichessClient,
    private source: LichessSource, private reports: ReportsService) {}

  async onApplicationBootstrap() {
    const name = 'lichess-sync'
    this.queue = new Queue(name, { connection: this.redis.client })
    this.connection = this.redis.client.duplicate({ maxRetriesPerRequest: null })
    this.worker = new Worker(name, async job => {
      if (job.name === 'schedule') return this.schedule()
      await this.sync(z.uuid().parse(job.data))
    }, { connection: this.connection })
    this.worker.on('error', error => log.error({ type: error.name }, 'Sync worker error'))
    this.worker.on('failed', (_, error) => {
      jobFailure('lichess')
      log.error({ type: error.name }, 'Lichess sync failed')
    })
    this.queue.on('error', error => log.error({ type: error.name }, 'Sync queue error'))
    await this.queue.upsertJobScheduler('linked-accounts', { every: interval }, {
      name: 'schedule', opts: { removeOnComplete: 5, removeOnFail: 10 },
    })
  }

  private async schedule() {
    let cursor: string | undefined
    for (;;) {
      const users: { id: string }[] = await this.db.user.findMany({
        where: { id: { gt: cursor }, disabledAt: null, lichessId: { not: null } },
        orderBy: { id: 'asc' }, take: 100, select: { id: true },
      })
      for (const user of users) await this.enqueue(user.id)
      if (users.length < 100) break
      cursor = users.at(-1)!.id
    }
  }

  async enqueue(id: string) {
    await this.queue.add('account', id, {
      jobId: id, attempts: 3, backoff: { type: 'exponential', delay: 61000 },
      removeOnComplete: true, removeOnFail: true,
    })
  }

  async pending(id: string) {
    return Boolean(await this.queue.getJob(id))
  }

  private async sync(id: string) {
    const user = await this.db.user.findUnique({
      where: { id, disabledAt: null }, select: { lichessId: true, syncSince: true },
    })
    if (!user?.lichessId) return
    const identity = user.lichessId
    const until = Date.now()
    const start = (user.syncSince ?? initialWindow()).getTime()
    let since = start
    let resume = Math.max(start, until - 60000)
    const games = new Map<string, z.infer<typeof exported>>()
    // Lichess filters by creation time. Keep unfinished games in the next window.
    while (since <= until) {
      const page = z.array(entry).max(batch).safeParse(await this.client.games(identity, since, until, batch))
      if (!page.success) throw unavailable()
      let last = since
      for (const row of page.data) {
        if (row.createdAt < last || row.createdAt > until) throw unavailable()
        last = row.createdAt
        if (row.rated !== true || row.variant !== 'standard' || row.speed === 'correspondence') continue
        if (row.status === 'started' || row.status === 'created') {
          resume = Math.min(resume, row.createdAt)
          continue
        }
        if (!finished.has(row.status)) continue
        const parsed = exported.safeParse(row)
        if (!parsed.success) throw unavailable()
        if (parsed.data.lastMoveAt <= until) games.set(row.id, parsed.data)
        else resume = Math.min(resume, row.createdAt)
      }
      if (page.data.length < batch) break
      if (last <= since) throw unavailable()
      since = last
    }
    let skipped = 0
    const ordered = [...games.values()].sort((a, b) => a.lastMoveAt - b.lastMoveAt || a.id.localeCompare(b.id))
    for (const game of ordered) {
      try {
        await this.reports.submit(id, this.source, { identity, game })
      } catch (error) {
        if (!(error instanceof DomainError && skippable.has(error.code))) throw error
        skipped++
      }
    }
    await this.db.user.updateMany({
      where: { id, lichessId: identity, syncSince: user.syncSince },
      data: { syncSince: new Date(resume), syncedAt: new Date(until), syncSkipped: skipped },
    })
  }

  async onModuleDestroy() {
    await this.worker.close()
    await this.queue.close()
    this.connection.disconnect()
  }
}
