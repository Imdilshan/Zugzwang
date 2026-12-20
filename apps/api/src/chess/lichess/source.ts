import { Injectable } from '@nestjs/common'
import { z } from 'zod'
import { DomainError } from '../../common/http'
import { PrismaService } from '../../common/prisma/prisma.service'
import { ResultSource } from '../results/source'


export const username = z.string().min(1).max(100).toLowerCase()
const player = z.object({ user: z.object({ id: username }), rating: z.int().positive().max(10000), provisional: z.boolean().optional() })
const seconds = z.int().min(0).max(2147483647)
export const endings = ['mate', 'resign', 'stalemate', 'timeout', 'draw', 'outoftime', 'insufficientMaterialClaim'] as const
export const exported = z.object({
  id: z.string().regex(/^[a-zA-Z0-9]{8}$/), rated: z.literal(true), variant: z.literal('standard'),
  status: z.enum(endings),
  players: z.object({ white: player, black: player }),
  clock: z.object({ initial: seconds, increment: seconds }),
  lastMoveAt: z.int().positive(), winner: z.enum(['white', 'black']).optional(),
}).refine(g => g.clock.initial + g.clock.increment > 0 &&
  (!['mate', 'resign'].includes(g.status) || g.winner !== undefined) &&
  (!['draw', 'stalemate'].includes(g.status) || !g.winner))

type Input = { game: z.infer<typeof exported>, identity: string }

@Injectable()
export class LichessSource implements ResultSource<Input> {
  constructor(private db: PrismaService) {}

  async normalize(actor: string, { game, identity }: Input) {
    const white = game.players.white.user.id
    const black = game.players.black.user.id
    if (white === black || ![white, black].includes(identity)) {
      throw new DomainError(403, 'NOT_PARTICIPANT', 'Import only your own games.')
    }
    const reporterWhite = white === identity
    const other = reporterWhite ? game.players.black : game.players.white
    const opponent = await this.db.user.findUnique({
      where: { lichessId: other.user.id }, select: { id: true, disabledAt: true },
    })
    if (opponent?.disabledAt) throw new DomainError(409, 'INACTIVE_PLAYER', 'Inactive opponent.')
    const outcome = !game.winner ? 'DRAW' : (game.winner === 'white') === reporterWhite ? 'WIN' : 'LOSS'
    return {
      reporterId: actor, opponentId: opponent?.id ?? null, reporterWhite, outcome,
      ...(!opponent && { externalId: other.user.id, externalRating: other.rating, externalRd: other.provisional ? 500 : 110 }),
      baseSeconds: game.clock.initial, incrementSeconds: game.clock.increment,
      finishedAt: new Date(game.lastMoveAt), sourceId: 'lichess:' + game.id, link: 'https://lichess.org/' + game.id,
    } as const
  }
}
