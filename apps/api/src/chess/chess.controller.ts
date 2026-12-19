import { Body, Controller, Get, Param, ParseEnumPipe, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { createZodDto } from 'nestjs-zod'
import { z } from 'zod'
import { AuthRequest, Public, Roles } from '../auth/access.guard'
import { Category, ReportStatus } from '../generated/prisma/client'
import { Ladders } from './ladders'
import { ReportsService } from './results/reports.service'
import { DecisionDto, DisputeDto, ManualSource, ReportDto } from './results/source'

const pagination = z.strictObject({
  skip: z.coerce.number().int().min(0).max(2147483647).default(0),
  take: z.coerce.number().int().min(1).max(100).default(25),
})
class Page extends createZodDto(pagination) {}
class Filters extends createZodDto(pagination.extend({ status: z.enum(ReportStatus).optional() })) {}
const categoryParam = Param('category', new ParseEnumPipe(Category))

@ApiTags('ladders')
@Controller('chess/ladders')
export class LadderController {
  constructor(private ladders: Ladders) {}

  @Post(':category/join')
  @ApiBearerAuth()
  join(@Req() req: AuthRequest, @categoryParam category: Category) {
    return this.ladders.join(req.userId, category)
  }

  @Public()
  @Get(':category')
  board(@categoryParam category: Category, @Query() page: Page) {
    return this.ladders.board(category, page.skip, page.take)
  }

  @Public()
  @Get('profiles/:userId/ratings')
  profile(@Param('userId', ParseUUIDPipe) id: string) {
    return this.ladders.profile(id)
  }

  @Public()
  @Get(':category/:userId/history')
  history(@categoryParam category: Category, @Param('userId', ParseUUIDPipe) id: string, @Query() page: Page) {
    return this.ladders.history(category, id, page.skip, page.take)
  }
}

@ApiBearerAuth()
@ApiTags('chess reports')
@Controller('chess/reports')
export class ReportsController {
  constructor(private reports: ReportsService, private manual: ManualSource) {}

  @Post()
  submit(@Req() req: AuthRequest, @Body() input: ReportDto) {
    return this.reports.submit(req.userId, this.manual, input)
  }

  @Get()
  mine(@Req() req: AuthRequest, @Query() page: Filters) {
    const id = req.userId
    return this.reports.list({ status: page.status, OR: [{ reporterId: id }, { opponentId: id }] }, page.skip, page.take)
  }

  @Post(':id/confirm')
  confirm(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.reports.decide(id, req.userId, 'CONFIRM')
  }

  @Post(':id/dispute')
  dispute(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string, @Body() input: DisputeDto) {
    return this.reports.decide(id, req.userId, 'DISPUTE', input.reason)
  }

  @Roles('ADMIN')
  @Get('disputes')
  disputes(@Query() page: Page) {
    return this.reports.list({ status: 'DISPUTED' }, page.skip, page.take)
  }

  @Roles('ADMIN')
  @Post(':id/resolve')
  resolve(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string, @Body() input: DecisionDto) {
    return this.reports.decide(id, req.userId, input.decision, input.reason)
  }
}
