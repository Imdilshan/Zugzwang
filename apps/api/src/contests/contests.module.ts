import { Module } from '@nestjs/common'
import { PrismaModule } from '../common/prisma/prisma.module'
import { ScoreboardService } from '../scoreboard/scoreboard.service'
import { AttemptsService, ManualVerdict } from './attempts.service'
import { ContestStore } from './context'
import { ContestsController, PublicContestsController } from './contests.controller'
import { ContestsService } from './contests.service'

@Module({
  imports: [PrismaModule],
  controllers: [ContestsController, PublicContestsController],
  providers: [ContestStore, ContestsService, AttemptsService, ManualVerdict, ScoreboardService],
})
export class ContestsModule {}
