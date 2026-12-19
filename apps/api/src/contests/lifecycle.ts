import { Injectable } from '@nestjs/common'
import type { ContestState } from '../generated/prisma/client'
import { ContestStore, Context, conflict, event, metadata, staff, stateAt } from './context'

async function pending({ tx, contest }: Context) {
  const [row] = await tx.$queryRaw<{ pending: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM "Attempt" a
      WHERE a."contestId" = ${contest.id}::uuid AND COALESCE((
        SELECT decision FROM "Verdict" v
        WHERE v."contestId" = a."contestId" AND v."attemptSequence" = a.sequence
        ORDER BY revision DESC LIMIT 1
      ), 'PENDING') = 'PENDING'
    ) AS pending`
  return row.pending
}

@Injectable()
export class Lifecycle {
  constructor(private store: ContestStore) {}

  advance(id: string, command?: { actor: string, action: 'freeze' | 'reveal' }, version?: number) {
    return this.store.write(id, async context => {
      const { tx, contest, now } = context
      if (command) await staff(context, command.actor, true)
      if (version !== undefined && version !== contest.scheduleVersion) return
      let state = stateAt(contest, now)
      if (state === 'FINALIZED') return metadata(contest, now)
      if (command?.action === 'freeze') {
        if (state !== 'RUNNING' && state !== 'FROZEN') conflict('Freeze requires an active contest.')
        if (state === 'RUNNING') {
          contest.freezeAt = now
          state = 'FROZEN'
        }
      }
      if (command?.action === 'reveal' && state !== 'ENDED') conflict('Reveal requires an ended contest.')
      const due = contest.revealAt && now >= contest.revealAt
      const transitions: ContestState[] = []
      if (contest.state === 'SCHEDULED' && now >= contest.startAt) transitions.push('RUNNING' as const)
      if (['SCHEDULED','RUNNING'].includes(contest.state) && contest.freezeAt && now >= contest.freezeAt) {
        transitions.push('FROZEN' as const)
      }
      if (state === 'ENDED') {
        if (contest.state !== 'ENDED') transitions.push('ENDED' as const)
        if (command?.action === 'reveal' || due) {
          if (!await pending(context)) transitions.push('FINALIZED' as const)
          else if (command) conflict('Judge all pending attempts before revealing.')
        }
      }
      for (const next of transitions) {
        contest.state = next
        await tx.contest.update({ where: { id }, data: { state: next, freezeAt: contest.freezeAt } })
        await event(context, next.toLowerCase(), { actor: command?.actor ?? 'scheduler', at: now.toISOString() })
      }
      return metadata(contest, now)
    })
  }
}
