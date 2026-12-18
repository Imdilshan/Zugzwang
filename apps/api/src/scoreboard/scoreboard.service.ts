import { Injectable, NotFoundException } from '@nestjs/common'
import { ContestStore, metadata, staff } from '../contests/context'
import { standings } from './domain/icpc'

@Injectable()
export class ScoreboardService {
  constructor(private store: ContestStore) {}

  board(contestId: string, actor?: string) {
    return this.store.read(contestId, async context => {
      const { tx, contest, now } = context
      if (actor) await staff(context, actor)
      const info = metadata(contest, now)
      if (info.state === 'DRAFT' && !actor) throw new NotFoundException()
      const frozen = info.state !== 'FINALIZED' && contest.freezeAt && now >= contest.freezeAt
      const cutoff = frozen && !actor ? contest.freezeAt! : undefined
      const teams = await tx.team.findMany({ where: { contestId }, select: { id: true, name: true } })
      const problems = await tx.problem.findMany({
        where: { contestId }, select: { label: true }, orderBy: { label: 'asc' },
      })
      const runs = await tx.attempt.findMany({
        where: { contestId }, select: { teamId: true, label: true, sequence: true, recordedAt: true },
      })
      const revisions = await tx.verdict.findMany({
        where: { contestId, recordedAt: cutoff ? { lt: cutoff } : undefined },
        select: { attemptSequence: true, revision: true, recordedAt: true, decision: true },
      })
      const labels = problems.map(problem => problem.label)
      return { ...info, frozen: Boolean(cutoff), labels, rows: standings(contest.startAt, teams, labels, runs, revisions, cutoff) }
    })
  }
}
