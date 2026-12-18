import { Module } from '@nestjs/common'
import { ConfigModule } from './common/config/config'
import { PrismaService } from './common/prisma/prisma.service'
import { RedisModule } from './common/redis/redis.module'

@Module({
  imports: [ConfigModule, RedisModule],
  providers: [PrismaService],
})
export class AppModule {}
