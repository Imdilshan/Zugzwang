import type { Prisma, Rating, Report } from '../../generated/prisma/client'
import { DomainError } from '../../common/http'
import { algorithm, preview, rateGame } from '../domain/glicko'
import { ladderEvent } from '../ladder-event'

export async function databaseTime(tx: Prisma.TransactionClient) {
  const [row] = await tx.$queryRaw<{ at: Date }[]>`SELECT clock_timestamp() AS at`
  return row.at
}

export async function applyRatings(tx: Prisma.TransactionClient, game: Report) {
  const { reporterId, opponentId, category } = game
  const pair = [reporterId, opponentId].sort().join(':')
  const day = new Date(game.finishedAt.toISOString().slice(0, 10))
  const [counter] = await tx.$queryRaw<{ count: number }[]>`
    INSERT INTO "PairDay" (pair, day, count) VALUES (${pair}, ${day}::date, 1)
    ON CONFLICT (pair, day) DO UPDATE SET count = "PairDay".count + 1
    WHERE "PairDay".count < 5 RETURNING count`
  if (!counter) throw new DomainError(409, 'PAIR_LIMIT', 'Daily rated game limit reached.')

  const players = await tx.$queryRaw<Rating[]>`
    SELECT r.* FROM "Rating" r JOIN "User" u ON u.id = r."userId"
    WHERE r."userId" IN (${reporterId}::uuid, ${opponentId}::uuid)
      AND category = ${category}::"Category" AND u."disabledAt" IS NULL
    ORDER BY r."userId" FOR UPDATE OF r`
  if (players.length !== 2) throw new DomainError(409, 'INACTIVE_PLAYER', 'Both players must be active.')
  const ratedAt = await databaseTime(tx)
  const whiteId = game.reporterWhite ? reporterId : opponentId
  const [white, black] = players[0].userId === whiteId ? players : players.reverse()
  const before = { white: preview(white, ratedAt), black: preview(black, ratedAt) }
  const score = { WIN: 1, DRAW: 0.5, LOSS: 0 }[game.outcome]
  const whiteScore = game.reporterWhite ? score : 1 - score
  const after = rateGame(before.white, before.black, whiteScore as 0 | 0.5 | 1, category)
  const changes = []
  for (const color of ['white', 'black'] as const) {
    const { userId, version } = color === 'white' ? white : black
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
  return { ratedAt, changes }
}
