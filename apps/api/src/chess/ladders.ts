import { Injectable } from '@nestjs/common'
import { PrismaService } from '../common/prisma/prisma.service'
import type { Category, Rating } from '../generated/prisma/client'
import { preview } from './domain/glicko'
import { Ranks } from '../common/redis/ranks'
import { ladderEvent } from './ladder-event'

type Row = Rating & { handle: string, rank: number }

@Injectable()
export class Ladders {
  constructor(private db: PrismaService, private ranks: Ranks) {}

  async join(userId: string, category: Category) {
    await this.db.$transaction(async tx => {
      const joined = await tx.rating.createMany({ data: [{ userId, category }], skipDuplicates: true })
      if (joined.count) await ladderEvent(tx, category, { userId })
    })
    const row = await this.db.rating.findUniqueOrThrow({ where: { userId_category: { userId, category } } })
    return { ...row, ...preview(row, new Date()) }
  }

  async board(category: Category, skip: number, take: number) {
    return (await this.snapshot(category, skip, take)).rows
  }

  async snapshot(category: Category, skip = 0, take = 100, rebuild = false) {
    const room = 'ladder:' + category
    const cachedPage = async () => {
      if (rebuild) return null
      const latest = await this.db.outbox.findFirst({
        where: { aggregate: room }, orderBy: { version: 'desc' }, select: { version: true },
      })
      const version = latest?.version ?? 0
      const rows = await this.ranks.get<Row>(room, String(version), skip, skip + take - 1)
      return rows ? { rows, version } : null
    }
    const { rows, version } = await cachedPage() ?? await this.db.$transaction(async tx => {
      const latest = await tx.outbox.findFirst({ where: { aggregate: room }, orderBy: { version: 'desc' }, select: { version: true } })
      const version = latest?.version ?? 0
      const rows = await tx.$queryRaw<Row[]>`
      SELECT r.*, u.handle, (rank() OVER (ORDER BY r.rating DESC))::int AS rank
      FROM "Rating" r JOIN "User" u ON u.id = r."userId"
      WHERE category = ${category}::"Category" AND u."disabledAt" IS NULL
      ORDER BY r.rating DESC, r."userId" OFFSET ${rebuild ? 0 : skip} LIMIT ${rebuild ? null : take}`
      return { rows, version }
    }, { isolationLevel: 'RepeatableRead' })
    let applied = false
    if (rebuild) {
      applied = await this.ranks.replace(room, version, String(version), rows.map(row => ({
        key: row.userId, score: -row.rating, row,
      })))
    }
    const now = new Date()
    const page = rebuild ? rows.slice(skip, skip + take) : rows
    return { applied, version, rows: page.map(row => ({
      ...row, ...preview({ ...row, ratedAt: row.ratedAt && new Date(row.ratedAt) }, now),
    })) }
  }

  async profile(userId: string) {
    const ratings = await this.db.rating.findMany({
      where: { userId, user: { disabledAt: null } },
      include: { user: { select: { handle: true } } },
    })
    const now = new Date()
    return ratings.map(row => ({
      handle: row.user.handle, category: row.category, version: row.version, ...preview(row, now),
    }))
  }

  history(category: Category, userId: string, skip: number, take: number) {
    return this.db.$queryRaw`
      SELECT h.version, h."ratedAt", h.before, h.after, h.algorithm, h."reportId",
        CASE WHEN r."sourceId" LIKE 'lichess:%' THEN r.link END AS link, r."finishedAt"
      FROM "History" h JOIN "Report" r ON r.id = h."reportId" JOIN "User" u ON u.id = h."userId"
      WHERE h."userId" = ${userId}::uuid AND h.category = ${category}::"Category"
        AND u."disabledAt" IS NULL
      ORDER BY h.version OFFSET ${skip} LIMIT ${take}`
  }
}
