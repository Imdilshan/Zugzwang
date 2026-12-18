import { Injectable, UnauthorizedException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { createHash, randomBytes } from 'node:crypto'
import * as argon2 from 'argon2'
import { Prisma } from '../generated/prisma/client'
import { PrismaService } from '../common/prisma/prisma.service'
import { DomainError, log } from '../common/http'
import { LoginDto, RegisterDto } from './auth.dto'

const lifetimeMs = 30 * 24 * 60 * 60 * 1000
const digest = (token: string) => createHash('sha256').update(token).digest('hex')
const newToken = () => randomBytes(32).toString('base64url')
const hash = (password: string) => argon2.hash(password, { type: argon2.argon2id })

@Injectable()
export class AuthService {
  private readonly dummyHash = hash(newToken())

  constructor(private db: PrismaService, private jwt: JwtService) {}

  async register({ email, handle, password }: RegisterDto) {
    const passwordHash = await hash(password)
    try {
      return await this.db.user.create({
        data: { email, handle, passwordHash },
        select: { id: true, email: true, handle: true, role: true },
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new DomainError(409, 'ACCOUNT_CONFLICT', 'Email or handle already registered.')
      }
      throw error
    }
  }

  async login({ email, password }: LoginDto) {
    const user = await this.db.user.findUnique({ where: { email } })
    const valid = await argon2.verify(user?.passwordHash ?? await this.dummyHash, password)
    if (!valid || !user || user.disabledAt) throw new UnauthorizedException()

    const token = newToken()
    const expiresAt = new Date(Date.now() + lifetimeMs)
    const session = await this.db.session.create({
      data: { userId: user.id, expiresAt, tokens: { create: { digest: digest(token), expiresAt } } },
    })
    return this.issue(session, token)
  }

  private issue(session: { id: string, userId: string, expiresAt: Date }, token: string) {
    const accessToken = this.jwt.sign({ sub: session.userId, sid: session.id })
    return { accessToken, token, expiresAt: session.expiresAt }
  }

  async refresh(token: string) {
    const key = digest(token)
    const next = newToken()
    const result = await this.db.$transaction(async tx => {
      const current = await tx.refreshToken.findUnique({ where: { digest: key } })
      if (!current) return null
      await tx.$queryRaw`SELECT id FROM "Session" WHERE id = ${current.sessionId}::uuid FOR UPDATE`
      const now = new Date()
      const session = await tx.session.findFirst({
        where: { id: current.sessionId, revokedAt: null, expiresAt: { gt: now }, user: { disabledAt: null } },
      })
      if (!session || current.expiresAt <= now) return null
      const consumed = await tx.refreshToken.updateMany({
        where: { digest: key, consumedAt: null }, data: { consumedAt: now },
      })
      if (!consumed.count) {
        await tx.session.update({ where: { id: session.id }, data: { revokedAt: now } })
        return { replay: session.id }
      }
      await tx.refreshToken.create({
        data: { sessionId: session.id, digest: digest(next), expiresAt: session.expiresAt },
      })
      return this.issue(session, next)
    })
    // Reject replay after commit so the revocation survives.
    if (!result) throw new UnauthorizedException()
    if ('replay' in result) {
      log.warn({ sessionId: result.replay }, 'Refresh reuse revoked session')
      throw new UnauthorizedException()
    }
    return result
  }

  sessions(userId: string) {
    return this.db.session.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, createdAt: true, expiresAt: true },
      orderBy: { createdAt: 'desc' },
    })
  }

  async revoke(userId: string, id?: string) {
    await this.db.session.updateMany({
      where: { userId, id, revokedAt: null }, data: { revokedAt: new Date() },
    })
  }
}
