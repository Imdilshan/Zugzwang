import { Controller, Get, Header, ServiceUnavailableException } from '@nestjs/common'
import { ApiBearerAuth } from '@nestjs/swagger'
import { Public, Roles } from '../auth/access.guard'
import { PrismaService } from './prisma/prisma.service'
import { RedisService } from './redis/redis.module'
import { metrics } from './metrics'

@Controller()
export class Operations {
  private checking?: Promise<unknown>

  constructor(private db: PrismaService, private redis: RedisService) {}

  @Public()
  @Get('health')
  health() {
    return { status: 'ok' }
  }

  @Public()
  @Get('ready')
  async ready() {
    if (this.redis.client.status !== 'ready') throw new ServiceUnavailableException()
    this.checking ??= Promise.all([this.db.$queryRaw`SELECT 1`, this.redis.client.ping()])
      .finally(() => { this.checking = undefined })
    let timer: NodeJS.Timeout | undefined
    try {
      await Promise.race([this.checking, new Promise((_, reject) => { timer = setTimeout(reject, 1500) })])
      return { status: 'ready' }
    } catch {
      throw new ServiceUnavailableException()
    } finally {
      clearTimeout(timer)
    }
  }

  @Get('metrics')
  @Roles('ADMIN')
  @ApiBearerAuth()
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  scrape() {
    return metrics()
  }
}
