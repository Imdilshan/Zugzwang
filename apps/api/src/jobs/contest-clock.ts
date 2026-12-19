import { Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common'
import { Queue, Worker } from 'bullmq'
import type Redis from 'ioredis'
import { z } from 'zod'
import { PrismaService } from '../common/prisma/prisma.service'
import { RedisService } from '../common/redis/redis.module'
import { jobFailure } from '../common/metrics'
import { log } from '../common/http'
import { Lifecycle } from '../contests/lifecycle'

const tick = z.strictObject({ id: z.uuid(), version: z.int() })
const options = { attempts: 4, backoff: { type: 'exponential', delay: 1000 }, removeOnComplete: true, removeOnFail: 100 }

@Injectable()
export class ContestClock implements OnApplicationBootstrap, OnModuleDestroy {
  private queue!: Queue
  private worker!: Worker
  private connection!: Redis
  private timer?: NodeJS.Timeout
  private syncing = false

  constructor(private db: PrismaService, private redis: RedisService, private lifecycle: Lifecycle) {}

  async onApplicationBootstrap() {
    this.queue = new Queue('contest-clock', { connection: this.redis.client })
    this.connection = this.redis.client.duplicate({ maxRetriesPerRequest: null })
    this.worker = new Worker('contest-clock', async job => {
      const { id, version } = tick.parse(job.data)
      await this.lifecycle.advance(id, undefined, version)
    }, { connection: this.connection })
    this.worker.on('failed', (job, error) => {
      jobFailure('contest')
      log.error({ job: job?.id, type: error.name }, 'Contest tick failed')
    })
    this.worker.on('error', error => log.error({ type: error.name }, 'Contest worker error'))
    this.queue.on('error', error => log.error({ type: error.name }, 'Contest queue error'))
    await this.reconcile()
    this.timer = setInterval(() => void this.reconcile(), 10000)
  }

  async schedule(id: string) {
    const contest = await this.db.contest.findUnique({ where: { id } })
    if (!contest || contest.state === 'DRAFT' || contest.state === 'FINALIZED') return
    const { state, scheduleVersion: version } = contest
    const dates = {
      start: state === 'SCHEDULED' && contest.startAt,
      freeze: ['SCHEDULED', 'RUNNING'].includes(state) && contest.freezeAt,
      end: state !== 'ENDED' && contest.endAt,
      reveal: contest.revealAt,
    }
    for (const [action, date] of Object.entries(dates)) {
      if (!date) continue
      await this.queue.add(action, { id, version }, {
        ...options, jobId: [id, version, action, date.getTime()].join('-'), delay: Math.max(0, date.getTime() - Date.now()),
      })
    }
  }

  private async reconcile() {
    if (this.syncing) return
    this.syncing = true
    try {
      const active = await this.db.contest.findMany({
        where: { OR: [{ state: { in: ['SCHEDULED','RUNNING','FROZEN'] } }, { state: 'ENDED', revealAt: { not: null } }] },
        select: { id: true },
      })
      for (const { id } of active) await this.schedule(id)
    } catch (error) {
      log.error({ type: (error as Error).name }, 'Contest reconciliation failed')
    } finally {
      this.syncing = false
    }
  }

  async onModuleDestroy() {
    clearInterval(this.timer)
    await this.worker.close()
    await this.queue.close()
    this.connection.disconnect()
  }
}
