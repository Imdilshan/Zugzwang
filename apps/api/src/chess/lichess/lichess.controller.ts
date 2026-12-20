import { Body, Controller, Get, Inject, Post, Req } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { createHash, randomBytes } from 'node:crypto'
import { createZodDto } from 'nestjs-zod'
import { z } from 'zod'
import { AuthRequest } from '../../auth/access.guard'
import { CONFIG, Config } from '../../common/config/config'
import { DomainError } from '../../common/http'
import { RedisService } from '../../common/redis/redis.module'
import { PrismaService } from '../../common/prisma/prisma.service'
import { Prisma } from '../../generated/prisma/client'
import { initialWindow, LichessSync } from './sync'
import { LichessClient, unavailable } from './client'
import { username } from './source'

class Callback extends createZodDto(z.strictObject({
  state: z.string().regex(/^[\w-]{43}$/),
  code: z.string().regex(/^\w{1,1024}$/),
})) {}
const random = () => randomBytes(32).toString('base64url')
const key = (req: AuthRequest, state: string) => 'zz:lichess:state:' + req.sessionId + ':' + state
const taken = () => new DomainError(409, 'ALREADY_LINKED', 'One of these accounts is already linked.')

@ApiBearerAuth()
@ApiTags('Lichess')
@Controller('lichess')
export class LichessController {
  private readonly redirect: string
  private readonly clientId: string

  constructor(@Inject(CONFIG) config: Config, private redis: RedisService, private db: PrismaService,
    private client: LichessClient, private sync: LichessSync) {
    this.redirect = (config.WEB_ORIGIN ?? 'http://localhost:4173') + '/lichess/callback'
    this.clientId = 'zugzwang-' + createHash('sha256').update(this.redirect).digest('hex').slice(0, 16)
  }

  @Get()
  async status(@Req() req: AuthRequest) {
    const user = await this.db.user.findUniqueOrThrow({
      where: { id: req.userId }, select: { lichessId: true, syncedAt: true, syncSkipped: true },
    })
    return { ...user, pending: Boolean(user.lichessId) && await this.sync.pending(req.userId) }
  }

  @Post('start')
  async start(@Req() req: AuthRequest) {
    if ((await this.status(req)).lichessId) throw taken()
    const state = random()
    const verifier = random()
    await this.redis.client.set(key(req, state), verifier, 'EX', 600)
    const query = new URLSearchParams({
      response_type: 'code', client_id: this.clientId, redirect_uri: this.redirect, state,
      code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    })
    return { url: 'https://lichess.org/oauth?' + query }
  }

  @Post('complete')
  async complete(@Req() req: AuthRequest, @Body() input: Callback) {
    const verifier = await this.redis.client.getdel(key(req, input.state))
    if (!verifier) throw new DomainError(400, 'INVALID_STATE', 'Link expired. Start again from your account.')
    const token = z.object({ access_token: z.string().min(1) }).safeParse(await this.client.request('/api/token',
      new URLSearchParams({ grant_type: 'authorization_code', code: input.code, client_id: this.clientId,
        redirect_uri: this.redirect, code_verifier: verifier })))
    if (!token.success) throw unavailable()
    const account = z.object({ id: username }).safeParse(
      await this.client.request('/api/account', undefined, token.data.access_token))
    if (!account.success) throw unavailable()
    const lichessId = account.data.id
    try {
      const linked = await this.db.user.updateMany({
        where: { id: req.userId, lichessId: null, disabledAt: null }, data: { lichessId, syncSince: initialWindow() },
      })
      if (!linked.count) throw taken()
      await this.sync.enqueue(req.userId)
      return { lichessId }
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw taken()
      throw error
    }
  }

  @Post('sync')
  async syncNow(@Req() req: AuthRequest) {
    if (!(await this.status(req)).lichessId) {
      throw new DomainError(409, 'LINK_REQUIRED', 'Link your Lichess account first.')
    }
    const allowed = await this.redis.client.set('zz:lichess:manual:' + req.userId, '1', 'EX', 30, 'NX')
    if (!allowed) throw new DomainError(429, 'SYNC_LIMIT', 'Please wait 30 seconds before syncing again.')
    await this.sync.enqueue(req.userId)
    return { pending: true }
  }
}
