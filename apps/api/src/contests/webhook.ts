import {
  Body, Controller, ForbiddenException, Headers, HttpCode, Injectable, Param, ParseUUIDPipe,
  Post, Put, RawBodyRequest, Req, UnauthorizedException,
} from '@nestjs/common'
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger'
import { createPublicKey, verify } from 'node:crypto'
import { createZodDto } from 'nestjs-zod'
import { z } from 'zod'
import { AuthRequest, Public, Roles } from '../auth/access.guard'
import { Decision } from '../generated/prisma/client'
import { AttemptsService, VerdictSource } from './attempts.service'
import { ContestStore, conflict } from './context'

class Key extends createZodDto(z.strictObject({
  publicKey: z.string().regex(/^[\w-]{43}$/).refine(x => Buffer.from(x, 'base64url').toString('base64url') === x).nullable(),
})) {}

class Delivery extends createZodDto(z.strictObject({
  contestId: z.uuid().toLowerCase(),
  deliveryId: z.uuid().toLowerCase(),
  attemptSequence: z.int().positive().max(2147483647),
  expectedRevision: z.int().nonnegative().max(2147483646),
  decision: z.enum(Decision),
  signedAt: z.iso.datetime(),
})) {}

@Injectable()
export class ExternalJudge implements VerdictSource<Delivery> {
  normalize({ decision, expectedRevision, deliveryId }: Delivery) {
    return { decision, expectedRevision, deliveryId, source: 'webhook' }
  }
}

@ApiTags('judge')
@Controller('contests')
export class JudgeController {
  constructor(private store: ContestStore, private attempts: AttemptsService, private judge: ExternalJudge) {}

  @Put(':id/judge-key')
  @ApiBearerAuth()
  @Roles('ORGANIZER')
  configure(@Param('id', ParseUUIDPipe) id: string, @Req() req: AuthRequest, @Body() input: Key) {
    return this.store.write(id, async ({ tx, contest }) => {
      if (contest.ownerId !== req.userId) throw new ForbiddenException()
      if (contest.state === 'FINALIZED') conflict('Judging is closed.')
      await tx.contest.update({ where: { id }, data: { judgeKey: input.publicKey } })
      return { enabled: Boolean(input.publicKey) }
    })
  }

  @Post('judge/webhook')
  @Public()
  @HttpCode(200)
  @ApiHeader({ name: 'X-Judge-Signature', required: true })
  async receive(@Body() input: Delivery, @Req() req: RawBodyRequest<Request>,
    @Headers('x-judge-signature') signature?: string) {
    if (!signature || !/^[\w-]{86}$/.test(signature) || !req.rawBody ||
        Math.abs(Date.now() - Date.parse(input.signedAt)) > 300000) throw new UnauthorizedException()
    const contest = await this.store.db.contest.findUnique({
      where: { id: input.contestId }, select: { ownerId: true, judgeKey: true },
    })
    if (!contest?.judgeKey) throw new UnauthorizedException()
    const key = createPublicKey({ format: 'jwk', key: { kty: 'OKP', crv: 'Ed25519', x: contest.judgeKey } })
    const bytes = Buffer.from(signature, 'base64url')
    if (bytes.toString('base64url') !== signature || !verify(null, req.rawBody, key, bytes)) {
      throw new UnauthorizedException()
    }
    const verdict = await this.attempts.judge(input.contestId, input.attemptSequence, contest.ownerId,
      this.judge, input, contest.judgeKey)
    return { deliveryId: verdict.deliveryId, revision: verdict.revision, sequence: verdict.sequence }
  }
}
