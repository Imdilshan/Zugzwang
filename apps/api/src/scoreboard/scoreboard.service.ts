import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { ContestStore, metadata, staff } from '../contests/context'
import { fingerprint, Ranks } from '../common/redis/ranks'
import { standings } from './domain/icpc'

type Row = ReturnType<typeof standings>[number]
const field = (value: number) => String(value).padStart(16, '0')

@Injectable()
export class ScoreboardService {
  constructor(private store: ContestStore, private ranks: Ranks) {}

  authorize(id: string, actor: string) {
    return this.store.read(id, context => staff(context, actor))
  }

  async board(id: string, actor?: string) {
    return (await this.load(id, Boolean(actor), actor)).board
  }

  async replay(id: string, actor: string, sequence?: number) {
    const snapshot = await this.load(id, true, actor, sequence, true)
    return { sequence: snapshot.sequence, labels: snapshot.board.labels, rows: snapshot.board.rows }
  }

  async project(id: string, live: boolean) {
    const { board, sequence, stamp } = await this.load(id, live, undefined, undefined, true)
    const room = this.room(board.id, live)
    const entries = board.rows.map((row, index) => ({
      key: [100 - row.solved, row.penalty, row.lastSolve ?? 0, index].map(field).join(':') + ':' + row.id,
      score: 0, row,
    }))
    if (await this.ranks.replace(room, sequence, stamp, entries)) return { room, version: fingerprint(board) }
  }

  room(id: string, live: boolean) {
    return 'contest:' + id + (live ? ':live' : ':public')
  }

  private load(id: string, live: boolean, actor?: string, through?: number, bypass = false) {
    return this.store.read(id, async context => {
      const { tx, contest, now } = context
      const contestId = contest.id
      if (actor) await staff(context, actor)
      const info = metadata(contest, now)
      if (info.state === 'DRAFT' && !actor) throw new NotFoundException()
      const sequence = through ?? contest.sequence
      if (sequence < 0 || sequence > contest.sequence) throw new BadRequestException()
      const frozen = info.state !== 'FINALIZED' && contest.freezeAt && now >= contest.freezeAt
      const cutoff = frozen && !live ? contest.freezeAt! : undefined
      const problems = await tx.problem.findMany({
        where: { contestId }, select: { label: true }, orderBy: { label: 'asc' },
      })
      const labels = problems.map(problem => problem.label)
      const header = { ...info, frozen: Boolean(cutoff), labels }
      const stamp = fingerprint({ sequence, header })
      const cached = bypass ? null : await this.ranks.get<Row>(this.room(contestId, live), stamp)
      if (cached) return { board: { ...header, rows: cached }, sequence, stamp }
      let teams = await tx.team.findMany({ where: { contestId }, select: { id: true, name: true } })
      if (through !== undefined) {
        const registrations = await tx.outbox.findMany({
          where: { aggregate: 'contest:' + contestId, kind: 'contest.registered', version: { lte: sequence } },
          select: { payload: true },
        })
        const registered = new Set(registrations.map(r => (r.payload as { teamId: string }).teamId))
        teams = teams.filter(team => registered.has(team.id))
      }
      const where = { contestId, sequence: { lte: sequence } }
      const runs = await tx.attempt.findMany({
        where, select: { teamId: true, label: true, sequence: true, recordedAt: true },
      })
      const revisions = await tx.verdict.findMany({
        where: { ...where, recordedAt: cutoff ? { lt: cutoff } : undefined },
        select: { attemptSequence: true, revision: true, recordedAt: true, decision: true },
      })
      const rows = standings(contest.startAt, teams, labels, runs, revisions, cutoff)
      return { board: { ...header, rows }, sequence, stamp }
    })
  }
}
