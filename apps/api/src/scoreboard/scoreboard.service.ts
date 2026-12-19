import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import type { Contest } from '../generated/prisma/client'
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

  private readonly pending = new Map<string, ReturnType<ScoreboardService['load']>>()

  async board(id: string, actor?: string) {
    if (!actor) {
      // Keep database connections free while waiting for Redis. The database clock
      // and version must be sampled together before sharing any public response.
      const [row] = await this.store.db.$queryRaw<(Contest & { now: Date, labels: string[] })[]>`
        SELECT c.*, clock_timestamp() AS now,
          ARRAY(SELECT label FROM "Problem" WHERE "contestId" = c.id ORDER BY label) AS labels
        FROM "Contest" c WHERE c.id = ${id}::uuid`
      if (!row || row.state === 'DRAFT') throw new NotFoundException()
      const info = metadata(row, row.now)
      const frozen = Boolean(info.state !== 'FINALIZED' && row.freezeAt && row.now >= row.freezeAt)
      const header = { ...info, frozen, labels: row.labels }
      const stamp = fingerprint({ sequence: row.sequence, header })
      const rows = await this.ranks.get<Row>(this.room(id, false), stamp)
      if (rows) return { ...header, rows }
      let result = this.pending.get(stamp)
      if (!result) {
        result = this.load(id, false, undefined, undefined, true).finally(() => this.pending.delete(stamp))
        this.pending.set(stamp, result)
      }
      return (await result).board
    }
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
      // Only the most recent visible revision per attempt can affect a snapshot.
      const revisions = await tx.$queryRaw<Parameters<typeof standings>[4]>`
        SELECT v."attemptSequence", v.revision, v."recordedAt", v.decision
        FROM "Attempt" a
        CROSS JOIN LATERAL (
          SELECT "attemptSequence", revision, "recordedAt", decision
          FROM "Verdict"
          WHERE "contestId" = a."contestId" AND "attemptSequence" = a.sequence
            AND sequence <= ${sequence}
            AND "recordedAt" < COALESCE(${cutoff ?? null}::timestamptz, 'infinity'::timestamptz)
          ORDER BY revision DESC LIMIT 1
        ) v
        WHERE a."contestId" = ${contestId}::uuid AND a.sequence <= ${sequence}`
      const rows = standings(contest.startAt, teams, labels, runs, revisions, cutoff)
      return { board: { ...header, rows }, sequence, stamp }
    })
  }
}
