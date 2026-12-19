import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { ContestStore, conflict, event, metadata, staff, stateAt } from './context'
import { Page, Setup, Staff } from './contest.dto'

function settings(input: Setup) {
  const startAt = new Date(input.startAt)
  const endAt = new Date(startAt.getTime() + input.durationMinutes * 60000)
  const freezeAt = input.freezeMinutes ? new Date(endAt.getTime() - input.freezeMinutes * 60000) : null
  const revealAt = input.revealAt ? new Date(input.revealAt) : null
  if (revealAt && revealAt < endAt) throw new BadRequestException()
  return { title: input.title, startAt, endAt, freezeAt, revealAt }
}

@Injectable()
export class ContestsService {
  constructor(private store: ContestStore) {}

  create(ownerId: string, input: Setup) {
    return this.store.db.contest.create({
      data: { ...settings(input), ownerId, problems: { create: input.problems } },
      include: { problems: true },
    })
  }

  async list(page: Page, ownerId?: string) {
    const contests = await this.store.db.contest.findMany({
      ...page, where: ownerId ? { ownerId } : { state: { not: 'DRAFT' } },
      orderBy: [{ startAt: 'desc' }, { id: 'asc' }],
    })
    const now = new Date()
    return contests.map(contest => metadata(contest, now))
  }

  async assigned(page: Page, userId: string) {
    const contests = await this.store.db.contest.findMany({
      ...page, where: { assignments: { some: { userId } } },
      orderBy: [{ startAt: 'desc' }, { id: 'asc' }],
    })
    const now = new Date()
    return contests.map(contest => metadata(contest, now))
  }

  entry(id: string, userId: string) {
    return this.store.read(id, async ({ tx, contest }) => {
      const where = { contestId_userId: { contestId: id, userId } }
      const assignment = await tx.assignment.findUnique({ where })
      const permission = contest.ownerId === userId ? 'OWNER' : assignment?.permission
      if (!permission && contest.state === 'DRAFT') throw new NotFoundException()
      const member = await tx.member.findUnique({ where, select: { team: { select: { name: true } } } })
      return { permission, team: member?.team.name }
    })
  }

  details(id: string, actor?: string) {
    return this.store.read(id, async context => {
      const { tx, contest, now } = context
      const info = metadata(contest, now)
      if (actor) await staff(context, actor)
      else if (info.state === 'DRAFT') throw new NotFoundException()
      const problems = actor || now >= contest.startAt
        ? await tx.problem.findMany({ where: { contestId: id }, orderBy: { label: 'asc' } }) : []
      return { ...info, problems }
    })
  }

  edit(id: string, actor: string, input: Setup) {
    return this.store.write(id, async context => {
      await staff(context, actor, true)
      if (context.contest.state !== 'DRAFT') conflict('Only drafts can be edited.')
      return context.tx.contest.update({
        where: { id }, data: { ...settings(input), problems: { deleteMany: {}, create: input.problems } },
        include: { problems: true },
      })
    })
  }

  schedule(id: string, actor: string) {
    return this.store.write(id, async context => {
      await staff(context, actor, true)
      const { contest, tx, now } = context
      if (contest.state !== 'DRAFT') return metadata(contest, now)
      if (contest.startAt <= now) conflict('Choose a future start time.')
      const updated = await tx.contest.update({
        where: { id }, data: { state: 'SCHEDULED', scheduleVersion: { increment: 1 } },
      })
      await event(context, 'scheduled', { scheduleVersion: updated.scheduleVersion })
      return metadata(updated, now)
    })
  }

  assign(id: string, actor: string, input: Staff) {
    return this.store.write(id, async context => {
      const { contest, tx } = context
      if (actor !== contest.ownerId) throw new ForbiddenException()
      if (contest.state === 'FINALIZED' || actor === input.userId) conflict('Invalid assignment.')
      const user = await tx.user.findUnique({ where: { id: input.userId, disabledAt: null } })
      if (!user || (input.permission === 'ORGANIZER' && user.role !== 'ORGANIZER')) throw new BadRequestException()
      const key = { contestId: id, userId: input.userId }
      if (await tx.member.findUnique({ where: { contestId_userId: key } })) conflict('Entrants cannot judge.')
      await event(context, 'assigned', { actor, ...input })
      return tx.assignment.upsert({
        where: { contestId_userId: key }, create: { ...key, permission: input.permission },
        update: { permission: input.permission },
      })
    })
  }

  register(id: string, actor: string, name: string, roster?: string[]) {
    return this.store.write(id, async context => {
      const { tx, contest, now } = context
      if (roster) await staff(context, actor, true)
      if (stateAt(contest, now) !== 'SCHEDULED') conflict('Registration is closed.')
      const users = roster ?? [actor]
      const eligible = await tx.user.count({ where: {
        id: { in: users, not: contest.ownerId }, disabledAt: null,
        assignments: { none: { contestId: id } },
      } })
      if (eligible !== users.length) throw new BadRequestException()
      const team = await tx.team.create({
        data: { contestId: id, name, members: { create: users.map(userId => ({ userId })) } },
      })
      await event(context, 'registered', { teamId: team.id, actor })
      return team
    })
  }
}
