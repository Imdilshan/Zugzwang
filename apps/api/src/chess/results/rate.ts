import { rateSharedLeagues } from '../../leagues/ratings'
import type { Prisma, Rating, Report } from '../../generated/prisma/client'
import { DomainError } from '../../common/http'
import { algorithm, preview, rateGame, type Skill } from '../domain/glicko'
import { ladderEvent } from '../ladder-event'

export async function databaseTime(tx: Prisma.TransactionClient) {
  const [row] = await tx.$queryRaw<{ at: Date }[]>`SELECT clock_timestamp() AS at`
  return row.at
}

async function reserveGame(tx: Prisma.TransactionClient, game: Report) {
  const { reporterId, opponentId } = game
  const pair = opponentId ? [reporterId, opponentId].sort().join(':') : reporterId + ':lichess:' + game.externalId
  const day = new Date(game.finishedAt.toISOString().slice(0, 10))
  const [counter] = await tx.$queryRaw<{ count: number }[]>`
    INSERT INTO "PairDay" (pair, day, count) VALUES (${pair}, ${day}::date, 1)
    ON CONFLICT (pair, day) DO UPDATE SET count = "PairDay".count + 1
    WHERE "PairDay".count < 5 RETURNING count`
  if (!counter) throw new DomainError(409, 'PAIR_LIMIT', 'Daily rated game limit reached.')

  if (opponentId) {
    const linked = await tx.user.findMany({ where: { id: { in: [reporterId, opponentId] } }, select: { id: true, lichessId: true } })
    const prior = linked.flatMap(u => u.lichessId ? [
      (u.id === reporterId ? opponentId : reporterId) + ':lichess:' + u.lichessId,
    ] : [])
    if (prior.length) {
      const external = await tx.pairDay.aggregate({ where: { day, pair: { in: prior } }, _sum: { count: true } })
      if (counter.count + (external._sum.count ?? 0) > 5) throw new DomainError(409, 'PAIR_LIMIT', 'Daily rated game limit reached.')
    }
  }
}

// A later link adds only the missing side, using the original reporter's pregame strength.
export async function applyRatings(tx: Prisma.TransactionClient, game: Report, original?: Skill) {
  const { reporterId, opponentId, category } = game
  if (!original) await reserveGame(tx, game)
  const players = await tx.$queryRaw<Rating[]>`
    SELECT r.* FROM "Rating" r JOIN "User" u ON u.id = r."userId"
    WHERE r."userId" IN (${reporterId}::uuid, ${opponentId}::uuid)
      AND category = ${category}::"Category" AND u."disabledAt" IS NULL
    ORDER BY r."userId" FOR UPDATE OF r`
  if (players.length !== (opponentId ? 2 : 1)) throw new DomainError(409, 'INACTIVE_PLAYER', 'Both players must be active.')
  const ratedAt = await databaseTime(tx)
  const reporter = original ? { ...original, ratedAt: null, userId: null, version: 0 }
    : players.find(row => row.userId === reporterId)!
  const opponent = players.find(row => row.userId === opponentId) ?? {
    userId: null, version: 0, rating: game.externalRating!, rd: game.externalRd!, volatility: 0.09, ratedAt: null,
  }
  const [white, black] = game.reporterWhite ? [reporter, opponent] : [opponent, reporter]
  const before = { white: preview(white, ratedAt), black: preview(black, ratedAt) }
  const score = { WIN: 1, DRAW: 0.5, LOSS: 0 }[game.outcome]
  const whiteScore = game.reporterWhite ? score : 1 - score
  const after = rateGame(before.white, before.black, whiteScore as 0 | 0.5 | 1, category)
  const changes = []
  for (const color of ['white', 'black'] as const) {
    const { userId, version } = color === 'white' ? white : black
    if (!userId) continue
    const change = { userId, version: version + 1, ...after[color] }
    await tx.rating.update({
      where: { userId_category: { userId, category } },
      data: { ...after[color], ratedAt, version: change.version },
    })
    await tx.history.create({ data: {
      userId, category, version: change.version, reportId: game.id, ratedAt, algorithm,
      before: before[color], after: after[color],
    } })
    changes.push(change)
  }
  await ladderEvent(tx, category, { reportId: game.id, changes })
  await rateSharedLeagues(tx, game, ratedAt, whiteScore as 0 | 0.5 | 1)
  return { ratedAt, changes }
}
