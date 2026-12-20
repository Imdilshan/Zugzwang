import { LichessSync } from './lichess/sync'
import { ConfigModule } from '../common/config/config'
import { LichessController } from './lichess/lichess.controller'
import { LichessClient } from './lichess/client'
import { LichessSource } from './lichess/source'
import { Module } from '@nestjs/common'
import { PrismaModule } from '../common/prisma/prisma.module'
import { RedisModule } from '../common/redis/redis.module'
import { Expiry } from '../jobs/expiry'
import { LadderController, ReportsController } from './chess.controller'
import { Ladders } from './ladders'
import { ReportsService } from './results/reports.service'
import { ManualSource } from './results/source'

@Module({
  imports: [ConfigModule, PrismaModule, RedisModule],
  controllers: [LichessController, LadderController, ReportsController],
  providers: [LichessSync, LichessClient, LichessSource, Ladders, ReportsService, ManualSource, Expiry],
  exports: [Ladders],
})
export class ChessModule {}
