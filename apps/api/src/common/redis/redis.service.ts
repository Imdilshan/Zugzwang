import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import Redis from 'ioredis'
import { CONFIG, Config } from '../config/config'

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  readonly client: Redis

  constructor(@Inject(CONFIG) config: Config) {
    this.client = new Redis(config.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 2,
    })
  }

  async onModuleInit() {
    await this.client.connect()
    await this.client.ping()
  }

  onModuleDestroy() {
    this.client.disconnect()
  }
}
