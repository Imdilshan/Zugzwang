import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { createHash, randomBytes } from 'node:crypto'
import { PrismaService } from '../common/prisma/prisma.service'
import { DomainError } from '../common/http'
import type { Prisma } from '../generated/prisma/client'

const digest = (token: string) => createHash('sha256').update(token).digest('hex')
const summary = { id: true, name: true, ownerId: true, createdAt: true, _count: { select: { members: true } } } as const
const revoked = { inviteHash: null, inviteExpiry: null }
const invalid = () => new DomainError(404, 'INVALID_INVITE', 'This invitation is invalid or has expired.')

@Injectable()
export class LeaguesService {
  constructor(private db: PrismaService) {}

  create(userId: string, name: string) {
    return this.db.league.create({
      data: { name, ownerId: userId, members: { create: { userId } } }, select: summary,
    })
  }

  list(userId: string, skip: number, take: number) {
    return this.db.league.findMany({
      where: { members: { some: { userId } } }, select: summary,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip, take,
    })
  }

  async details(userId: string, id: string, skip: number, take: number) {
    const league = await this.db.league.findFirst({
      where: { id, members: { some: { userId } } },
      select: {
        ...summary, inviteExpiry: true,
        members: {
          select: { userId: true, joinedAt: true, user: { select: { handle: true } } },
          orderBy: [{ joinedAt: 'asc' }, { userId: 'asc' }], skip, take,
        },
      },
    })
    if (!league) throw new NotFoundException()
    return { ...league, inviteExpiry: userId === league.ownerId ? league.inviteExpiry : undefined }
  }

  private async lock(tx: Prisma.TransactionClient, id: string, actor: string) {
    const [league] = await tx.$queryRaw<{ownerId: string}[]>`
      SELECT "ownerId" FROM "League" WHERE id = ${id}::uuid FOR UPDATE`
    if (!league || !await tx.leagueMember.findUnique({ where: { leagueId_userId: { leagueId: id, userId: actor } } })) {
      throw new NotFoundException()
    }
    return league.ownerId
  }

  invite(actor: string, id: string, revoke: boolean) {
    return this.db.$transaction(async tx => {
      if (await this.lock(tx, id, actor) !== actor) throw new ForbiddenException()
      const token = revoke ? undefined : randomBytes(32).toString('base64url')
      const { inviteExpiry } = await tx.league.update({
        where: { id }, select: { inviteExpiry: true },
        data: token ? { inviteHash: digest(token), inviteExpiry: new Date(Date.now() + 7 * 86400000) } : revoked,
      })
      return { token, inviteExpiry }
    })
  }

  async preview(token: string) {
    const [league] = await this.db.$queryRaw<{name: string, owner: string}[]>`
      SELECT l.name, u.handle AS owner FROM "League" l JOIN "User" u ON u.id = l."ownerId"
      WHERE l."inviteHash" = ${digest(token)} AND l."inviteExpiry" > clock_timestamp()`
    if (!league) throw invalid()
    return league
  }

  join(userId: string, token: string) {
    return this.db.$transaction(async tx => {
      const [league] = await tx.$queryRaw<{id: string}[]>`
        SELECT id FROM "League" WHERE "inviteHash" = ${digest(token)} AND "inviteExpiry" > clock_timestamp() FOR UPDATE`
      if (!league) throw invalid()
      await tx.leagueMember.createMany({ data: [{ leagueId: league.id, userId }], skipDuplicates: true })
      return league
    })
  }

  remove(actor: string, id: string, userId: string) {
    return this.db.$transaction(async tx => {
      const owner = await this.lock(tx, id, actor)
      if (actor !== owner && actor !== userId) throw new ForbiddenException()
      if (owner === userId) throw new DomainError(409, 'OWNER_REQUIRED', 'The owner must remain in the league.')
      const removed = await tx.leagueMember.deleteMany({ where: { leagueId: id, userId } })
      if (!removed.count) throw new NotFoundException()
      if (actor === owner) await tx.league.update({ where: { id }, data: revoked })
      return { removed: true }
    })
  }
}
