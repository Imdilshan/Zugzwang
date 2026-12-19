import { Injectable } from '@nestjs/common'
import { z } from 'zod'
import { DomainError } from '../../common/http'
import { PrismaService } from '../../common/prisma/prisma.service'
import { ResultSource } from '../results/source'
import { LichessClient } from './client'

export const username = z.string().min(1).max(100).toLowerCase()
const player = z.object({ user: z.object({ id: username }) })
const seconds = z.int().min(0).max(2147483647)
const exported = z.object({
  id: z.string(), rated: z.literal(true), variant: z.literal('standard'),
  status: z.enum(['mate', 'resign', 'stalemate', 'timeout', 'draw', 'outoftime', 'insufficientMaterialClaim']),
  players: z.object({ white: player, black: player }),
  clock: z.object({ initial: seconds, increment: seconds }),
  lastMoveAt: z.int().positive(), winner: z.enum(['white', 'black']).optional(),
}).refine(g => g.clock.initial + g.clock.increment > 0 &&
  (!['mate', 'resign'].includes(g.status) || g.winner !== undefined) &&
  (!['draw', 'stalemate'].includes(g.status) || !g.winner))

@Injectable()
export class LichessSource implements ResultSource<string> {
  constructor(private db: PrismaService, private client: LichessClient) {}

  async normalize(actor: string, id: string) {
    const user = await this.db.user.findUniqueOrThrow({ where: { id: actor }, select: { lichessId: true } })
    if (!user.lichessId) throw new DomainError(409, 'LINK_REQUIRED', 'Link your Lichess account first.')
    const parsed = exported.safeParse(await this.client.request('/game/export/' + id + '?moves=false'))
    if (!parsed.success || parsed.data.id !== id) {
      throw new DomainError(422, 'INELIGIBLE_GAME', 'Choose a finished, rated standard game with a clock.')
    }
    const game = parsed.data
    const white = game.players.white.user.id
    const black = game.players.black.user.id
    if (![white, black].includes(user.lichessId)) {
      throw new DomainError(403, 'NOT_PARTICIPANT', 'Import only your own games.')
    }
    const reporterWhite = white === user.lichessId
    const opponent = await this.db.user.findUnique({
      where: { lichessId: reporterWhite ? black : white, disabledAt: null }, select: { id: true },
    })
    if (!opponent) throw new DomainError(409, 'OPPONENT_UNLINKED', 'Your opponent needs a linked account.')
    const outcome = !game.winner ? 'DRAW' : (game.winner === 'white') === reporterWhite ? 'WIN' : 'LOSS'
    return {
      reporterId: actor, opponentId: opponent.id, reporterWhite, outcome,
      baseSeconds: game.clock.initial, incrementSeconds: game.clock.increment,
      finishedAt: new Date(game.lastMoveAt), sourceId: 'lichess:' + id, link: 'https://lichess.org/' + id,
    } as const
  }
}
