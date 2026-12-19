import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { DomainError } from '../../common/http'
import { PrismaService } from '../../common/prisma/prisma.service'
import { Prisma, Report, ReportStatus } from '../../generated/prisma/client'
import { normalize, ResultSource } from './source'
import { applyRatings, databaseTime } from './rate'

type Action = 'CONFIRM' | 'DISPUTE' | 'APPROVE' | 'VOID'

async function record(tx: Prisma.TransactionClient, report: Report, version: number, changes: Prisma.InputJsonValue = []) {
  await tx.outbox.create({ data: {
    aggregate: 'report:' + report.id, version, kind: 'chess.' + report.status.toLowerCase(),
    payload: { reportId: report.id, category: report.category, changes },
  } })
  return report
}

async function expire(tx: Prisma.TransactionClient, id: string, at: Date) {
  const report = await tx.report.update({ where: { id }, data: { status: 'EXPIRED', resolvedAt: at } })
  return record(tx, report, 2)
}

@Injectable()
export class ReportsService {
  constructor(private db: PrismaService) {}

  async submit<T>(actor: string, source: ResultSource<T>, input: T) {
    const game = await normalize(source, actor, input)
    try {
      return await this.db.$transaction(async tx => {
        const members = await tx.rating.count({ where: {
          category: game.category, userId: { in: [game.reporterId, game.opponentId] }, user: { disabledAt: null },
        } })
        if (members !== 2) throw new DomainError(409, 'JOIN_REQUIRED', 'Both players must join this ladder.')
        const createdAt = await databaseTime(tx)
        const expiresAt = new Date(createdAt.getTime() + 86_400_000)
        const report = await tx.report.create({ data: { ...game, createdAt, expiresAt } })
        return record(tx, report, 1)
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new DomainError(409, 'DUPLICATE_GAME', 'This game has already been reported.')
      }
      throw error
    }
  }

  list(where: Prisma.ReportWhereInput, skip: number, take: number) {
    return this.db.report.findMany({ where, skip, take,
      include: { reporter: { select: { handle: true } }, opponent: { select: { handle: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] })
  }

  async decide(id: string, actor: string, action: Action, reason?: string) {
    const result = await this.db.$transaction(async tx => {
      const [game] = await tx.$queryRaw<Report[]>`SELECT * FROM "Report" WHERE id = ${id}::uuid FOR UPDATE`
      if (!game) throw new NotFoundException()
      const admin = action === 'APPROVE' || action === 'VOID'
      if (admin ? [game.reporterId, game.opponentId].includes(actor) : game.opponentId !== actor) {
        throw new ForbiddenException()
      }
      const now = await databaseTime(tx)
      if (game.status === 'PENDING' && game.expiresAt <= now) return expire(tx, id, now)
      if (game.status === 'EXPIRED') return game
      const status: ReportStatus = action === 'DISPUTE' ? 'DISPUTED' : action === 'VOID' ? 'VOID' : 'CONFIRMED'
      if (game.status === status && (status === 'DISPUTED' || game.resolvedBy === actor)) return game
      if (game.status !== (admin ? 'DISPUTED' : 'PENDING')) {
        throw new DomainError(409, 'REPORT_STATE', 'This action is unavailable for this report.')
      }
      const update = status === 'CONFIRMED' ? await applyRatings(tx, game) : null
      const data = status === 'DISPUTED'
        ? { status, dispute: reason }
        : { status, reason, resolvedAt: update?.ratedAt ?? now, resolvedBy: actor }
      const report = await tx.report.update({ where: { id }, data })
      return record(tx, report, admin ? 3 : 2, update?.changes)
    })
    if (result.status === 'EXPIRED') throw new DomainError(409, 'REPORT_EXPIRED', 'This report has expired.')
    return result
  }

  async expireDue() {
    return this.db.$transaction(async tx => {
      const due = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Report" WHERE status = 'PENDING' AND "expiresAt" <= now()
        ORDER BY "expiresAt" LIMIT 50 FOR UPDATE SKIP LOCKED`
      const now = await databaseTime(tx)
      for (const { id } of due) await expire(tx, id, now)
      return due.length
    })
  }
}
