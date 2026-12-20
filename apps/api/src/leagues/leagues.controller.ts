import { Seasons } from './seasons'
import { Standings } from './standings'
import { Category } from '../generated/prisma/client'
import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, ParseEnumPipe, Post, Query, Req } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { createZodDto } from 'nestjs-zod'
import { z } from 'zod'
import { AuthRequest } from '../auth/access.guard'
import { LeaguesService } from './leagues.service'

class CreateLeague extends createZodDto(z.strictObject({ name: z.string().trim().min(1).max(80).regex(/^[^\p{Cc}]+$/u) })) {}
class Invitation extends createZodDto(z.strictObject({ token: z.string().regex(/^[\w-]{43}$/) })) {}
class Schedule extends createZodDto(z.strictObject({
  name: z.string().trim().min(1).max(80).regex(/^[^\p{Cc}]+$/u),
  startsAt: z.iso.datetime({ offset: true }).optional(),
  endsAt: z.iso.datetime({ offset: true }),
})) {}
const pagination = z.strictObject({
  skip: z.coerce.number().int().min(0).max(2147483647).default(0),
  take: z.coerce.number().int().min(1).max(100).default(50),
})
class Page extends createZodDto(pagination) {}
class SeasonPage extends createZodDto(pagination.extend({ archived: z.enum(['true','false']).optional() })) {}

@ApiTags('Leagues')
@ApiBearerAuth()
@Controller('leagues')
export class LeaguesController {
  constructor(private leagues: LeaguesService, private standings: Standings, private seasons: Seasons) {}

  @Post()
  create(@Req() req: AuthRequest, @Body() body: CreateLeague) {
    return this.leagues.create(req.userId, body.name)
  }

  @Get()
  list(@Req() req: AuthRequest, @Query() page: Page) {
    return this.leagues.list(req.userId, page.skip, page.take)
  }

  @Post(':id/seasons')
  schedule(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: Schedule) {
    req.audit = { actor: req.userId, target: id }
    return this.seasons.create(req.userId, id, body)
  }

  @Get(':id/seasons')
  seasonsList(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string, @Query() page: SeasonPage) {
    return this.seasons.list(req.userId, id, page.skip, page.take, page.archived === 'true')
  }

  @Get(':id/seasons/:seasonId/standings/:category')
  seasonBoard(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string,
    @Param('seasonId', ParseUUIDPipe) seasonId: string,
    @Param('category', new ParseEnumPipe(Category)) category: Category, @Query() page: Page) {
    return this.seasons.board(req.userId, id, seasonId, category, page.skip, page.take)
  }

  @Get(':id/standings/:category')
  board(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string,
    @Param('category', new ParseEnumPipe(Category)) category: Category, @Query() page: Page) {
    return this.standings.board(req.userId, id.toLowerCase(), category, page.skip, page.take)
  }

  @Get(':id')
  details(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string, @Query() page: Page) {
    return this.leagues.details(req.userId, id, page.skip, page.take)
  }

  @Post(':id/invite')
  invite(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string) {
    req.audit = { actor: req.userId, target: id }
    return this.leagues.invite(req.userId, id, false)
  }

  @Delete(':id/invite')
  revoke(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string) {
    req.audit = { actor: req.userId, target: id }
    return this.leagues.invite(req.userId, id, true)
  }

  @Post('preview')
  preview(@Body() body: Invitation) {
    return this.leagues.preview(body.token)
  }

  @Post('join')
  join(@Req() req: AuthRequest, @Body() body: Invitation) {
    return this.leagues.join(req.userId, body.token)
  }

  @Delete(':id/members/:userId')
  remove(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) target: string) {
    req.audit = { actor: req.userId, target }
    return this.leagues.remove(req.userId, id, target.toLowerCase())
  }
}
