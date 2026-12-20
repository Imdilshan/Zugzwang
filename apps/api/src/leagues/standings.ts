import { Injectable, NotFoundException } from '@nestjs/common'
import { preview } from '../chess/domain/glicko'
import { log } from '../common/http'
import { PrismaService } from '../common/prisma/prisma.service'
import { Ranks } from '../common/redis/ranks'
import type { Category, Prisma } from '../generated/prisma/client'

type Row = {
  userId: string, handle: string, rank: number, version: number,
  rating: number, rd: number, volatility: number, ratedAt: Date | null,
}

@Injectable()
export class Standings {
  constructor(private db: PrismaService, private ranks: Ranks) {}

  async version(userId: string, leagueId: string, db: Prisma.TransactionClient = this.db) {
    const league = await db.league.findFirst({
      where: { id: leagueId, members: { some: { userId, user: { disabledAt: null } } } }, select: { version: true },
    })
    if (!league) throw new NotFoundException()
    return league.version
  }

  async board(userId: string, leagueId: string, category: Category, skip: number, take: number) {
    const key = 'league:' + leagueId + ':' + category
    const version = await this.version(userId, leagueId)
    let rows = await this.ranks.get<Row>(key, String(version), skip, skip + take - 1)
    if (!rows) {
      const snapshot = await this.db.$transaction(async tx => {
        const revision = await this.version(userId, leagueId, tx)
        const all = await tx.$queryRaw<Row[]>`
          SELECT m."userId", u.handle, coalesce(r.rating,1500) AS rating, coalesce(r.rd,500) AS rd,
            coalesce(r.volatility,0.09) AS volatility, r."ratedAt", coalesce(r.version,0) AS version,
            rank() OVER (ORDER BY coalesce(r.rating,1500) DESC)::int AS rank
          FROM "LeagueMember" m JOIN "User" u ON u.id = m."userId"
          LEFT JOIN "LeagueRating" r ON r."leagueId" = m."leagueId" AND r."userId" = m."userId"
            AND r.category = ${category}::"Category"
          WHERE m."leagueId" = ${leagueId}::uuid AND u."disabledAt" IS NULL
          ORDER BY rating DESC, m."userId"`
        return { revision, all }
      }, { isolationLevel: 'RepeatableRead' })
      rows = snapshot.all.slice(skip, skip + take)
      try {
        await this.ranks.replace(key, snapshot.revision, String(snapshot.revision),
          snapshot.all.map(row => ({ key: row.userId, score: -row.rating, row })))
      } catch (error) {
        log.warn({ type: (error as Error).name }, 'League rank cache unavailable')
      }
    }
    const now = new Date()
    return rows.map(row => ({
      ...row, ...preview({ ...row, ratedAt: row.ratedAt && new Date(row.ratedAt) }, now),
    }))
  }
}
