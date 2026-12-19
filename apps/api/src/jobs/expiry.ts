import { Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common'
import { Queue, Worker } from 'bullmq'
import type Redis from 'ioredis'
import { RedisService } from '../common/redis/redis.module'
import { jobFailure } from '../common/metrics'
import { log } from '../common/http'
import { ReportsService } from '../chess/results/reports.service'

@Injectable()
export class Expiry implements OnApplicationBootstrap, OnModuleDestroy {
  private queue!: Queue
  private worker!: Worker
  private connection!: Redis

  constructor(private redis: RedisService, private reports: ReportsService) {}

  async onApplicationBootstrap() {
    const name = 'chess-expiry'
    this.queue = new Queue(name, { connection: this.redis.client })
    this.connection = this.redis.client.duplicate({ maxRetriesPerRequest: null })
    this.worker = new Worker(name, async () => {
      while (await this.reports.expireDue() === 50) {
        // Drain delayed batches after downtime.
      }
    }, { connection: this.connection })
    this.worker.on('error', error => log.error({ type: error.name }, 'Expiry worker error'))
    this.worker.on('failed', (job, error) => {
      jobFailure('expiry')
      log.error({ job: job?.id, type: error.name }, 'Expiry job failed')
    })
    this.queue.on('error', error => log.error({ type: error.name }, 'Expiry queue error'))
    await this.queue.upsertJobScheduler('due-reports', { every: 10000 }, {
      opts: { attempts: 3, backoff: { type: 'exponential', delay: 1000 }, removeOnComplete: 10, removeOnFail: 100 },
    })
  }

  async onModuleDestroy() {
    await this.worker.close()
    await this.queue.close()
    this.connection.disconnect()
  }
}
