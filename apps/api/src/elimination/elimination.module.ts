import { Body, Controller, Get, Module, Param, ParseIntPipe, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { AuthRequest, Public, Roles } from '../auth/access.guard'
import { PrismaModule } from '../common/prisma/prisma.module'
import { Page } from '../contests/contest.dto'
import { Schedule, Sheet } from './dto'
import { EliminationService } from './elimination.service'

const seriesId = Param('id', ParseUUIDPipe)

@ApiTags('eliminations')
@Controller('eliminations')
class EliminationController {
  constructor(private series: EliminationService) {}

  @Public()
  @Get()
  list(@Query() page: Page) {
    return this.series.list(page)
  }

  @Public()
  @Get(':id')
  board(@seriesId id:string) {
    return this.series.board(id)
  }

  @Public()
  @Get(':id/replay')
  replay(@seriesId id:string) {
    return this.series.history(id)
  }

  @Post()
  @ApiBearerAuth()
  @Roles('ORGANIZER')
  create(@Req() req:AuthRequest, @Body() input:Schedule) {
    return this.series.create(req.userId,input)
  }

  @Post(':id/join')
  @ApiBearerAuth()
  join(@seriesId id:string, @Req() req:AuthRequest) {
    return this.series.join(id,req.userId)
  }

  @Post(':id/rounds/:round/results')
  @ApiBearerAuth()
  @Roles('ORGANIZER')
  results(@seriesId id:string, @Param('round',ParseIntPipe) round:number, @Req() req:AuthRequest, @Body() input:Sheet) {
    return this.series.submit(id,round,req.userId,input)
  }
}

@Module({
  imports:[PrismaModule],controllers:[EliminationController],providers:[EliminationService],exports:[EliminationService],
})
export class EliminationModule {}
