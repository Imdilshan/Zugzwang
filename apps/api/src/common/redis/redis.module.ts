import { Module } from '@nestjs/common'
import { ConfigModule } from '../config/config'
import { Ranks } from './ranks'
import { RedisService } from './redis.service'

export { RedisService }

@Module({
  imports: [ConfigModule],
  providers: [RedisService, Ranks],
  exports: [RedisService, Ranks],
})
export class RedisModule {}
