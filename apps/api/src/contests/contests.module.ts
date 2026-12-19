import { Module } from '@nestjs/common'
import { RedisModule } from '../common/redis/redis.module'
import { ContestClock } from '../jobs/contest-clock'
import { Lifecycle } from './lifecycle'
import { PrismaModule } from '../common/prisma/prisma.module'
import { ScoreboardService } from '../scoreboard/scoreboard.service'
import { AttemptsService, ManualVerdict } from './attempts.service'
import { ContestStore } from './context'
import { ContestsController, PublicContestsController } from './contests.controller'
import { ContestsService } from './contests.service'

@Module({
  imports: [PrismaModule, RedisModule],
  controllers: [ContestsController, PublicContestsController],
  providers: [ContestStore, ContestsService, AttemptsService, ManualVerdict, ScoreboardService, Lifecycle, ContestClock],
  exports: [ScoreboardService, ContestClock],
})
export class ContestsModule {}
