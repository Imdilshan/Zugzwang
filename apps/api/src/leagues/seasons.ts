import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Category, Prisma, Season, SeasonResult } from '../generated/prisma/client'
import { PrismaService } from '../common/prisma/prisma.service'
import { DomainError } from '../common/http'
import { preview } from '../chess/domain/glicko'
import { Standings } from './standings'

const day = 86400000
const minimum = 10

async function clock(tx: Prisma.TransactionClient) {
  const [row] = await tx.$queryRaw<{at: Date}[]>`SELECT clock_timestamp() AS at`
  return row.at
}

async function changed(tx: Prisma.TransactionClient, leagueId: string, seasonId: string) {
  const { version } = await tx.league.update({ where: { id: leagueId }, data: { version: { increment: 1 } } })
  await tx.outbox.create({ data: {
    aggregate: 'league:' + leagueId, version, kind: 'league.season', payload: { seasonId },
  } })
}

// Use the same population and full-precision ranks for live reads and final snapshots.
function rankings(season: Season, at: Date, category: Category) {
  const cutoff = at < season.endsAt ? at : season.endsAt
  return Prisma.sql`
    WITH roster AS (
      SELECT "userId" FROM "LeagueMember"
      WHERE "leagueId" = ${season.leagueId}::uuid AND "joinedAt" <= ${cutoff}
      UNION
      SELECT "userId" FROM "LeagueTerm"
      WHERE "leagueId" = ${season.leagueId}::uuid AND "joinedAt" <= ${cutoff} AND "leftAt" > ${cutoff}
    ), scores AS (
      SELECT m."userId", u.handle, coalesce(r.rating,1500) AS rating, coalesce(r.rd,500) AS rd,
        coalesce(r.volatility,0.09) AS volatility, r."ratedAt", coalesce(r.games,0) AS games
      FROM roster m JOIN "User" u ON u.id=m."userId"
      LEFT JOIN "SeasonRating" r ON r."seasonId"=${season.id}::uuid AND r."userId"=m."userId"
        AND r.category=${category}::"Category"
      WHERE u."disabledAt" IS NULL OR u."disabledAt" > ${cutoff}
    )
    SELECT ${season.id}::uuid AS "seasonId", ${category}::"Category" AS category, scores.*,
      rank() OVER (ORDER BY rating DESC)::int AS rank,
      (games >= ${minimum} AND rating = max(rating) FILTER (WHERE games >= ${minimum}) OVER ()) AS champion
    FROM scores`
}

@Injectable()
export class Seasons {
  constructor(private db: PrismaService, private standings: Standings) {}

  create(actor: string, leagueId: string, input: {name: string, startsAt?: string, endsAt: string}) {
    return this.db.$transaction(async tx => {
      const [league] = await tx.$queryRaw<{ownerId:string}[]>`
        SELECT "ownerId" FROM "League" WHERE id=${leagueId}::uuid FOR UPDATE`
      if (!league) throw new NotFoundException()
      await this.standings.version(actor, leagueId, tx)
      if (league.ownerId !== actor) throw new ForbiddenException()
      const now = await clock(tx)
      const startsAt = input.startsAt ? new Date(input.startsAt) : now
      const endsAt = new Date(input.endsAt)
      const deadline = new Date(+endsAt + day)
      if (startsAt < now || endsAt <= startsAt || !Number.isFinite(+deadline)) {
        throw new DomainError(400, 'INVALID_DATES', 'Choose a future start or start now, then choose a later end.')
      }
      const conflict = await tx.season.findFirst({
        where: { leagueId, startsAt: { lt: endsAt }, endsAt: { gt: startsAt } },
      })
      if (conflict) throw new DomainError(409, 'SEASON_OVERLAP', 'This league already has a season during those dates.')
      const season = await tx.season.create({ data: { leagueId, name: input.name, startsAt, endsAt, deadline } })
      await changed(tx, leagueId, season.id)
      return season
    })
  }

  async list(userId: string, leagueId: string, skip: number, take: number, archived: boolean) {
    await this.standings.version(userId, leagueId)
    return this.db.season.findMany({
      where: { leagueId, finalizedAt: archived ? { not: null } : null },
      orderBy: { startsAt: archived ? 'desc' : 'asc' }, skip, take,
      include: { results: { where: { champion: true }, select: { category: true, handle: true },
        orderBy: [{ category: 'asc' }, { handle: 'asc' }] } },
    })
  }

  board(userId: string, leagueId: string, id: string, category: Category, skip: number, take: number) {
    return this.db.$transaction(async tx => {
      await this.standings.version(userId, leagueId, tx)
      const season = await tx.season.findFirst({ where: { id, leagueId } })
      if (!season) throw new NotFoundException()
      const at = await clock(tx)
      if (at < season.startsAt) return []
      const rows = season.finalizedAt
        ? await tx.seasonResult.findMany({ where: { seasonId: id, category }, skip, take,
            orderBy: [{ rank: 'asc' }, { userId: 'asc' }] })
        : await tx.$queryRaw<SeasonResult[]>`${rankings(season, at, category)}
            ORDER BY rating DESC, "userId" OFFSET ${skip} LIMIT ${take}`
      const asOf = at < season.deadline ? at : season.deadline
      return rows.map(row => ({ ...row, ...preview(row, asOf), champion: Boolean(season.finalizedAt && row.champion) }))
    }, { isolationLevel: 'RepeatableRead' })
  }

  async finalizeDue() {
    return this.db.$transaction(async tx => {
      // Take the same league lock as game approval, then recheck the deadline and state.
      const [target] = await tx.$queryRaw<{leagueId:string,id:string}[]>`
        SELECT s."leagueId",s.id FROM "Season" s JOIN "League" l ON l.id=s."leagueId"
        WHERE s."finalizedAt" IS NULL AND s.deadline <= now()
        ORDER BY s.deadline,s.id LIMIT 1 FOR UPDATE OF l SKIP LOCKED`
      if (!target) return false
      const season = await tx.season.findFirst({ where: { id: target.id, finalizedAt: null } })
      if (!season) return false
      const finalizedAt = await clock(tx)
      for (const category of Object.values(Category)) {
        await tx.$executeRaw`INSERT INTO "SeasonResult"
          ("seasonId",category,"userId",handle,rating,rd,volatility,"ratedAt",games,rank,champion)
          ${rankings(season, finalizedAt, category)}`
      }
      await tx.season.update({ where: { id: season.id }, data: { finalizedAt } })
      await changed(tx, season.leagueId, season.id)
      return true
    }, { timeout: 30000 })
  }
}
