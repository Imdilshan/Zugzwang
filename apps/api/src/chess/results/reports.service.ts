import { z } from 'zod'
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

type Game = Awaited<ReturnType<typeof normalize>>

function linkedGame(link?: string | null) {
  if (!link || !URL.canParse(link)) return undefined
  const url = new URL(link)
  if (!['lichess.org', 'www.lichess.org'].includes(url.hostname)) return undefined
  const match = /^\/(?:game\/export\/|embed\/)?([a-zA-Z0-9]{8})(?:[a-zA-Z0-9]{4})?(?:\/|$)/.exec(url.pathname)
  return match && 'lichess:' + match[1]
}

function matches(report: Report, game: Game) {
  const same = report.reporterId === game.reporterId
  const outcome = same ? report.outcome : { WIN: 'LOSS', DRAW: 'DRAW', LOSS: 'WIN' }[report.outcome]
  return (report.reporterWhite === game.reporterWhite) === same && game.outcome === outcome &&
    game.baseSeconds === report.baseSeconds && game.incrementSeconds === report.incrementSeconds
}

async function reconcile(tx: Prisma.TransactionClient, game: Game) {
  const evidence = game.sourceId ?? linkedGame(game.link)
  if (evidence) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'source:' + evidence}))`
    const known = await tx.report.findUnique({ where: { sourceId: evidence } })
    if (known) {
      if (game.sourceId && [known.reporterId, known.opponentId].includes(game.reporterId)) return known
      if (game.sourceId && known.externalId && !known.opponentId && known.reporterId === game.opponentId &&
          matches(known, game) && await tx.user.count({ where: { id: game.reporterId, lichessId: known.externalId, disabledAt: null } })) {
        const first = await tx.history.findUniqueOrThrow({
          where: { reportId_userId: { reportId: known.id, userId: known.reporterId } },
        })
        const strength = z.object({ rating: z.number(), rd: z.number(), volatility: z.number() }).parse(first.before)
        const report = await tx.report.update({ where: { id: known.id }, data: { opponentId: game.reporterId } })
        await tx.rating.createMany({ data: [{ userId: game.reporterId, category: report.category }], skipDuplicates: true })
        const update = await applyRatings(tx, report, strength)
        return record(tx, report, 3, update.changes)
      }
      throw new DomainError(409, 'DUPLICATE_GAME', 'This game has already been reported.')
    }
  }
  if (!game.opponentId) {
    const linked = await tx.report.findMany({
      where: { OR: [{ reporterId: game.reporterId }, { opponentId: game.reporterId }],
        link: { contains: game.sourceId?.slice(8) }, sourceId: null },
      select: { link: true },
    })
    if (linked.some(row => linkedGame(row.link) === game.sourceId)) {
      throw new DomainError(409, 'MANUAL_CONFLICT', 'An existing report references this game.')
    }
    return
  }
  const pair = [game.reporterId, game.opponentId].sort()
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'games:' + pair.join(':')}))`
  const minute = Math.floor(game.finishedAt.getTime() / 60000) * 60000
  const rows = await tx.$queryRaw<Report[]>`
    SELECT * FROM "Report"
    WHERE LEAST("reporterId","opponentId") = ${pair[0]}::uuid
      AND GREATEST("reporterId","opponentId") = ${pair[1]}::uuid
      AND (("finishedAt" >= ${new Date(minute)} AND "finishedAt" < ${new Date(minute + 60000)})
        OR "sourceId" = ${evidence || null}
        OR (${Boolean(evidence)} AND link IS NOT NULL AND position(${evidence?.slice(8) ?? ''} in link) > 0))
    FOR UPDATE`
  if (game.sourceId) {
    const known = rows.find(row => row.sourceId === game.sourceId)
    if (known) return known
  }
  const candidates = rows.filter(row => {
    const linked = row.sourceId ?? linkedGame(row.link)
    if (evidence && linked === evidence) return true
    if (game.sourceId && row.sourceId) return false
    return row.finishedAt.getTime() === game.finishedAt.getTime() ||
      (Boolean(game.sourceId || row.sourceId) && Math.abs(row.finishedAt.getTime() - game.finishedAt.getTime()) < 60000 &&
        (row.finishedAt.getTime() === minute || game.finishedAt.getTime() === minute))
  })
  if (!candidates.length) return
  if (!game.sourceId) throw new DomainError(409, 'DUPLICATE_GAME', 'This game has already been reported.')
  const [report] = candidates
  const link = linkedGame(report.link)
  if (candidates.length !== 1 || !matches(report, game) || (link && link !== game.sourceId) ||
      !['PENDING', 'CONFIRMED'].includes(report.status)) {
    throw new DomainError(409, 'MANUAL_CONFLICT', 'An existing report conflicts with this game.')
  }
  const data = { sourceId: game.sourceId, link: game.link }
  if (report.status === 'CONFIRMED') return tx.report.update({ where: { id: report.id }, data })
  const now = await databaseTime(tx)
  if (report.expiresAt <= now) throw new DomainError(409, 'REPORT_EXPIRED', 'This report has expired.')
  return tx.report.update({ where: { id: report.id }, data: { ...data, finishedAt: game.finishedAt } })
}

@Injectable()
export class ReportsService {
  constructor(private db: PrismaService) {}

  async submit<T>(actor: string, source: ResultSource<T>, input: T) {
    const game = await normalize(source, actor, input)
    try {
      return await this.db.$transaction(async tx => {
        const previous = await reconcile(tx, game)
        if (previous?.status === 'CONFIRMED') return previous
        const ids = game.opponentId ? [game.reporterId, game.opponentId].sort() : [game.reporterId]
        if (game.sourceId) {
          await tx.rating.createMany({
            data: ids.map(userId => ({ userId, category: game.category })), skipDuplicates: true,
          })
        }
        const members = await tx.rating.count({ where: {
          category: game.category, userId: { in: ids }, user: { disabledAt: null },
        } })
        if (members !== ids.length) throw new DomainError(409, 'JOIN_REQUIRED', 'Both players must join this ladder.')
        const createdAt = await databaseTime(tx)
        const expiresAt = new Date(createdAt.getTime() + 86_400_000)
        const report = previous ?? await tx.report.create({ data: { ...game, createdAt, expiresAt } })
        if (!previous) await record(tx, report, 1)
        if (!game.sourceId) return report
        const update = await applyRatings(tx, report)
        const confirmed = await tx.report.update({
          where: { id: report.id }, data: { status: 'CONFIRMED', resolvedAt: update.ratedAt },
        })
        return record(tx, confirmed, 2, update.changes)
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
