import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Decision } from '../generated/prisma/client'
import { ContestStore, conflict, event, staff, stateAt } from './context'
import { Judgment, Page, Submission } from './contest.dto'

export interface VerdictSource<T> {
  normalize(input: T): { decision: Decision, expectedRevision: number, source: string, deliveryId?: string }
}

@Injectable()
export class ManualVerdict implements VerdictSource<Judgment> {
  normalize({ decision, expectedRevision }: Judgment) {
    return { decision, expectedRevision, source: 'manual' }
  }
}

@Injectable()
export class AttemptsService {
  constructor(private store: ContestStore) {}

  submit(contestId: string, actorId: string, input: Submission) {
    return this.store.write(contestId, async context => {
      const { tx, contest, now } = context
      const previous = await tx.attempt.findUnique({
        where: { contestId_actorId_requestId: { contestId, actorId, requestId: input.requestId } },
      })
      if (previous) {
        if (previous.label !== input.label || previous.link !== (input.link ?? null) ||
          previous.note !== (input.note ?? null)) conflict('Request ID already used for another attempt.')
        return previous
      }
      const member = await tx.member.findUnique({ where: { contestId_userId: { contestId, userId: actorId } } })
      if (!member) throw new ForbiddenException()
      if (!['RUNNING','FROZEN'].includes(stateAt(contest, now))) conflict('Submissions are closed.')
      const problem = await tx.problem.findUnique({ where: { contestId_label: { contestId, label: input.label } } })
      if (!problem) throw new NotFoundException()
      const sequence = await event(context, 'attempt', { teamId: member.teamId, label: input.label })
      return tx.attempt.create({
        data: { ...input, contestId, actorId, teamId: member.teamId, sequence, recordedAt: now },
      })
    })
  }

  queue(contestId: string, actor: string, page: Page) {
    return this.store.read(contestId, async context => {
      await staff(context, actor)
      const attempts = await context.tx.attempt.findMany({
        ...page, where: { contestId }, orderBy: { sequence: 'asc' },
        include: { verdicts: { orderBy: { revision: 'desc' }, take: 1 } },
      })
      return attempts.map(({ verdicts, ...attempt }) => ({
        ...attempt, decision: verdicts[0]?.decision ?? 'PENDING', revision: verdicts[0]?.revision ?? 0,
      }))
    })
  }

  judge<T>(contestId: string, attemptSequence: number, actorId: string, source: VerdictSource<T>, input: T, verifiedKey?: string) {
    return this.store.write(contestId, async context => {
      await staff(context, actorId)
      const { tx, contest, now } = context
      const { expectedRevision, ...change } = source.normalize(input)
      if (change.deliveryId) {
        if (!verifiedKey || verifiedKey !== contest.judgeKey || actorId !== contest.ownerId) throw new ForbiddenException()
        const existing = await tx.verdict.findUnique({ where: { deliveryId: change.deliveryId } })
        if (existing) {
          if (existing.contestId !== contestId || existing.attemptSequence !== attemptSequence ||
              existing.revision !== expectedRevision + 1 || existing.decision !== change.decision) {
            conflict('Delivery ID already used for another judgment.')
          }
          return existing
        }
      }
      if (contest.state === 'FINALIZED') conflict('Judging is closed.')
      const attempt = await tx.attempt.findUnique({
        where: { contestId_sequence: { contestId, sequence: attemptSequence } },
        include: { verdicts: { orderBy: { revision: 'desc' }, take: 1 } },
      })
      if (!attempt) throw new NotFoundException()
      if ((attempt.verdicts[0]?.revision ?? 0) !== expectedRevision) conflict('Verdict revision changed.')
      const revision = expectedRevision + 1
      const sequence = await event(context, 'verdict', { attemptSequence, revision })
      return tx.verdict.create({
        data: { ...change, contestId, attemptSequence, sequence, revision, actorId, recordedAt: now },
      })
    })
  }
}
