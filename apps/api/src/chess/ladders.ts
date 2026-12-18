import { Injectable } from '@nestjs/common'
import { PrismaService } from '../common/prisma/prisma.service'
import type { Category, Rating } from '../generated/prisma/client'
import { preview } from './domain/glicko'

@Injectable()
export class Ladders {
  constructor(private db: PrismaService) {}

  async join(userId: string, category: Category) {
    await this.db.rating.createMany({ data: [{ userId, category }], skipDuplicates: true })
    const row = await this.db.rating.findUniqueOrThrow({ where: { userId_category: { userId, category } } })
    return { ...row, ...preview(row, new Date()) }
  }

  async board(category: Category, skip: number, take: number) {
    const rows = await this.db.$queryRaw<(Rating & { handle: string, rank: number })[]>`
      SELECT r.*, u.handle, (rank() OVER (ORDER BY r.rating DESC))::int AS rank
      FROM "Rating" r JOIN "User" u ON u.id = r."userId"
      WHERE category = ${category}::"Category" AND u."disabledAt" IS NULL
      ORDER BY r.rating DESC, r."userId" OFFSET ${skip} LIMIT ${take}`
    const now = new Date()
    return rows.map(row => ({ ...row, ...preview(row, now) }))
  }

  history(category: Category, userId: string, skip: number, take: number) {
    return this.db.$queryRaw`
      SELECT h.version, h."ratedAt", h.before, h.after, h.algorithm, h."reportId"
      FROM "History" h JOIN "User" u ON u.id = h."userId"
      WHERE h."userId" = ${userId}::uuid AND h.category = ${category}::"Category"
        AND u."disabledAt" IS NULL
      ORDER BY h.version OFFSET ${skip} LIMIT ${take}`
  }
}
