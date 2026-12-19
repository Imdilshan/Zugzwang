import { Module } from '@nestjs/common'
import { PrismaModule } from '../common/prisma/prisma.module'
import { RedisModule } from '../common/redis/redis.module'
import { Expiry } from '../jobs/expiry'
import { LadderController, ReportsController } from './chess.controller'
import { Ladders } from './ladders'
import { ReportsService } from './results/reports.service'
import { ManualSource } from './results/source'

@Module({
  imports: [PrismaModule, RedisModule],
  controllers: [LadderController, ReportsController],
  providers: [Ladders, ReportsService, ManualSource, Expiry],
  exports: [Ladders],
})
export class ChessModule {}
