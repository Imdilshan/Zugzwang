import { Body, Controller, Get, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { AuthRequest, Public, Roles } from '../auth/access.guard'
import { ScoreboardService } from '../scoreboard/scoreboard.service'
import { AttemptsService, ManualVerdict } from './attempts.service'
import { Judgment, Page, Roster, Setup, Solo, Staff, Submission } from './contest.dto'
import { ContestsService } from './contests.service'
import { Lifecycle } from './lifecycle'

const contestId = Param('id', ParseUUIDPipe)

@ApiTags('contests')
@Controller('contests')
export class PublicContestsController {
  constructor(private contests: ContestsService, private boards: ScoreboardService) {}

  @Public()
  @Get()
  list(@Query() page: Page) {
    return this.contests.list(page)
  }

  @Public()
  @Get(':id/overview')
  details(@contestId id: string) {
    return this.contests.details(id)
  }

  @Public()
  @Get(':id/scoreboard')
  board(@contestId id: string) {
    return this.boards.board(id)
  }
}

@ApiTags('contests')
@ApiBearerAuth()
@Controller('contests')
export class ContestsController {
  constructor(
    private lifecycle: Lifecycle,
    private contests: ContestsService,
    private attempts: AttemptsService,
    private manual: ManualVerdict,
    private boards: ScoreboardService,
  ) {}

  @Roles('ORGANIZER')
  @Post()
  create(@Req() req: AuthRequest, @Body() body: Setup) {
    return this.contests.create(req.userId, body)
  }

  @Roles('ORGANIZER')
  @Get('mine')
  mine(@Req() req: AuthRequest, @Query() page: Page) {
    return this.contests.list(page, req.userId)
  }

  @Get('assigned')
  assigned(@Req() req: AuthRequest, @Query() page: Page) {
    return this.contests.assigned(page, req.userId)
  }

  @Get(':id/entry')
  entry(@contestId id: string, @Req() req: AuthRequest) {
    return this.contests.entry(id, req.userId)
  }

  @Get(':id/setup')
  details(@contestId id: string, @Req() req: AuthRequest) {
    return this.contests.details(id, req.userId)
  }

  @Put(':id')
  edit(@contestId id: string, @Req() req: AuthRequest, @Body() body: Setup) {
    return this.contests.edit(id, req.userId, body)
  }

  @Post(':id/schedule')
  schedule(@contestId id: string, @Req() req: AuthRequest) {
    return this.contests.schedule(id, req.userId)
  }

  @Roles('ORGANIZER')
  @Post(':id/staff')
  assign(@contestId id: string, @Req() req: AuthRequest, @Body() body: Staff) {
    return this.contests.assign(id, req.userId, body)
  }

  @Post(':id/join')
  join(@contestId id: string, @Req() req: AuthRequest, @Body() body: Solo) {
    return this.contests.register(id, req.userId, body.name)
  }

  @Post(':id/teams')
  register(@contestId id: string, @Req() req: AuthRequest, @Body() body: Roster) {
    return this.contests.register(id, req.userId, body.name, body.userIds)
  }

  @Post(':id/attempts')
  submit(@contestId id: string, @Req() req: AuthRequest, @Body() body: Submission) {
    return this.attempts.submit(id, req.userId, body)
  }

  @Get(':id/attempts')
  queue(@contestId id: string, @Req() req: AuthRequest, @Query() page: Page) {
    return this.attempts.queue(id, req.userId, page)
  }

  @Post(':id/attempts/:sequence/verdicts')
  judge(@contestId id: string, @Param('sequence', ParseIntPipe) sequence: number,
    @Req() req: AuthRequest, @Body() body: Judgment) {
    return this.attempts.judge(id, sequence, req.userId, this.manual, body)
  }

  @Get(':id/scoreboard/live')
  live(@contestId id: string, @Req() req: AuthRequest) {
    return this.boards.board(id, req.userId)
  }

  @Post(':id/freeze')
  freeze(@contestId id: string, @Req() req: AuthRequest) {
    return this.lifecycle.advance(id, { actor: req.userId, action: 'freeze' })
  }

  @Post(':id/reveal')
  reveal(@contestId id: string, @Req() req: AuthRequest) {
    return this.lifecycle.advance(id, { actor: req.userId, action: 'reveal' })
  }

  @Get(':id/replay')
  replay(@contestId id: string, @Req() req: AuthRequest, @Query('sequence', new ParseIntPipe({ optional: true })) sequence?: number) {
    return this.boards.replay(id, req.userId, sequence)
  }
}
