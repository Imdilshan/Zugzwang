import { EliminationService } from '../elimination/elimination.service'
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

  constructor(private db: PrismaService, private redis: RedisService, private lifecycle: Lifecycle,
    private eliminations: EliminationService) {}

  async onApplicationBootstrap() {
    this.queue = new Queue('contest-clock', { connection: this.redis.client })
    this.connection = this.redis.client.duplicate({ maxRetriesPerRequest: null })
    this.worker = new Worker('contest-clock', async job => {
      const { id, version } = tick.parse(job.data)
      if (job.name === 'elimination') await this.eliminations.tick(id, version)
      else await this.lifecycle.advance(id, undefined, version)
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

  async scheduleRound(id: string) {
    const series = await this.db.elimination.findUnique({where:{id},select:{round:true,deadline:true}})
    if (!series?.deadline) return
    const time = series.deadline.getTime()
    await this.queue.add('elimination', {id,version:series.round}, {
      // Retained failed jobs would block reconciliation from reusing the same deadline ID.
      ...options, removeOnFail:true, jobId:['elimination',id,series.round,time].join('-'), delay:Math.max(0,time-Date.now()),
    })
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
      const rounds = await this.db.elimination.findMany({where:{deadline:{not:null}},select:{id:true}})
      for (const { id } of rounds) await this.scheduleRound(id)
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
