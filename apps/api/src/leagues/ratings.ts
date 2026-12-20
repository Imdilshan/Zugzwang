import { algorithm, preview, rateGame } from '../chess/domain/glicko'
import type { Prisma, Report } from '../generated/prisma/client'

export async function rateSharedLeagues(tx: Prisma.TransactionClient, game: Report, ratedAt: Date, whiteScore: 0 | 0.5 | 1) {
  const { reporterId, opponentId, category, finishedAt } = game
  if (!opponentId) return
  // Read active and past intervals in one snapshot. Acquire shared league locks in UUID order.
  const shared = await tx.$queryRaw<{id:string}[]>`
    WITH eligible AS (
      SELECT "leagueId","userId" FROM "LeagueMember"
      WHERE "userId" IN (${reporterId}::uuid, ${opponentId}::uuid) AND "joinedAt" <= ${finishedAt}
      UNION
      SELECT "leagueId","userId" FROM "LeagueTerm"
      WHERE "userId" IN (${reporterId}::uuid, ${opponentId}::uuid)
        AND "joinedAt" <= ${finishedAt} AND "leftAt" > ${finishedAt}
    )
    SELECT id FROM "League"
    WHERE id IN (SELECT "leagueId" FROM eligible GROUP BY "leagueId" HAVING count(*) = 2)
    ORDER BY id FOR UPDATE`
  for (const { id: leagueId } of shared) {
    const ids = game.reporterWhite ? [reporterId, opponentId] : [opponentId, reporterId]
    await tx.leagueRating.createMany({
      data: ids.map(userId => ({ leagueId, userId, category })), skipDuplicates: true,
    })
    const players = await tx.leagueRating.findMany({ where: { leagueId, category, userId: { in: ids } } })
    const [white, black] = players[0].userId === ids[0] ? players : players.reverse()
    const before = { white: preview(white, ratedAt), black: preview(black, ratedAt) }
    const after = rateGame(before.white, before.black, whiteScore, category)
    for (const color of ['white','black'] as const) {
      const player = color === 'white' ? white : black
      const key = { leagueId, category, userId: player.userId }
      const version = player.version + 1
      await tx.leagueRating.update({
        where: { leagueId_userId_category: key }, data: { ...after[color], ratedAt, version },
      })
      await tx.leagueHistory.create({ data: {
        ...key, version, ratedAt, reportId: game.id, algorithm, before: before[color], after: after[color],
      } })
    }
    const season = await tx.season.findFirst({ where: {
      leagueId, finalizedAt: null, startsAt: { lte: finishedAt }, endsAt: { gt: finishedAt }, deadline: { gt: ratedAt },
    } })
    if (season) {
      const seasonId = season.id
      await tx.seasonRating.createMany({
        data: ids.map(userId => ({ seasonId, userId, category })), skipDuplicates: true,
      })
      const pair = await tx.seasonRating.findMany({ where: { seasonId, category, userId: { in: ids } } })
      const [w, b] = pair[0].userId === ids[0] ? pair : pair.reverse()
      const change = rateGame(preview(w, ratedAt), preview(b, ratedAt), whiteScore, category)
      for (const player of [w, b]) {
        const key = { seasonId, userId: player.userId, category }
        await tx.seasonRating.update({
          where: { seasonId_userId_category: key },
          data: { ...(player === w ? change.white : change.black), ratedAt, games: { increment: 1 } },
        })
      }
    }
    const { version } = await tx.league.update({ where: { id: leagueId }, data: { version: { increment: 1 } } })
    await tx.outbox.create({ data: {
      aggregate: 'league:' + leagueId, version, kind: 'league.rated', payload: { category, reportId: game.id },
    } })
  }
}
