import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { DomainError } from '../common/http'
import { PrismaService } from '../common/prisma/prisma.service'
import { Contest, Prisma } from '../generated/prisma/client'

export type Tx = Prisma.TransactionClient
export type Context = { tx: Tx, contest: Contest, now: Date }

export function conflict(message: string): never {
  throw new DomainError(409, 'CONTEST_CONFLICT', message)
}

export function stateAt(contest: Contest, now: Date) {
  if (contest.state === 'DRAFT' || contest.state === 'FINALIZED') return contest.state
  if (now < contest.startAt) return 'SCHEDULED'
  if (now >= contest.endAt) return 'ENDED'
  if (contest.freezeAt && now >= contest.freezeAt) return 'FROZEN'
  return 'RUNNING'
}

export function metadata(contest: Contest, now: Date) {
  const { id, title, startAt, endAt, freezeAt, revealAt } = contest
  return { id, title, startAt, endAt, freezeAt, revealAt, state: stateAt(contest, now) }
}

export async function staff({ tx, contest }: Context, actor: string, manage = false) {
  const user = await tx.user.findUnique({ where: { id: actor }, select: { role: true, disabledAt: true } })
  if (!user || user.disabledAt) throw new ForbiddenException()
  if (actor === contest.ownerId && user.role === 'ORGANIZER') return
  const role = await tx.assignment.findUnique({
    where: { contestId_userId: { contestId: contest.id, userId: actor } },
  })
  if (role?.permission === 'ORGANIZER' && user.role === 'ORGANIZER') return
  if (!manage && role?.permission === 'JUDGE') return
  throw new ForbiddenException()
}

export async function event({ tx, contest }: Context, kind: string, payload: Prisma.InputJsonObject) {
  const { sequence } = await tx.contest.update({
    where: { id: contest.id }, data: { sequence: { increment: 1 } }, select: { sequence: true },
  })
  await tx.outbox.create({ data: {
    aggregate: 'contest:' + contest.id, version: sequence, kind: 'contest.' + kind,
    payload: { contestId: contest.id, ...payload },
  } })
  return sequence
}

@Injectable()
export class ContestStore {
  constructor(readonly db: PrismaService) {}

  async write<T>(id: string, operation: (context: Context) => Promise<T>) {
    try {
      return await this.db.$transaction(async tx => {
        const [contest] = await tx.$queryRaw<Contest[]>`SELECT * FROM "Contest" WHERE id = ${id}::uuid FOR UPDATE`
        if (!contest) throw new NotFoundException()
        const [{ now }] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`
        return operation({ tx, contest, now })
      }, { maxWait: 10000, timeout: 10000 })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        conflict('An entry with these details already exists.')
      }
      throw error
    }
  }

  read<T>(id: string, operation: (context: Context) => Promise<T>) {
    return this.db.$transaction(async tx => {
      const [contest] = await tx.$queryRaw<(Contest & { now: Date })[]>`
        SELECT *, clock_timestamp() AS now FROM "Contest" WHERE id = ${id}::uuid`
      if (!contest) throw new NotFoundException()
      return operation({ tx, contest, now: contest.now })
    }, { isolationLevel: 'RepeatableRead' })
  }
}
