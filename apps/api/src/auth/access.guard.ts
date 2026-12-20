import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { JwtService } from '@nestjs/jwt'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { Role } from '../generated/prisma/client'
import { DomainError, Request } from '../common/http'
import { PrismaService } from '../common/prisma/prisma.service'
import { RedisService } from '../common/redis/redis.module'

export const Public = () => SetMetadata('public', true)
export const Roles = (...roles: Role[]) => SetMetadata('roles', roles)
export type AuthRequest = Request & { userId: string, sessionId: string }
const claims = z.object({ sub: z.uuid(), sid: z.uuid(), exp: z.number() })
const windowMs = 60_000
const increment = `
  local count = redis.call('INCR', KEYS[1])
  if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
  return count
`

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private jwt: JwtService,
    private db: PrismaService,
    private redis: RedisService,
  ) {}

  private async limit(key: string, max: number) {
    const count = await this.redis.client.eval(increment, 1, 'zz:auth:' + key, windowMs)
    if (Number(count) > max) throw new DomainError(429, 'RATE_LIMITED', 'Too many requests.')
  }

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AuthRequest & { body?: { email?: unknown } }>()
    const targets = [context.getHandler(), context.getClass()]
    if (req.route?.path.startsWith('/auth/')) {
      await this.limit('ip:' + req.ip, 60)
      const email = req.body?.email
      if (typeof email === 'string' && email.length <= 512) {
        const key = createHash('sha256').update(email.trim().toLowerCase()).digest('hex')
        await this.limit('email:' + key, 10)
      }
    }
    if (this.reflector.getAllAndOverride('public', targets)) return true

    const bearer = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')
    if (!bearer) throw new UnauthorizedException()
    const { sub, sid, role } = await this.authenticate(bearer[1])
    const route = req.route?.path
    if (route && (/^\/contests(\/|$)/.test(route) || route.startsWith('/eliminations') || route.endsWith('/resolve') || route.endsWith('/disputes'))) {
      const target = z.uuid().safeParse((req as Request & { params?: { id?: string } }).params?.id)
      req.audit = { actor: sub, target: target.data }
    }
    const roles = this.reflector.getAllAndOverride<Role[]>('roles', targets)
    if (roles && !roles.includes(role)) throw new ForbiddenException()
    if (req.method !== 'GET' && !req.route?.path.startsWith('/auth/')) {
      await this.limit('writes:' + sub, role === 'ORGANIZER' ? 1200 : 120)
      if (req.route?.path === '/chess/reports') await this.limit('reports:' + sub, 20)
    }
    req.userId = sub
    req.sessionId = sid
    return true
  }

  async authenticate(token: string) {
    const payload = await this.jwt.verifyAsync(token).catch((error: Error) => {
      if (['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(error.name)) {
        throw new UnauthorizedException()
      }
      throw error
    })
    const parsed = claims.safeParse(payload)
    if (!parsed.success) throw new UnauthorizedException()
    const { sid, sub } = parsed.data
    const session = await this.db.session.findFirst({
      where: { id: sid, userId: sub, revokedAt: null, expiresAt: { gt: new Date() }, user: { disabledAt: null } },
      select: { user: { select: { role: true } } },
    })
    if (!session) throw new UnauthorizedException()
    return { sub, sid, exp: parsed.data.exp, role: session.user.role }
  }
}
